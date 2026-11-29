import {NextResponse} from "next/server";
import {getStaffContext,withStaff} from "@/lib/auth/staff";
import {prisma} from "@/lib/prisma";
import {changeBooking} from "@/lib/booking/changes";
import {BookingError} from "@/lib/booking/rules";
import {FormError} from "@/lib/waivers/signing";
type Params={params:Promise<{eventId:string}>};
async function post(request:Request,{params}:Params){
 let body;try{body=await request.json();}catch{return NextResponse.json({error:"Refresh the booking and review the cancellation confirmation."},{status:400});}
 if(!body||typeof body!=="object"||Array.isArray(body)||body.action!=="cancel")return NextResponse.json({error:"Choose cancellation in the booking manager."},{status:400});
 const {eventId}=await params;
 try{return NextResponse.json(await prisma.$transaction(tx=>changeBooking(tx,getStaffContext(),eventId,body),{timeout:20000}));}catch(e){if(e instanceof BookingError||e instanceof FormError)return NextResponse.json({error:e.message},{status:e.status});throw e;}
}
export const POST = withStaff("parties.write",post);
