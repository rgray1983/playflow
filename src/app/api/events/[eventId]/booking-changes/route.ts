import {NextResponse} from "next/server";
import {prisma} from "@/lib/prisma";
import {getStaffContext,withStaff,getStaffTenant} from "@/lib/auth/staff";
import {BookingError} from "@/lib/booking/rules";
import {changeBooking,rescheduleBlockedReason} from "@/lib/booking/changes";
import {reservationSlots} from "@/lib/booking/service";
import {localDay} from "@/lib/calendar/dates";
import {FormError} from "@/lib/waivers/signing";
type Params={params:Promise<{eventId:string}>};
async function get(request:Request,{params}:Params){
 const staff=getStaffContext(),p=await prisma.party.findFirst({where:{id:(await params).eventId,tenantId:staff.tenantId},select:{id:true,familyId:true,title:true,status:true,workflowStep:true,updatedAt:true,startTime:true,endTime:true,setupStartsAt:true,confirmationExpiresAt:true,depositStatus:true,depositAmount:true,balanceDue:true,signedForms:{where:{kind:"RENTAL",status:"VALID",signedAt:{not:null}},select:{id:true,version:true,signedAt:true},take:5},payments:{where:{status:"PAID"},select:{amount:true,providerMode:true}}}});
 if(!p)return NextResponse.json({error:"Booking not found."},{status:404});
 const t=await getStaffTenant();if(!t)return NextResponse.json({error:"Business not found."},{status:404});
 try{const blockedReason=rescheduleBlockedReason(p),date=new URL(request.url).searchParams.get("date"),slots=date&&!blockedReason?await reservationSlots(prisma,t,date,(p.endTime.getTime()-p.startTime.getTime())/60000,p.id):[];
 const changes=await prisma.bookingChange.findMany({where:{tenantId:staff.tenantId,partyId:p.id},orderBy:{createdAt:"desc"},take:20,select:{id:true,kind:true,actorKind:true,staffName:true,reason:true,createdAt:true,fromSnapshot:true,toSnapshot:true}});
 return NextResponse.json({party:{...p,depositAmount:Number(p.depositAmount??0),balanceDue:Number(p.balanceDue??0),payments:undefined,paidRecorded:p.payments.reduce((sum,v)=>sum+Number(v.amount),0),sandboxPayments:p.payments.some(v=>v.providerMode==="sandbox")},timezone:t.timezone,date:localDay(p.startTime,t.timezone),canReschedule:!blockedReason,rescheduleBlockedReason:blockedReason,holdExpired:p.status==="PENDING"&&!!p.confirmationExpiresAt&&p.confirmationExpiresAt<=new Date(),slots,changes});
 }catch(e){if(e instanceof BookingError)return NextResponse.json({error:e.message},{status:e.status});throw e;}
}
async function post(request:Request,{params}:Params){let body;try{body=await request.json();}catch{return NextResponse.json({error:"Invalid booking change."},{status:400});}if(!body||typeof body!=="object"||Array.isArray(body))return NextResponse.json({error:"Invalid booking change."},{status:400});try{return NextResponse.json(await prisma.$transaction(async tx=>changeBooking(tx,getStaffContext(),(await params).eventId,body),{timeout:20000}));}catch(e){if(e instanceof BookingError||e instanceof FormError)return NextResponse.json({error:e.message},{status:e.status});throw e;}}
export const GET = withStaff("parties.write",get);
export const POST = withStaff("parties.write",post);
