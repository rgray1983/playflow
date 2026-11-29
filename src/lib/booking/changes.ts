import {Prisma,type Party} from "@/generated/prisma/client";
import {BookingError} from "./rules";
import {reservationSlots} from "./service";
import {assertNoPendingPayment} from "@/lib/payments/pending";
import {preparePartyMessages} from "@/lib/communications/service";
import {signingHash} from "@/lib/waivers/signing";
import {hasPermission} from "@/lib/auth/permissions";
import {assertBookingReady} from "./confirmation";
type Staff={tenantId:string;employeeId:string;name:string;accessRole:string};
export function bookingSnapshot(p:Pick<Party,"status"|"startTime"|"endTime"|"setupStartsAt"|"depositStatus"|"depositAmount"|"balanceDue">){return {status:p.status,startTime:p.startTime.toISOString(),endTime:p.endTime.toISOString(),setupStartsAt:p.setupStartsAt?.toISOString()??null,depositStatus:p.depositStatus,depositAmount:String(p.depositAmount??0),balanceDue:String(p.balanceDue??0)};}
type RescheduleState={status:string;workflowStep:string|null;startTime:Date;confirmationExpiresAt:Date|null};
export function rescheduleBlockedReason(p:RescheduleState,now=new Date()):string|null{
 if(!["PENDING","CONFIRMED"].includes(p.status))return "Only an unstarted pending or confirmed booking can be rescheduled.";
 if(p.status==="PENDING"&&p.confirmationExpiresAt&&p.confirmationExpiresAt<=now)return "This unpaid hold has expired and its time has been released. Create a new booking to choose an available date and time.";
 if(![null,"PENDING","AWAITING_DEPOSIT","CONFIRMED"].includes(p.workflowStep))return "This booking has moved beyond the reservation stage. Open the party to review its workflow.";
 if(p.startTime<=now)return "This party's start time has passed. Create a new booking for a future date.";
 return null;
}
export function canReschedule(p:RescheduleState){return rescheduleBlockedReason(p)===null;}
export async function retireBookingMessages(tx:Prisma.TransactionClient,tenantId:string,partyId:string){
 await tx.bookingMessage.updateMany({where:{tenantId,partyId,status:{in:["DRAFT","QUEUED"]},attemptedAt:null},data:{status:"CANCELLED",failureCode:"BOOKING_CHANGED",automationKey:null}});
}
export async function changeBooking(tx:Prisma.TransactionClient,staff:Staff,partyId:string,body:Record<string,unknown>){
 if(!hasPermission(staff.accessRole,"parties.write"))throw new BookingError("Booking management permission is required.",403);
 const reason=body.reason??"";if(typeof reason!=="string"||reason.length>1000)throw new BookingError("Staff notes must be text up to 1,000 characters.");
 if(body.acknowledged!==true||typeof body.action!=="string"||!["reschedule","cancel"].includes(body.action)||typeof body.requestId!=="string"||!/^[-a-zA-Z0-9]{16,100}$/.test(body.requestId)||typeof body.updatedAt!=="string")throw new BookingError("Choose an action, acknowledge the change and refresh the booking details.");
 const allowed=["action","acknowledged","reason","requestId","updatedAt",...(body.action==="reschedule"?["date","time"]:[])];if(Object.keys(body).some(k=>!allowed.includes(k)))throw new BookingError("This booking change includes an unsupported field.");
 const requestHash=signingHash({partyId,staffId:staff.employeeId,body});
 await tx.$queryRaw(Prisma.sql`SELECT id FROM "Tenant" WHERE id=${staff.tenantId} FOR UPDATE`);
 const existing=await tx.bookingChange.findUnique({where:{tenantId_requestId:{tenantId:staff.tenantId,requestId:body.requestId}}});
 if(existing){if(existing.requestHash!==requestHash||existing.partyId!==partyId)throw new BookingError("This request already saved different booking details.",409);return{saved:true,replayed:true,changeId:existing.id};}
 const p=await tx.party.findFirst({where:{id:partyId,tenantId:staff.tenantId}});if(!p)throw new BookingError("Booking not found.",404);
 if(p.updatedAt.toISOString()!==body.updatedAt)throw new BookingError("The booking changed while this window was open. Close and reopen it to review the latest details.",409);
 if(["CANCELLED","COMPLETED","IN_PROGRESS","CLEANING_UP"].includes(p.status))throw new BookingError("Only an unstarted active booking can be changed here.",409);
 await assertNoPendingPayment(tx,staff.tenantId,[`party:${p.id}`]);
 if(await tx.partyGuest.count({where:{tenantId:staff.tenantId,partyId:p.id,status:"CHECKED_IN"}}))throw new BookingError("Check out the party guests before changing this booking.",409);
 const tenant=await tx.tenant.findUniqueOrThrow({where:{id:staff.tenantId}});
 let data:Prisma.PartyUpdateInput;
 if(body.action==="reschedule"){
  const blockedReason=rescheduleBlockedReason(p);if(blockedReason)throw new BookingError(blockedReason,409);
  if(p.status==="CONFIRMED")await assertBookingReady(tx,p);
  if(p.familyId&&!await tx.family.findFirst({where:{id:p.familyId,tenantId:staff.tenantId,status:"ACTIVE"},select:{id:true}}))throw new BookingError("Restore the hosting family before rescheduling.",409);
  if(typeof body.date!=="string"||typeof body.time!=="string")throw new BookingError("Choose a new date and time.");
  const duration=(p.endTime.getTime()-p.startTime.getTime())/60000,slots=await reservationSlots(tx,tenant,body.date,duration,p.id),slot=slots.find(s=>s.time===body.time);
  if(!slot?.available)throw new BookingError("That time is unavailable. Refresh availability and choose another time.",409);
  if(slot.startTime.getTime()===p.startTime.getTime()&&slot.endTime.getTime()===p.endTime.getTime())throw new BookingError("Choose a different party date or time.");
  data={startTime:slot.startTime,endTime:slot.endTime,setupStartsAt:slot.setupStartsAt,eventDate:slot.eventDate,bookingRevision:{increment:1}};
 }else data={status:"CANCELLED",workflowStep:"CANCELLED",bookingRevision:{increment:1}};
 const updated=await tx.party.update({where:{id:p.id,tenantId:staff.tenantId},data});
 const kind=body.action==="reschedule"?"RESCHEDULED":"CANCELLATION";
 const change=await tx.bookingChange.create({data:{tenantId:staff.tenantId,partyId:p.id,revision:updated.bookingRevision,kind,wasConfirmed:!!p.confirmedAt,staffId:staff.employeeId,staffName:staff.name,reason:reason.trim(),fromSnapshot:bookingSnapshot(p),toSnapshot:bookingSnapshot(updated),requestId:body.requestId,requestHash}});
 await retireBookingMessages(tx,staff.tenantId,p.id);
 const formatted=(value:Date)=>value.toLocaleString("en-US",{timeZone:tenant.timezone,dateStyle:"full",timeStyle:"short"});
 await tx.eventTimelineItem.create({data:{tenantId:staff.tenantId,partyId:p.id,icon:body.action==="reschedule"?"↔":"×",title:body.action==="reschedule"?"Party rescheduled":"Party cancelled",body:body.action==="reschedule"?`${staff.name} moved the party from ${formatted(p.startTime)} to ${formatted(updated.startTime)} (${tenant.timezone}). ${reason.trim()?`${reason.trim()}. `:""}Price and recorded payments were retained; original signed documents were preserved.`:`${staff.name} cancelled the party. ${reason.trim()?`${reason.trim()}. `:""}Reserved time released; no refund or credit issued. Review recorded payments under the signed agreement.`,metadata:{changeId:change.id,staffId:staff.employeeId,previousStatus:p.status,nextStatus:updated.status,revision:updated.bookingRevision}}});
 await preparePartyMessages(tx,staff.tenantId,p.id,{change:{id:change.id,revision:updated.bookingRevision,kind,...(kind==="RESCHEDULED"?{previousDateTime:`${formatted(p.startTime)} – ${formatted(p.endTime)} (${tenant.timezone})`}:{})}});
 return{saved:true,replayed:false,changeId:change.id};
}

