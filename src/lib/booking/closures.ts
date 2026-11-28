import {Prisma} from "@/generated/prisma/client";
import {bookingTime,BookingError,scheduleFrom} from "./rules";
import {addDays,parseDay} from "@/lib/calendar/dates";
import {signingHash} from "@/lib/waivers/signing";
import {hasPermission} from "@/lib/auth/permissions";
type Staff={tenantId:string;employeeId:string;name:string;accessRole:string};
export function closureInterval(body:Record<string,unknown>,timezone:string){
 const day=(key:string)=>{if(typeof body[key]!=="string")throw new BookingError("Choose the closure dates.");try{parseDay(body[key]);}catch{throw new BookingError("Choose valid closure dates.");}if(body[key]<"2000-01-01"||body[key]>"2100-12-31")throw new BookingError("Choose dates between 2000 and 2100.");return body[key];};
 if(typeof body.allDay!=="boolean")throw new BookingError("Choose a full-day or timed closure.");
 if(!body.allDay&&(typeof body.startTime!=="string"||typeof body.endTime!=="string"))throw new BookingError("Choose start and end times.");
 const startDate=day("startDate"),lastDate=day("endDate");
 const startTime=bookingTime(startDate,body.allDay?"00:00":String(body.startTime??""),timezone,60).startTime;
 const endTime=bookingTime(body.allDay?addDays(lastDate,1):lastDate,body.allDay?"00:00":String(body.endTime??""),timezone,60).startTime;
 if(endTime<=startTime||endTime.getTime()-startTime.getTime()>367*86400000)throw new BookingError("Choose an end after the start, within one year.");
 return {startTime,endTime,allDay:body.allDay};
}
export async function changeClosure(tx:Prisma.TransactionClient,staff:Staff,body:Record<string,unknown>){
 if(!hasPermission(staff.accessRole,"settings.write"))throw new BookingError("A manager must change booking closures.",403);
 if(typeof body.reason!=="string"||!body.reason.trim()||body.reason.length>1000)throw new BookingError("Enter a reason up to 1,000 characters.");
 await tx.$queryRaw(Prisma.sql`SELECT id FROM "Tenant" WHERE id=${staff.tenantId} FOR UPDATE`);
 if(body.action==="remove"){
  if(typeof body.id!=="string"||body.id.length>100)throw new BookingError("Choose a closure.");
  const closure=await tx.bookingClosure.findFirst({where:{id:body.id,tenantId:staff.tenantId}});
  if(!closure)throw new BookingError("Closure not found.",404);
  if(!closure.removedAt)await tx.bookingClosure.update({where:{id:closure.id,tenantId:staff.tenantId},data:{removedAt:new Date(),removedBy:staff.name,removalReason:body.reason.trim()}});
  return {id:closure.id,saved:true};
 }
 if(body.action!=="create"||typeof body.title!=="string"||!body.title.trim()||body.title.length>120||typeof body.requestId!=="string"||!/^[-a-zA-Z0-9]{16,100}$/.test(body.requestId))throw new BookingError("Enter a closure title and refresh the form before saving.");
 const requestHash=signingHash({body,staffId:staff.employeeId}),existing=await tx.bookingClosure.findUnique({where:{tenantId_requestId:{tenantId:staff.tenantId,requestId:body.requestId}}});
 if(existing){if(existing.requestHash!==requestHash)throw new BookingError("This request already saved a different closure.",409);return{id:existing.id,saved:true,replayed:true};}
 const tenant=await tx.tenant.findUniqueOrThrow({where:{id:staff.tenantId}}),interval=closureInterval(body,tenant.timezone);
 if(interval.endTime<=new Date())throw new BookingError("Choose a closure that ends in the future.");
 const buffer=scheduleFrom(tenant.bookingSettings).bufferMinutes*60000;
 const conflict=await tx.party.findFirst({where:{tenantId:staff.tenantId,status:{notIn:["CANCELLED","COMPLETED"]},OR:[{status:{not:"PENDING"}},{confirmationExpiresAt:null},{confirmationExpiresAt:{gt:new Date()}}],AND:[{OR:[{setupStartsAt:{lt:new Date(interval.endTime.getTime()+buffer)}},{setupStartsAt:null,startTime:{lt:new Date(interval.endTime.getTime()+buffer)}}]}],endTime:{gt:new Date(interval.startTime.getTime()-buffer)}},select:{id:true}});
 if(conflict)throw new BookingError("An existing booking, setup or turnaround overlaps this closure. Reschedule or cancel that booking first.",409);
 const closure=await tx.bookingClosure.create({data:{tenantId:staff.tenantId,title:body.title.trim(),reason:body.reason.trim(),...interval,staffId:staff.employeeId,staffName:staff.name,requestId:body.requestId,requestHash}});
 return{id:closure.id,saved:true,replayed:false};
}
