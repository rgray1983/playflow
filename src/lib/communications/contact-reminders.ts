import type {Prisma} from "@/generated/prisma/client";
import {preparePartyMessages} from "./service";

// Called inside the audited contact-edit transaction, after the parent's email is saved.
export async function refreshParentReminders(tx:Prisma.TransactionClient,tenantId:string,parentId:string,email:string|null){
 const now=new Date(),recipient=email?.trim().toLowerCase()??"";
 const parties=await tx.party.findMany({where:{tenantId,primaryParentId:parentId,startTime:{gt:now},status:{notIn:["CANCELLED","COMPLETED"]}},select:{id:true}});
 for(const party of parties){
  await tx.bookingMessage.updateMany({where:{tenantId,partyId:party.id,kind:"REMINDER",status:{in:["DRAFT","QUEUED"]},attemptedAt:null,attemptCount:0,recipient:{not:recipient}},data:{status:"CANCELLED",failureCode:"BOOKING_CHANGED",automationKey:null}});
  if(recipient)await preparePartyMessages(tx,tenantId,party.id,{remindersOnly:true});
 }
}
