import {NextResponse} from "next/server";
import {withStaff} from "@/lib/auth/staff";
import {prisma} from "@/lib/prisma";
import {membershipReport} from "@/lib/reports/memberships";
import {reportFailure} from "@/lib/reports/response";
import {reportScope} from "@/lib/reports/scope";
async function get(request:Request){
  try{
    const {tenantId,timezone,from,through}=await reportScope(request);
    const {rows,...report}=await membershipReport(prisma,tenantId,timezone,from,through);
    return NextResponse.json({...report,total:rows.length,endingSoon:report.endingSoon.slice(0,100),endingSoonCount:report.endingSoon.length});
  }catch(error){return reportFailure(error);}
}
export const GET = withStaff("reports.export",get);
