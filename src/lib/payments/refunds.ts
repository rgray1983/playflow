import {Prisma,type PaymentRefund,type ProviderCheckout} from "@/generated/prisma/client";
import {prisma} from "@/lib/prisma";
import {hasPermission} from "@/lib/auth/permissions";
import {normalizeCommerceSettings} from "@/lib/commerce-settings";
import {PaymentError} from "./rules";
import {accessToken,squareMode,squareRequest} from "./square/client";
import {verifyPayment,verifiedPaymentTime,linkVerifiedCheckoutPayments,type SquarePayment} from "./square/checkout";
type Actor={tenantId:string;employeeId:string;name:string;accessRole?:string};
const openStatuses=["PENDING","REVIEW"];
function manager(actor:Actor){if(!hasPermission(actor.accessRole??"","payments.refund"))throw new PaymentError("An owner or manager must review refunds.",403);}
export function refundInput(body:Record<string,unknown>){
 const reason=body.reason??"";
 if(typeof body.checkoutId!=="string"||!body.checkoutId||body.checkoutId.length>100||typeof body.requestId!=="string"||!/^[-a-zA-Z0-9]{16,100}$/.test(body.requestId)||!Number.isSafeInteger(body.amountCents)||Number(body.amountCents)<=0||Number(body.amountCents)>100000000||typeof reason!=="string"||reason.length>192)throw new PaymentError("Choose a Square payment and refund amount. Notes must be text up to 192 characters.");
 return {checkoutId:body.checkoutId,requestId:body.requestId,amountCents:Number(body.amountCents),reason:reason.trim()};
}
export async function prepareRefund(actor:Actor,body:Record<string,unknown>){
 manager(actor);const input=refundInput(body);
 if(body.acknowledged!==true||(body.mode!=="sandbox"&&body.mode!=="live"))throw new PaymentError("Review the payment environment and confirm the refund.");
 return prisma.$transaction(async tx=>{
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "Tenant" WHERE id=${actor.tenantId} FOR UPDATE`);
  const existing=await tx.paymentRefund.findUnique({where:{tenantId_requestId:{tenantId:actor.tenantId,requestId:input.requestId}}});
  if(existing){if(existing.checkoutId!==input.checkoutId||existing.amountCents!==input.amountCents||existing.reason!==input.reason||existing.mode!==body.mode)throw new PaymentError("This refund request already has different details.",409);return existing;}
  const c=await tx.providerCheckout.findFirst({where:{id:input.checkoutId,tenantId:actor.tenantId,status:{in:["PAID","REVIEW"]},providerPaymentId:{not:null}}});
  if(!c)throw new PaymentError("A verified Square payment was not found in this business.",404);
  if(c.mode!==body.mode)throw new PaymentError("The selected payment is in a different environment. Refresh before refunding.",409);
  const rules=normalizeCommerceSettings(await tx.commerceSettings.findUnique({where:{tenantId:actor.tenantId}})??{}).refundRules;
  if(!rules.enabled)throw new PaymentError("Refunds are disabled in Commerce Settings.",409);
  if(rules.requireReason&&!input.reason)throw new PaymentError("Enter a financial refund reason.");
  const connection=await tx.paymentConnection.findFirst({where:{id:c.connectionId,tenantId:actor.tenantId,mode:c.mode}});if(!connection?.accessToken)throw new PaymentError("Reconnect the original Square account before refunding.",409);
  if(c.originalMerchantId&&c.originalMerchantId!==connection.merchantId)throw new PaymentError("Reconnect the original Square seller to refund this payment.",409);
  if(await tx.paymentRefund.findFirst({where:{tenantId:actor.tenantId,checkoutId:c.id,status:"FAILED"},select:{id:true}}))throw new PaymentError("Square reported a failed refund for this payment. Review alternate reimbursement with Square before issuing another.",409);
  if(await tx.paymentRefund.findFirst({where:{tenantId:actor.tenantId,checkoutId:c.id,status:{in:openStatuses}},select:{id:true}}))throw new PaymentError("Check the existing refund before starting another for this payment.",409);
  const reserved=await tx.paymentRefund.aggregate({where:{tenantId:actor.tenantId,checkoutId:c.id,status:{in:["PENDING","COMPLETED","REVIEW"]}},_sum:{amountCents:true}}),remaining=c.amountCents-(reserved._sum.amountCents??0);
  if(input.amountCents>remaining)throw new PaymentError("Refund exceeds the remaining amount, including pending refunds.",409);
  if(input.amountCents===remaining?!rules.allowFullRefund:!rules.allowPartialRefund)throw new PaymentError("This refund type is disabled in Commerce Settings.",409);
  return tx.paymentRefund.create({data:{...input,protocolVersion:1,tenantId:actor.tenantId,mode:c.mode,staffId:actor.employeeId,staffName:actor.name}});
 });
}
export type SquareRefund={id:string;payment_id:string;status:string;amount_money:{amount:number;currency:string};location_id?:string;reason?:string;created_at?:string;updated_at?:string};
export function verifyRefund(refund:SquareRefund,request:Pick<PaymentRefund,"amountCents">,paymentId:string,locationId?:string|null){
 if(typeof refund?.id!=="string"||!refund.id||refund.payment_id!==paymentId||refund.amount_money?.amount!==request.amountCents||refund.amount_money?.currency!=="USD"||refund.location_id&&locationId&&refund.location_id!==locationId||!["PENDING","COMPLETED","FAILED","REJECTED"].includes(refund.status))throw new PaymentError("Square refund details need manager review.",409);
 return refund.status;
}
function providerDate(value:string|undefined,fallback:Date){const d=value?new Date(value):fallback;return Number.isFinite(d.getTime())?d:fallback;}
async function finishRefund(tenantId:string,id:string,value:SquareRefund,checkout:ProviderCheckout,locationId:string|null){
 return prisma.$transaction(async tx=>{
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "Tenant" WHERE id=${tenantId} FOR UPDATE`);
  const current=await tx.paymentRefund.findFirstOrThrow({where:{id,tenantId}});
  if(current.status==="COMPLETED")return current;
  let status:string;
  try{status=verifyRefund(value,current,checkout.providerPaymentId!,locationId);if(current.providerRefundId&&current.providerRefundId!==value.id)throw new PaymentError("The refund identity changed.",409);}catch{
   return tx.paymentRefund.update({where:{id,tenantId},data:{status:"REVIEW",failureCode:"IDENTITY_REVIEW",lastCheckedAt:new Date()}});
  }
  const saved=await tx.paymentRefund.update({where:{id,tenantId},data:{providerRefundId:value.id,status,failureCode:null,lastCheckedAt:new Date(),completedAt:status==="COMPLETED"?providerDate(value.updated_at,new Date()):null}});
  await linkVerifiedCheckoutPayments(tx,checkout);
  if(status==="COMPLETED"){
   const total=await tx.paymentRefund.aggregate({where:{tenantId,checkoutId:checkout.id,status:"COMPLETED"},_sum:{amountCents:true}});
   if((total._sum.amountCents??0)>=checkout.amountCents)await tx.providerCheckout.updateMany({where:{id:checkout.id,tenantId,status:"REVIEW"},data:{status:"REFUNDED",sourceToken:null,failureCode:"RETURNED_UNALLOCATED_FUNDS"}});
  }
  return saved;
 });
}
export async function processRefund(actor:Actor,id:string){
 manager(actor);
 const refund=await prisma.paymentRefund.findFirst({where:{id,tenantId:actor.tenantId}});if(!refund)throw new PaymentError("Refund not found.",404);if(!openStatuses.includes(refund.status))return refund;
 const checkout=await prisma.providerCheckout.findFirstOrThrow({where:{id:refund.checkoutId,tenantId:actor.tenantId}}),connection=await prisma.paymentConnection.findFirstOrThrow({where:{id:checkout.connectionId,tenantId:actor.tenantId,mode:checkout.mode}});
 if(!checkout.providerPaymentId)throw new PaymentError("The original Square payment is missing.",409);
 if(checkout.originalMerchantId&&checkout.originalMerchantId!==connection.merchantId)throw new PaymentError("Reconnect the original Square seller before checking its refund.",409);
 const token=await accessToken(connection),mode=squareMode(refund.mode),location=checkout.originalLocationId??connection.locationId;
 try{
  if(refund.providerRefundId){const result=await squareRequest<{refund:SquareRefund}>(mode,`/v2/refunds/${encodeURIComponent(refund.providerRefundId)}`,token);return finishRefund(actor.tenantId,id,result.refund,checkout,location);}
  const {payment}=await squareRequest<{payment:SquarePayment}>(mode,`/v2/payments/${encodeURIComponent(checkout.providerPaymentId)}`,token);
  if(!verifyPayment({...payment,refunded_money:{amount:0}},checkout,location!))throw new PaymentError("The original payment is not completed.",409);
  const canSubmit=await prisma.$transaction(async tx=>{
   await tx.$queryRaw(Prisma.sql`SELECT id FROM "Tenant" WHERE id=${actor.tenantId} FOR UPDATE`);
   if(checkout.status==="REVIEW")await tx.providerCheckout.updateMany({where:{id:checkout.id,tenantId:actor.tenantId,status:"REVIEW",paymentReceivedAt:null},data:{paymentReceivedAt:verifiedPaymentTime(payment,checkout.paymentReceivedAt)}});
   const current=await tx.paymentRefund.findFirstOrThrow({where:{id,tenantId:actor.tenantId}});
   if(!openStatuses.includes(current.status))return false;
   if(!current.attemptedAt&&current.protocolVersion===1){
    const rules=normalizeCommerceSettings(await tx.commerceSettings.findUnique({where:{tenantId:actor.tenantId}})??{}).refundRules;
    if(!rules.enabled)throw new PaymentError("Refunds are disabled. Cancel this unsubmitted request or enable refunds to proceed.",409);
    if((payment.refund_ids?.length??0)>=20){await tx.paymentRefund.update({where:{id,tenantId:actor.tenantId},data:{status:"REJECTED",failureCode:"PROVIDER_REFUND_LIMIT",lastCheckedAt:new Date()}});return false;}
    if(current.amountCents>checkout.amountCents-(payment.refunded_money?.amount??0)){
     await tx.paymentRefund.update({where:{id,tenantId:actor.tenantId},data:{status:"REJECTED",failureCode:"EXTERNAL_REFUND_LIMIT",lastCheckedAt:new Date()}});return false;
    }
   }
   await tx.paymentRefund.update({where:{id,tenantId:actor.tenantId},data:{attemptedAt:current.attemptedAt??new Date(),attemptCount:{increment:1},lastCheckedAt:new Date(),failureCode:null}});return true;
  });
  if(!canSubmit)return prisma.paymentRefund.findFirstOrThrow({where:{id,tenantId:actor.tenantId}});
  const result=await squareRequest<{refund:SquareRefund}>(mode,"/v2/refunds",token,{idempotency_key:refund.id,payment_id:checkout.providerPaymentId,amount_money:{amount:refund.amountCents,currency:"USD"},...(refund.reason?{reason:refund.reason}:{})});
  return finishRefund(actor.tenantId,id,result.refund,checkout,location);
 }catch(e){const failed=await prisma.paymentRefund.findFirst({where:{id,tenantId:actor.tenantId}}),failureCode=failed?.protocolVersion===1&&!failed.attemptedAt&&!failed.providerRefundId?"WAITING_SUBMISSION":"PROVIDER_UNCERTAIN";await prisma.paymentRefund.updateMany({where:{id,tenantId:actor.tenantId,status:{in:openStatuses}},data:{failureCode,lastCheckedAt:new Date()}});throw e;}
}
export async function cancelUnsubmittedRefund(actor:Actor,id:string){
 manager(actor);return prisma.$transaction(async tx=>{await tx.$queryRaw(Prisma.sql`SELECT id FROM "Tenant" WHERE id=${actor.tenantId} FOR UPDATE`);const r=await tx.paymentRefund.findFirst({where:{id,tenantId:actor.tenantId}});if(!r)throw new PaymentError("Refund not found.",404);if(r.protocolVersion!==1||r.attemptedAt||r.providerRefundId)throw new PaymentError("Square may have received this refund. Check its status; it cannot be cancelled locally.",409);if(!openStatuses.includes(r.status))return r;return tx.paymentRefund.update({where:{id,tenantId:actor.tenantId},data:{status:"REJECTED",failureCode:"CANCELLED_BEFORE_SUBMISSION",lastCheckedAt:new Date()}});});
}
// A read-only Square reconciliation; this never creates a provider refund or charges a card.
export async function syncSquareRefunds(tenantId:string,checkoutId:string,actor={employeeId:"square-webhook",name:"Square verified notification"}){
 const c=await prisma.providerCheckout.findFirstOrThrow({where:{id:checkoutId,tenantId}});if(!c.providerPaymentId)throw new PaymentError("No Square payment reference is available.",409);
 const connection=await prisma.paymentConnection.findFirstOrThrow({where:{id:c.connectionId,tenantId,mode:c.mode}});if(c.originalMerchantId&&c.originalMerchantId!==connection.merchantId)throw new PaymentError("Reconnect the original seller before reconciling refunds.",409);
 const token=await accessToken(connection),mode=squareMode(c.mode),location=c.originalLocationId??connection.locationId;
 const {payment}=await squareRequest<{payment:SquarePayment}>(mode,`/v2/payments/${encodeURIComponent(c.providerPaymentId)}`,token);
 if(!verifyPayment({...payment,refunded_money:{amount:0}},c,location!))throw new PaymentError("Square has not completed this payment.",409);
 await prisma.$transaction(async tx=>{await tx.$queryRaw(Prisma.sql`SELECT id FROM "Tenant" WHERE id=${tenantId} FOR UPDATE`);if(c.status==="REVIEW")await tx.providerCheckout.updateMany({where:{id:c.id,tenantId,status:"REVIEW",paymentReceivedAt:null},data:{paymentReceivedAt:verifiedPaymentTime(payment,c.paymentReceivedAt)}});await linkVerifiedCheckoutPayments(tx,c);});
 const ids=payment.refund_ids??[];if(!Array.isArray(ids)||ids.length>20||ids.some(id=>typeof id!=="string"||!id||id.length>300))throw new PaymentError("Square refund references need review.",409);
 for(const providerId of [...new Set(ids)]){
  const {refund}=await squareRequest<{refund:SquareRefund}>(mode,`/v2/refunds/${encodeURIComponent(providerId)}`,token);
  if(refund.id!==providerId||!Number.isSafeInteger(refund.amount_money?.amount)||refund.amount_money.amount<=0)throw new PaymentError("Square refund identity or amount needs review.",409);
  verifyRefund(refund,{amountCents:refund.amount_money.amount},c.providerPaymentId,location);
  const saved=await prisma.$transaction(async tx=>{
   await tx.$queryRaw(Prisma.sql`SELECT id FROM "Tenant" WHERE id=${tenantId} FOR UPDATE`);
   const known=await tx.paymentRefund.findFirst({where:{tenantId,checkoutId:c.id,providerRefundId:providerId}});if(known)return known;
   if(await tx.paymentRefund.findFirst({where:{tenantId,checkoutId:c.id,status:{in:openStatuses},providerRefundId:null,OR:[{attemptedAt:{not:null}},{protocolVersion:0}]},select:{id:true}}))throw new PaymentError("Retry the original uncertain refund before importing additional Square refunds.",409);
   const allocated=await tx.paymentRefund.aggregate({where:{tenantId,checkoutId:c.id,status:{in:[...openStatuses,"COMPLETED"]}},_sum:{amountCents:true}});
   if((allocated._sum.amountCents??0)+refund.amount_money.amount>c.amountCents)throw new PaymentError("Refund allocations need manager review before import.",409);
   return tx.paymentRefund.create({data:{tenantId,checkoutId:c.id,requestId:`square-import-${providerId}`,providerRefundId:providerId,mode:c.mode,amountCents:refund.amount_money.amount,reason:(refund.reason??"Refund recorded directly in Square").slice(0,192),staffId:actor.employeeId,staffName:actor.name,source:"SQUARE",createdAt:providerDate(refund.created_at,new Date())}});
  });
  await finishRefund(tenantId,saved.id,refund,c,location);
 }
 return {checked:true,refundCount:ids.length};
}
