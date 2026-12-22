import {NextResponse} from "next/server";
import {prisma} from "@/lib/prisma";
import {getStaffContext,withStaff} from "@/lib/auth/staff";
import {cashRefundReview,recordCashRefund,voidCashRefund} from "@/lib/payments/cash-refunds";
import {reportFailure} from "@/lib/reports/response";
import {readBody} from "@/lib/reports/request";
async function get(request:Request){
  const query=new URL(request.url).searchParams;
  try{return NextResponse.json(await cashRefundReview(prisma,getStaffContext(),query.get("kind"),query.get("paymentId")));}
  catch(error){return reportFailure(error);}
}
async function post(request:Request){
  try{
    const {action,...input}=await readBody(request),actor=getStaffContext();
    if(action!=="refund"&&action!=="void")return NextResponse.json({error:"Choose a cash refund action."},{status:400});
    return NextResponse.json(await prisma.$transaction(tx=>action==="refund"?recordCashRefund(tx,actor,input):voidCashRefund(tx,actor,input),{maxWait:10000,timeout:20000}));
  }catch(error){return reportFailure(error);}
}
export const GET = withStaff("payments.refund",get);
export const POST = withStaff("payments.refund",post);