export async function cancelParentHold(tx:Prisma.TransactionClient,tenantId:string,p:Party,parent:{id:string;familyId:string;firstName:string;lastName:string}){
 if(p.tenantId!==tenantId||p.primaryParentId!==parent.id||p.familyId!==parent.familyId||p.status!=="PENDING"||p.depositStatus!=="PENDING")throw new BookingError("Contact the venue to cancel this booking.",409);
 await assertNoPendingPayment(tx,tenantId,[`party:${p.id}`]);
 if(await tx.eventPayment.findFirst({where:{tenantId,partyId:p.id,status:"PAID"},select:{id:true}}))throw new BookingError("Contact the venue to review this paid booking before cancellation.",409);
 const fromSnapshot=bookingSnapshot(p),previousRevision=p.bookingRevision;
 const updated=await tx.party.update({where:{id:p.id,tenantId},data:{status:"CANCELLED",workflowStep:"CANCELLED",bookingRevision:{increment:1}}});
 const requestId=`parent-cancel:${p.id}:${previousRevision}`,staffName=`${parent.firstName} ${parent.lastName}`.trim();
 const change=await tx.bookingChange.create({data:{tenantId,partyId:p.id,revision:updated.bookingRevision,kind:"CANCELLATION",wasConfirmed:false,actorKind:"PARENT",staffId:parent.id,staffName,reason:"Hosting parent cancelled the unpaid hold",fromSnapshot,toSnapshot:bookingSnapshot(updated),requestId,requestHash:signingHash({partyId:p.id,parentId:parent.id,requestId})}});
 await retireBookingMessages(tx,tenantId,p.id);
 await tx.eventTimelineItem.create({data:{tenantId,partyId:p.id,title:"Pending booking cancelled by parent",body:"The unpaid temporary hold was released. No refund or credit issued; history preserved.",icon:"×",metadata:{changeId:change.id,parentId:parent.id}}});
 await preparePartyMessages(tx,tenantId,p.id,{change:{id:change.id,revision:updated.bookingRevision,kind:"CANCELLATION"}});
}
