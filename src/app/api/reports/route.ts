import {NextResponse} from "next/server";
import {getStaffTenant,withStaff} from "@/lib/auth/staff";
import {dailyReport} from "@/lib/reports/daily";
import {ReportError} from "@/lib/reports/limits";
import {localDay} from "@/lib/calendar/dates";
import {reportFailure} from "@/lib/reports/response";
async function get(request:Request){
  const tenant=await getStaffTenant();
  if(!tenant)return NextResponse.json({error:"Business not found."},{status:404});
  const query=new URL(request.url).searchParams,mode=query.get("mode")??"live",day=query.get("day")??localDay(new Date(),tenant.timezone);
  try{
    if(mode!=="live"&&mode!=="sandbox")throw new ReportError("Choose Live or Sandbox.");
    return NextResponse.json(await dailyReport(tenant.id,tenant.timezone,day,mode,query.get("through")||day));
  }catch(error){return reportFailure(error);}
}
export const GET = withStaff("payments.write",get);
