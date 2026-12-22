import {daysBetween} from "@/lib/calendar/day-range";

export const MAX_REPORT_DAYS=366,MAX_REPORT_ROWS=10000;
export class ReportError extends Error {
  constructor(message:string,public status=400){super(message);}
}
export function checkRange(from:string,through:string){
  const days=daysBetween(from,through);
  if(days<1)throw new ReportError("Choose an end date on or after the start date.");
  if(days>MAX_REPORT_DAYS)throw new ReportError(`Choose ${MAX_REPORT_DAYS} days or fewer.`);
  return days;
}
/** Queries ask for one extra row, so an oversized report is refused instead of silently cut off. */
export function checkRows(count:number){
  if(count>MAX_REPORT_ROWS)throw new ReportError(`This report has more than ${MAX_REPORT_ROWS.toLocaleString("en-US")} entries. Choose a shorter date range.`,413);
}
