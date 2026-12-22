import {NextResponse} from "next/server";
import {prisma} from "@/lib/prisma";
import {getStaffContext,withStaff} from "@/lib/auth/staff";
import {closeDay,closeoutDetail,closeoutView,reopenDay} from "@/lib/closeout/service";
import {ReportError} from "@/lib/reports/limits";
import {readBody} from "@/lib/reports/request";
import {reportFailure} from "@/lib/reports/response";
async function get(request:Request){
  const query=new URL(request.url).searchParams,id=query.get("id"),actor=getStaffContext();
  try{return NextResponse.json(id?await closeoutDetail(prisma,actor,id.slice(0,100)):await closeoutView(prisma,actor,query.get("day")));}
  catch(error){return reportFailure(error);}
}
async function post(request:Request){
  try{
    const {action,...input}=await readBody(request),actor=getStaffContext();
    if(action!=="close"&&action!=="reopen")throw new ReportError("Choose a closeout action.");
    return NextResponse.json(await prisma.$transaction(tx=>action==="close"?closeDay(tx,actor,input):reopenDay(tx,actor,input),{maxWait:10000,timeout:30000}));
  }catch(error){return reportFailure(error);}
}
export const GET = withStaff("closeout.manage",get);
export const POST = withStaff("closeout.manage",post);
