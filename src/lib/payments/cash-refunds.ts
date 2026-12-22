import {Prisma} from "@/generated/prisma/client";
import {hasPermission} from "@/lib/auth/permissions";
import {normalizeCommerceSettings} from "@/lib/commerce-settings";
import {signingHash} from "@/lib/waivers/signing";
import {PaymentError} from "./rules";

/**
 * Money handed back for one cash payment. A refund never edits the payment, bill, party balance,
 * deposit, attendance or membership. A mistaken entry with no money returned is a correction instead.
 */
type DB=Prisma.TransactionClient;
type Actor={tenantId:string;employeeId:string;name:string;accessRole:string};
export type CashRefundKind="counter"|"party";
const refundSelect={orderBy:{refundedAt:"desc" as const},select:{id:true,requestId:true,amountCents:true,reason:true,staffName:true,refundedAt:true,voidedAt:true,voidedBy:true,voidReason:true}};
export const activeRefundCents=(refunds:{amountCents:number;voidedAt:Date|null}[])=>refunds.filter(r=>!r.voidedAt).reduce((sum,r)=>sum+r.amountCents,0);
const dollars=(cents:number)=>`$${(cents/100).toFixed(2)}`;

function manager(actor:Actor){
  if(!hasPermission(actor.accessRole,"payments.refund"))throw new PaymentError("An owner or manager must return cash.",403);
}
function checkId(value:unknown,message:string){
  if(typeof value!=="string"||!value||value.length>100)throw new PaymentError(message);
  return value;
}
function checkRequestId(value:unknown){
  if(typeof value!=="string"||!/^[-a-zA-Z0-9]{16,100}$/.test(value))throw new PaymentError("Refresh this refund and try again.");
  return value;
}
async function findPayment(tx:DB,tenantId:string,kind:unknown,paymentId:string){
  if(kind==="counter"){
    const p=await tx.counterPayment.findFirst({where:{id:paymentId,tenantId,sale:{tenantId}},select:{id:true,amountCents:true,method:true,providerMode:true,providerCheckoutId:true,reversalOfId:true,collectedAt:true,reversal:{select:{id:true}},cashRefunds:refundSelect,sale:{select:{family:{select:{name:true}}}}}});
    return p&&{...p,label:p.sale.family.name,partyId:null};
  }
  if(kind==="party"){
    const p=await tx.eventPayment.findFirst({where:{id:paymentId,tenantId,party:{tenantId}},select:{id:true,partyId:true,amount:true,method:true,status:true,providerMode:true,providerCheckoutId:true,reversalOfId:true,collectedAt:true,reversal:{select:{id:true}},cashRefunds:refundSelect,party:{select:{title:true}}}});
    return p&&{...p,amountCents:p.status==="PAID"?Math.round(Number(p.amount)*100):0,label:p.party.title};
  }
  throw new PaymentError("Choose a valid payment type.");
}
type Found=NonNullable<Awaited<ReturnType<typeof findPayment>>>;
function blockedReason(p:Found){
  if(p.providerMode||p.providerCheckoutId)return "Return Square payments with the Square refund action.";
  if(p.reversalOfId||p.reversal)return "This entry was corrected as a mistake, so there is no cash payment to return.";
  if(p.method.toLowerCase()!=="cash")return "Only cash payments can be returned as cash.";
  if(p.amountCents<=0)return "This entry has no collected cash.";
  return null;
}
async function refundRules(tx:DB,tenantId:string){
  const settings=normalizeCommerceSettings(await tx.commerceSettings.findUnique({where:{tenantId}})??{});
  const {enabled,allowFullRefund,allowPartialRefund,requireReason}=settings.refundRules;
  return {enabled:enabled&&settings.paymentMethods.some(m=>m.key==="cash"&&m.allowRefunds),allowFullRefund,allowPartialRefund,requireReason};
}

export async function cashRefundReview(tx:DB,actor:Actor,kind:unknown,id:unknown){
  manager(actor);
  const payment=await findPayment(tx,actor.tenantId,kind,checkId(id,"Choose a payment."));
  if(!payment)throw new PaymentError("Payment not found.",404);
  return {kind:kind as CashRefundKind,paymentId:payment.id,label:payment.label,amountCents:payment.amountCents,collectedAt:payment.collectedAt,remainingCents:payment.amountCents-activeRefundCents(payment.cashRefunds),blockedReason:blockedReason(payment),refunds:payment.cashRefunds,rules:await refundRules(tx,actor.tenantId)};
}

