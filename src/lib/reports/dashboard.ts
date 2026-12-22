import {deliveryIssues} from "@/lib/communications/delivery-events";
import {prisma} from "@/lib/prisma";
import {dayRange} from "@/lib/calendar/day-range";
import {ledgerTotals} from "./ledger";
export async function dashboardFinance(tenantId:string,timezone:string,day:string){
 const range=dayRange(day,timezone);
 const [totals,sandboxCounter,sandboxParty,pending,unpaidParties,messages]=await Promise.all([
  ledgerTotals(prisma,tenantId,"live",range),
  prisma.counterPayment.aggregate({where:{tenantId,collectedAt:range,providerMode:"sandbox"},_sum:{amountCents:true}}),
  prisma.eventPayment.aggregate({where:{tenantId,collectedAt:range,status:"PAID",providerMode:"sandbox"},_sum:{amount:true}}),
  prisma.providerCheckout.count({where:{tenantId,status:{in:["PENDING","REVIEW"]}}}),
  prisma.party.findMany({where:{tenantId,startTime:range,balanceDue:{gt:0},status:{not:"CANCELLED"},OR:[{status:{not:"PENDING"}},{confirmationExpiresAt:null},{confirmationExpiresAt:{gt:new Date()}}]},orderBy:{startTime:"asc"},take:5,select:{id:true,title:true,balanceDue:true,depositStatus:true}}),
  prisma.bookingMessage.count({where:{tenantId,OR:[{status:{in:["FAILED","REVIEW"]}},{deliveryStatus:{in:deliveryIssues}},{automationError:{not:null}}]}}),
 ]);
 return {...totals,sandboxCents:(sandboxCounter._sum.amountCents??0)+Math.round(Number(sandboxParty._sum.amount??0)*100),pending,messages,unpaidParties:unpaidParties.map(p=>({...p,balanceCents:Math.round(Number(p.balanceDue)*100),balanceDue:undefined}))};
}
