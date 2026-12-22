import {NextResponse} from "next/server";
import {prisma} from "@/lib/prisma";
import {getStaffContext,withStaff} from "@/lib/auth/staff";
import {addMovement,voidMovement} from "@/lib/closeout/service";
import {ReportError} from "@/lib/reports/limits";
import {readBody} from "@/lib/reports/request";
import {reportFailure} from "@/lib/reports/response";
async function post(request:Request){
  try{
    const {action,...input}=await readBody(request),actor=getStaffContext();
    if(action!=="add"&&action!=="void")throw new ReportError("Choose a cash action.");
    return NextResponse.json(await prisma.$transaction(tx=>action==="add"?addMovement(tx,actor,input):voidMovement(tx,actor,input),{maxWait:10000,timeout:20000}));
  }catch(error){return reportFailure(error);}
}
export const POST = withStaff("closeout.manage",post);
