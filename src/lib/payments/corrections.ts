import {Prisma} from "@/generated/prisma/client";
import {hasPermission} from "@/lib/auth/permissions";
import {PaymentError} from "./rules";
import {assertNoPendingPayment} from "./pending";
import {signingHash} from "@/lib/waivers/signing";
const refundedMessage="Cash was already returned for this payment, so it cannot also be reversed as a mistake. Void the cash refund first if no money was returned.";
type Actor={tenantId:string;employeeId:string;name:string;accessRole:string};
export async function manualPaymentReview(tx:Prisma.TransactionClient,tenantId:string,kind:string,paymentId:string){
 if(kind==="counter"){
  const p=await tx.counterPayment.findFirst({where:{id:paymentId,tenantId},include:{cashRefunds:{where:{voidedAt:null},select:{id:true}},reversal:{select:{id:true}},sale:{include:{payments:{select:{amountCents:true}},family:{select:{name:true}},membership:{select:{name:true,status:true}}}}}});
  if(!p||p.sale.tenantId!==tenantId)throw new PaymentError("Payment not found.",404);
  return {kind,paymentId:p.id,label:p.sale.family.name,amountCents:p.amountCents,dueCents:p.sale.totalCents-p.sale.payments.reduce((s,e)=>s+e.amountCents,0),method:p.methodLabel,blockedReason:p.providerMode||p.providerCheckoutId?"Use the original Square refund workflow for this payment.":p.reversalOfId||p.reversal?"This entry is a correction or has already been reversed.":p.cashRefunds.length?refundedMessage:p.sale.status==="VOID"?"This bill is voided.":null,effect:p.sale.membership?"Restores the amount due. An active membership will pause until its bill is settled, with the existing term and used visits preserved.":"Restores the amount due on this bill. No money is returned and attendance stays on record."};
 }
 if(kind!=="party")throw new PaymentError("Choose a valid payment type.");
 const p=await tx.eventPayment.findFirst({where:{id:paymentId,tenantId},include:{cashRefunds:{where:{voidedAt:null},select:{id:true}},reversal:{select:{id:true}},party:true}});
 if(!p||p.party.tenantId!==tenantId)throw new PaymentError("Payment not found.",404);
 return {kind,paymentId:p.id,label:p.party.title,amountCents:Math.round(Number(p.amount)*100),dueCents:Math.round(Number(p.party.balanceDue??0)*100),method:p.method,blockedReason:p.providerMode||p.providerCheckoutId?"Use the original Square refund workflow for this payment.":p.reversalOfId||p.reversal?"This entry is a correction or has already been reversed.":p.cashRefunds.length?refundedMessage:p.purpose==="DEPOSIT"&&p.balanceAppliedCents===null?"This older deposit has no saved balance allocation. Review its historical allocation before making a correction.":null,effect:"Restores the amount previously applied to this party's balance. An affected deposit requirement becomes unpaid. Booking status, reserved time, attendance and signed records remain unchanged; no money is returned."};
}
export async function reverseManualPayment(tx:Prisma.TransactionClient,actor:Actor,body:Record<string,unknown>){
 if(!hasPermission(actor.accessRole,"payments.refund"))throw new PaymentError("A manager must correct recorded payments.",403);
 if((body.kind!=="counter"&&body.kind!=="party")||typeof body.paymentId!=="string"||!body.paymentId||body.paymentId.length>100||typeof body.requestId!=="string"||!/^[-a-zA-Z0-9]{16,100}$/.test(body.requestId)||body.acknowledged!==true||typeof body.reason!=="string"||!body.reason.trim()||body.reason.length>500||!Number.isSafeInteger(body.expectedDueCents))throw new PaymentError("Review the payment, enter the financial correction reason and acknowledge its effect.");
 if(Object.keys(body).some(k=>!["kind","paymentId","requestId","reason","acknowledged","expectedDueCents"].includes(k)))throw new PaymentError("The correction contains an unsupported field.");
 await tx.$queryRaw(Prisma.sql`SELECT id FROM "Tenant" WHERE id=${actor.tenantId} FOR UPDATE`);
 const hash=signingHash({body,staffId:actor.employeeId}),requestId=body.requestId,reason=body.reason.trim();
 if(body.kind==="counter"){
  const original=await tx.counterPayment.findFirst({where:{id:body.paymentId,tenantId:actor.tenantId},include:{cashRefunds:{where:{voidedAt:null},select:{id:true}},sale:{include:{payments:true,membership:true}}}});
  if(!original)throw new PaymentError("Payment not found.",404);
  const prior=await tx.counterPayment.findUnique({where:{tenantId_requestId:{tenantId:actor.tenantId,requestId}}});
  if(prior){if(prior.requestHash!==hash||prior.reversalOfId!==original.id)throw new PaymentError("This request already saved different details.",409);return {saved:true,replayed:true,paymentId:prior.id};}
  if(original.providerMode||original.providerCheckoutId||original.reversalOfId||original.amountCents<=0)throw new PaymentError("Square payments must use their original refund workflow. Entry reversals cannot be reversed again.",409);
  if(await tx.counterPayment.findUnique({where:{reversalOfId:original.id}}))throw new PaymentError("This payment was already reversed.",409);
  if(original.cashRefunds.length)throw new PaymentError(refundedMessage,409);
  const sale=original.sale;if(sale.tenantId!==actor.tenantId)throw new PaymentError("Payment not found.",404);if(sale.status==="VOID")throw new PaymentError("A voided bill needs review.",409);
  await assertNoPendingPayment(tx,actor.tenantId,[`sale:${sale.id}`]);
  const due=sale.totalCents-sale.payments.reduce((sum,p)=>sum+p.amountCents,0);
  if(due!==body.expectedDueCents)throw new PaymentError("The bill changed. Refresh and review the remaining amount.",409);
  if(sale.membership&&await tx.visit.findFirst({where:{tenantId:actor.tenantId,membershipId:sale.membership.id,status:"CHECKED_IN",checkedOutAt:null},select:{id:true}}))throw new PaymentError("Check out active membership visits before correcting its payment.",409);
  const reversal=await tx.counterPayment.create({data:{tenantId:actor.tenantId,saleId:sale.id,requestId,requestHash:hash,reversalOfId:original.id,amountCents:-original.amountCents,method:original.method,methodLabel:`Entry correction · ${original.methodLabel}`,staffId:actor.employeeId,staffName:actor.name,notes:reason,correctionSnapshot:{beforeDueCents:due,afterDueCents:due+original.amountCents,membershipId:sale.membershipId,membershipStatus:sale.membership?.status??null}}});
  await tx.counterSale.update({where:{id:sale.id,tenantId:actor.tenantId},data:{status:"OPEN"}});
  if(sale.membership?.status==="ACTIVE"){
   await tx.membership.update({where:{id:sale.membership.id,tenantId:actor.tenantId},data:{status:"PAUSED",paymentSuspended:true}});
   await tx.membershipChange.create({data:{tenantId:actor.tenantId,familyId:sale.familyId,membershipId:sale.membership.id,action:"PAYMENT_CORRECTION",creditDelta:0,reason,staffId:actor.employeeId,staffName:actor.name,requestId:`payment-correction-${reversal.id}`,requestHash:hash}});
  }
  return {saved:true,replayed:false,paymentId:reversal.id,dueCents:due+original.amountCents};
 }
 const original=await tx.eventPayment.findFirst({where:{id:body.paymentId,tenantId:actor.tenantId},include:{cashRefunds:{where:{voidedAt:null},select:{id:true}},party:true}});
 if(!original)throw new PaymentError("Payment not found.",404);
 const prior=await tx.eventPayment.findFirst({where:{tenantId:actor.tenantId,partyId:original.partyId,requestId}});
 if(prior){if(prior.requestFingerprint!==hash||prior.reversalOfId!==original.id)throw new PaymentError("This request already saved different details.",409);return {saved:true,replayed:true,paymentId:prior.id};}
 if(original.providerMode||original.providerCheckoutId||original.reversalOfId||original.status!=="PAID"||Number(original.amount)<=0)throw new PaymentError("Square payments must use their original refund workflow. Entry reversals cannot be reversed again.",409);
 if(await tx.eventPayment.findUnique({where:{reversalOfId:original.id}}))throw new PaymentError("This payment was already reversed.",409);
  if(original.cashRefunds.length)throw new PaymentError(refundedMessage,409);
 await assertNoPendingPayment(tx,actor.tenantId,[`party:${original.partyId}`]);
 const amountCents=Math.round(Number(original.amount)*100),applied=original.balanceAppliedCents??(original.purpose==="BALANCE"?amountCents:null);
 if(applied===null)throw new PaymentError("This older deposit has no saved balance allocation. A manager must review its historical allocation before correcting it.",409);
 if(!Number.isSafeInteger(applied)||applied<0||applied>amountCents)throw new PaymentError("The original balance allocation needs financial review.",409);
 const p=original.party;if(p.tenantId!==actor.tenantId)throw new PaymentError("Payment not found.",404);const due=Math.round(Number(p.balanceDue??0)*100);
 if(due!==body.expectedDueCents)throw new PaymentError("The party balance changed. Refresh before correcting its payment.",409);
 const reversal=await tx.eventPayment.create({data:{tenantId:actor.tenantId,partyId:p.id,requestId,requestFingerprint:hash,reversalOfId:original.id,purpose:original.purpose,amount:new Prisma.Decimal(-amountCents/100),balanceAppliedCents:-applied,method:original.method,status:"PAID",staffEmployeeId:actor.employeeId,staffName:actor.name,notes:reason,correctionSnapshot:{beforeDueCents:due,afterDueCents:due+applied,previousStatus:p.status,previousDepositStatus:p.depositStatus}}});
 let resetDeposit=false;
 const originalEffect=original.correctionSnapshot as {depositSatisfied?:boolean;previousDepositStatus?:string}|null;
 if(p.depositStatus!=="WAIVED"&&(original.purpose==="DEPOSIT"||originalEffect?.depositSatisfied&&originalEffect.previousDepositStatus==="PENDING")){
  const deposited=await tx.eventPayment.aggregate({where:{tenantId:actor.tenantId,partyId:p.id,purpose:"DEPOSIT",status:"PAID"},_sum:{amount:true}});
  resetDeposit=Math.round(Number(deposited._sum.amount??0)*100)<Math.round(Number(p.depositAmount??0)*100);
 }
 await tx.party.update({where:{id:p.id,tenantId:actor.tenantId},data:{balanceDue:new Prisma.Decimal((due+applied)/100),...(resetDeposit?{depositStatus:"PENDING",depositMethod:null,depositCapturedAt:null}:{})}});
 if(resetDeposit)await tx.bookingMessage.updateMany({where:{tenantId:actor.tenantId,partyId:p.id,kind:{in:["CONFIRMATION","RESCHEDULED"]},status:{in:["DRAFT","QUEUED"]},attemptedAt:null},data:{status:"CANCELLED",failureCode:"PAYMENT_CORRECTED",automationKey:null}});
 await tx.eventTimelineItem.create({data:{tenantId:actor.tenantId,partyId:p.id,icon:"$",title:"Incorrect payment entry reversed",body:`${actor.name} reversed a $${(amountCents/100).toFixed(2)} recorded entry. ${reason}. No funds were returned. Booking status and signed documents were preserved; recorded balance is $${((due+applied)/100).toFixed(2)}.${resetDeposit?" Deposit requirement is unpaid and needs staff attention.":""}`,metadata:{originalPaymentId:original.id,reversalPaymentId:reversal.id,staffId:actor.employeeId}}});
 return {saved:true,replayed:false,paymentId:reversal.id,dueCents:due+applied};
}
