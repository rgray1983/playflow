import {NextResponse} from "next/server";
import {FormError} from "@/lib/waivers/signing";
import {PaymentError} from "@/lib/payments/rules";
import {ReportError} from "./limits";
/** Shows expected problems to staff. Anything else reaches withStaff, which logs it and hides details. */
export function reportFailure(error:unknown){
  if(error instanceof ReportError||error instanceof PaymentError||error instanceof FormError)return NextResponse.json({error:error.message},{status:error.status});
  if(error instanceof Error&&error.message==="Choose a valid calendar date.")return NextResponse.json({error:error.message},{status:400});
  throw error;
}
