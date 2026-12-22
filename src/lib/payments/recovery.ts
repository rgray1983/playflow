import {Prisma} from "@/generated/prisma/client";
import {prisma} from "@/lib/prisma";
import {hasPermission} from "@/lib/auth/permissions";
import {PaymentError} from "./rules";
import {accessToken,squareMode,squareRequest} from "./square/client";
import {processCheckout,settleCheckout,verifyPayment,type SquarePayment} from "./square/checkout";
type Actor={tenantId:string;employeeId:string;name:string;accessRole:string};
export async function recoverCheckout(actor:Actor,body:Record<string,unknown>){
 if(!hasPermission(actor.accessRole,"payments.refund"))throw new PaymentError("A manager must resolve Square review cases.",403);
 if(typeof body.id!=="string"||!body.id||body.id.length>100||body.acknowledged!==true)throw new PaymentError("Choose a payment and acknowledge the recovery action.");
 if(Object.keys(body).some(k=>!["id","paymentId","mode","acknowledged"].includes(k)))throw new PaymentError("The recovery includes an unsupported field.");
 const c=await prisma.providerCheckout.findFirst({where:{id:body.id,tenantId:actor.tenantId}});if(!c)throw new PaymentError("Checkout not found.",404);
 if(c.mode!==body.mode)throw new PaymentError("The payment environment changed. Refresh this review.",409);
 if(!["PENDING","REVIEW"].includes(c.status))return c;
 const event=await prisma.paymentRecoveryEvent.create({data:{tenantId:actor.tenantId,checkoutId:c.id,staffId:actor.employeeId,staffName:actor.name,action:body.paymentId?"VERIFY_PAYMENT_REFERENCE":"RECHECK_ORIGINAL",beforeStatus:c.status,afterStatus:"CHECKING"}});
 try{
  let result;
  const reference=body.paymentId??c.providerPaymentId;
  if(reference){
   if(typeof reference!=="string"||!/^[-a-zA-Z0-9_]{1,200}$/.test(reference)||c.providerPaymentId&&c.providerPaymentId!==reference)throw new PaymentError("The Square payment reference must match this original checkout.",409);
   const connection=await prisma.paymentConnection.findFirstOrThrow({where:{id:c.connectionId,tenantId:actor.tenantId,mode:c.mode}});
   if(c.originalMerchantId&&c.originalMerchantId!==connection.merchantId)throw new PaymentError("Reconnect the original Square seller to reconcile this checkout.",409);
   const {payment}=await squareRequest<{payment:SquarePayment}>(squareMode(c.mode),`/v2/payments/${encodeURIComponent(reference)}`,await accessToken(connection));
   verifyPayment({...payment,refunded_money:{amount:0}},c,c.originalLocationId??connection.locationId!);
   result=await settleCheckout(c.id,payment);
  }else{
   if(c.channel==="READER")throw new PaymentError("Find the online Square payment ID for this reader transaction. An offline receipt or a checkbox is not proof of payment.",409);
   if(c.status==="REVIEW"||!c.sourceToken)throw new PaymentError("Provide the original Square payment ID for verification. This case cannot be cleared manually.",409);
   result=await processCheckout(c.id);
  }
  await prisma.paymentRecoveryEvent.update({where:{id:event.id,tenantId:actor.tenantId},data:{afterStatus:result.status}});return result;
 }catch(e){await prisma.paymentRecoveryEvent.update({where:{id:event.id,tenantId:actor.tenantId},data:{afterStatus:"UNRESOLVED",note:e instanceof PaymentError?e.message:"Provider response uncertain; verify the same checkout before collecting again."}});throw e;}
}
// Used inside the same business lock as environment/location/disconnect updates.
export async function assertNoOpenSquareWork(tx:Prisma.TransactionClient,tenantId:string,mode?:string){
 const [checkouts,refunds]=await Promise.all([tx.providerCheckout.count({where:{tenantId,...(mode?{mode}:{}),status:{in:["PENDING","REVIEW"]}}}),tx.paymentRefund.count({where:{tenantId,...(mode?{mode}:{}),status:{in:["PENDING","REVIEW"]}}})]);
 if(checkouts||refunds)throw new PaymentError("Resolve pending or review Square payments and refunds before changing the account, location or environment.",409);
}
