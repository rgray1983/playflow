import {getStaffTenant} from "@/lib/auth/staff";
import {localDay} from "@/lib/calendar/dates";
import {ReportError} from "./limits";
/** Reads the date range and always takes the business from the signed-in staff member. */
export async function reportScope(request:Request){
  const tenant=await getStaffTenant();
  if(!tenant)throw new ReportError("Business not found.",404);
  const query=new URL(request.url).searchParams,mode=query.get("mode")??"live",from=query.get("from")||localDay(new Date(),tenant.timezone);
  if(mode!=="live"&&mode!=="sandbox")throw new ReportError("Choose Live or Sandbox.");
  return {tenantId:tenant.id,timezone:tenant.timezone,from,through:query.get("through")||from,mode:mode as "live"|"sandbox",query};
}
