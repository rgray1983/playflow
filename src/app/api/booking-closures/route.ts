import {NextResponse} from "next/server";
import {withStaff,getStaffContext,getStaffTenant} from "@/lib/auth/staff";
import {prisma} from "@/lib/prisma";
import {changeClosure} from "@/lib/booking/closures";
import {BookingError,bookingTime} from "@/lib/booking/rules";
import {addDays,localDay,parseDay} from "@/lib/calendar/dates";
async function get(request:Request){
 const t=await getStaffTenant();if(!t)return NextResponse.json({error:"Business not found."},{status:404});
 try{const start=new URL(request.url).searchParams.get("date")??localDay(new Date(),t.timezone);parseDay(start);const from=bookingTime(start,"00:00",t.timezone,60).startTime,to=bookingTime(addDays(start,366),"00:00",t.timezone,60).startTime;
 const items=await prisma.bookingClosure.findMany({where:{tenantId:t.id,removedAt:null,endTime:{gt:from},startTime:{lt:to}},orderBy:[{startTime:"asc"},{id:"asc"}],take:101,select:{id:true,title:true,reason:true,startTime:true,endTime:true,allDay:true,staffName:true}});
 return NextResponse.json({timezone:t.timezone,items:items.slice(0,100),hasMore:items.length>100});
 }catch(e){if(e instanceof BookingError||e instanceof Error&&e.message==="Choose a valid calendar date.")return NextResponse.json({error:e.message},{status:400});throw e;}
}
async function post(request:Request){let body;try{body=await request.json();}catch{return NextResponse.json({error:"Invalid closure request."},{status:400});}if(!body||typeof body!=="object"||Array.isArray(body))return NextResponse.json({error:"Invalid closure request."},{status:400});
 try{return NextResponse.json(await prisma.$transaction(tx=>changeClosure(tx,getStaffContext(),body),{timeout:20000}));}catch(e){if(e instanceof BookingError)return NextResponse.json({error:e.message},{status:e.status});throw e;}
}
export const GET = withStaff("read",get);
export const POST = withStaff("settings.write",post);
