import {prisma} from "@/lib/prisma";
import {dayRange} from "@/lib/calendar/day-range";
import {ledgerEntries,ledgerTotals,paymentSource,summarize,toCents,type ReportMode} from "./ledger";
import {outstandingBalances,OPEN_BALANCE_ROWS} from "./outstanding";
import {checkRange} from "./limits";
export {collections} from "./ledger";
export const reportRange=(day:string,timezone:string)=>dayRange(day,timezone);

const byNewest=[{collectedAt:"desc" as const},{id:"asc" as const}];
export async function dailyReport(tenantId:string,timezone:string,day:string,mode:ReportMode,through=day){
  checkRange(day,through);
  const range=dayRange(day,timezone,through),source=paymentSource(mode),cashRefunds={where:{voidedAt:null},select:{id:true,amountCents:true}};
  const [summary,entries,counterPayments,partyPayments,checkouts,refunds,outstanding,pending,missingAgreements]=await Promise.all([
    ledgerTotals(prisma,tenantId,mode,range),
    ledgerEntries(prisma,tenantId,mode,range),
    prisma.counterPayment.findMany({where:{tenantId,collectedAt:range,...source},orderBy:byNewest,take:100,select:{id:true,saleId:true,amountCents:true,method:true,methodLabel:true,providerMode:true,providerCheckoutId:true,reversalOfId:true,reversal:{select:{id:true}},cashRefunds,collectedAt:true,sale:{select:{family:{select:{name:true}}}}}}),
    prisma.eventPayment.findMany({where:{tenantId,collectedAt:range,status:"PAID",...source},orderBy:byNewest,take:100,select:{id:true,partyId:true,amount:true,purpose:true,method:true,providerMode:true,providerCheckoutId:true,reversalOfId:true,reversal:{select:{id:true}},cashRefunds,collectedAt:true,party:{select:{title:true}}}}),
    prisma.providerCheckout.findMany({where:{tenantId,mode,status:"PAID",createdAt:range},orderBy:{createdAt:"desc"},take:100,select:{id:true,amountCents:true,receiptUrl:true,channel:true,createdAt:true,refunds:{select:{id:true,amountCents:true,status:true}}}}),
    prisma.paymentRefund.findMany({where:{tenantId,mode,OR:[{createdAt:range},{completedAt:range},{status:{in:["PENDING","REVIEW"]}}]},orderBy:{createdAt:"desc"},take:100,select:{id:true,checkoutId:true,amountCents:true,reason:true,status:true,createdAt:true,completedAt:true,staffName:true}}),
    outstandingBalances(prisma,tenantId),
    prisma.providerCheckout.count({where:{tenantId,mode,status:{in:["PENDING","REVIEW"]}}}),
    prisma.party.count({where:{tenantId,status:{notIn:["CANCELLED","COMPLETED"]},startTime:range,signedForms:{none:{tenantId,kind:"RENTAL",status:"VALID",signedAt:{not:null}}}}}),
  ]);
  const {rows:unpaid,...outstandingTotals}=outstanding;
  return {
    day,through,timezone,mode,summary,breakdown:summarize(entries),
    counterPayments,partyPayments:partyPayments.map(p=>({...p,amountCents:toCents(p.amount),amount:undefined})),
    checkouts,refunds,cashReturns:entries.filter(e=>e.kind==="CASH_REFUND").slice(0,100).map(({id,label,amountCents,at})=>({id,label,amountCents,at})),
    unpaid,outstanding:outstandingTotals,pending,missingAgreements,limit:OPEN_BALANCE_ROWS,
  };
}
