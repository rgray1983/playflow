import {NextResponse} from "next/server";
import {withStaff} from "@/lib/auth/staff";
import {prisma} from "@/lib/prisma";
import {attendanceReport} from "@/lib/reports/attendance";
import {reportFailure} from "@/lib/reports/response";
import {reportScope} from "@/lib/reports/scope";
async function get(request:Request){
  try{
    const {tenantId,timezone,from,through}=await reportScope(request);
    return NextResponse.json(await attendanceReport(prisma,tenantId,timezone,from,through));
  }catch(error){return reportFailure(error);}
}
export const GET = withStaff("reports.export",get);