export async function recordCashRefund(tx:DB,actor:Actor,body:Record<string,unknown>){
  manager(actor);
  if(Object.keys(body).some(key=>!["kind","paymentId","amountCents","expectedRemainingCents","reason","requestId","acknowledged"].includes(key)))throw new PaymentError("The refund contains an unsupported field.");
  const paymentId=checkId(body.paymentId,"Choose a payment."),requestId=checkRequestId(body.requestId),amountCents=Number(body.amountCents);
  if(!Number.isSafeInteger(body.amountCents)||amountCents<=0||amountCents>100000000)throw new PaymentError("Enter a valid amount to return.");
  if(typeof body.reason!=="string"||body.reason.length>500)throw new PaymentError("Keep the reason under 500 characters.");
  if(body.acknowledged!==true)throw new PaymentError("Confirm that this cash is being handed back.");
  const reason=body.reason.trim(),requestHash=signingHash({kind:body.kind,paymentId,amountCents,reason,staffId:actor.employeeId});
  // The business lock makes simultaneous refunds, corrections and closeouts take turns.
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "Tenant" WHERE id=${actor.tenantId} FOR UPDATE`);
  const prior=await tx.cashRefund.findUnique({where:{tenantId_requestId:{tenantId:actor.tenantId,requestId}}});
  if(prior){
    if(prior.requestHash!==requestHash)throw new PaymentError("This refund was already saved with different details.",409);
    return {id:prior.id,saved:true,replayed:true};
  }
  const payment=await findPayment(tx,actor.tenantId,body.kind,paymentId);
  if(!payment)throw new PaymentError("Payment not found.",404);
  const blocked=blockedReason(payment);
  if(blocked)throw new PaymentError(blocked,409);
  const remaining=payment.amountCents-activeRefundCents(payment.cashRefunds),rules=await refundRules(tx,actor.tenantId);
  if(!rules.enabled)throw new PaymentError("Cash refunds are turned off in Commerce Settings.",409);
  if(body.expectedRemainingCents!==remaining)throw new PaymentError("Another refund changed the amount available. Refresh and review it.",409);
  if(amountCents>remaining)throw new PaymentError(`Only ${dollars(remaining)} of this payment can still be returned.`,409);
  if(amountCents===remaining?!rules.allowFullRefund:!rules.allowPartialRefund)throw new PaymentError("This refund type is turned off in Commerce Settings.",409);
  if(rules.requireReason&&!reason)throw new PaymentError("Enter a reason for returning this cash.");
  const refund=await tx.cashRefund.create({data:{tenantId:actor.tenantId,...(body.kind==="counter"?{counterPaymentId:payment.id}:{eventPaymentId:payment.id}),amountCents,reason,staffId:actor.employeeId,staffName:actor.name,requestId,requestHash}});
  if(payment.partyId)await tx.eventTimelineItem.create({data:{tenantId:actor.tenantId,partyId:payment.partyId,icon:"$",title:"Cash returned to customer",body:`${actor.name} returned ${dollars(amountCents)} in cash. ${reason?`${reason}. `:""}The booking balance and deposit stay settled.`,metadata:{cashRefundId:refund.id,originalPaymentId:payment.id,staffId:actor.employeeId}}});
  return {id:refund.id,saved:true,replayed:false};
}

export async function voidCashRefund(tx:DB,actor:Actor,body:Record<string,unknown>){
  manager(actor);
  const id=checkId(body.id,"Choose a refund.");
  if(typeof body.reason!=="string"||!body.reason.trim()||body.reason.length>500)throw new PaymentError("Explain why this refund record is wrong.");
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "Tenant" WHERE id=${actor.tenantId} FOR UPDATE`);
  const refund=await tx.cashRefund.findFirst({where:{id,tenantId:actor.tenantId},include:{eventPayment:{select:{partyId:true}}}});
  if(!refund)throw new PaymentError("Refund not found.",404);
  if(refund.voidedAt)return {id,saved:true,replayed:true};
  await tx.cashRefund.update({where:{id,tenantId:actor.tenantId},data:{voidedAt:new Date(),voidedBy:actor.name,voidReason:body.reason.trim()}});
  if(refund.eventPayment)await tx.eventTimelineItem.create({data:{tenantId:actor.tenantId,partyId:refund.eventPayment.partyId,icon:"$",title:"Cash refund record voided",body:`${actor.name} voided a ${dollars(refund.amountCents)} cash refund record. ${body.reason.trim()}. No cash was returned.`,metadata:{cashRefundId:id,staffId:actor.employeeId}}});
  return {id,saved:true,replayed:false};
}
