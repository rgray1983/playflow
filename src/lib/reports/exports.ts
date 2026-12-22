import {Prisma} from "@/generated/prisma/client";
import {dayRange} from "@/lib/calendar/day-range";
import {localDay} from "@/lib/calendar/dates";
import type {CloseoutSnapshot} from "@/lib/closeout/service";
import {attendanceDetail,attendanceReport} from "./attendance";
import {membershipReport} from "./memberships";
import {membershipStatusLabels} from "./labels";
import {kindLabels,ledgerEntries,methodLabels,summarize,type LedgerEntry,type ReportMode} from "./ledger";
import {refundTypeLabels,saleTypeLabels,type RefundType,type SaleType} from "./sale-types";
import {ReportError,checkRange,checkRows,MAX_REPORT_ROWS} from "./limits";
import type {CsvCell} from "./csv";

export const exportTypes=["payments","collections","attendance","attendance-detail","memberships","closeouts"] as const;
export type ExportType=typeof exportTypes[number];
type Scope={tenantId:string;timezone:string;from:string;through:string;mode:ReportMode};
const usd=(cents:number)=>({cents});

export async function exportRows(db:Prisma.TransactionClient,type:string,scope:Scope):Promise<CsvCell[][]>{
  const {tenantId,timezone,from,through,mode}=scope;
  checkRange(from,through);
  const clock=(at:Date|null)=>at?at.toLocaleTimeString("en-US",{timeZone:timezone,hour:"2-digit",minute:"2-digit",hourCycle:"h23"}):"";
  const day=(at:Date|null)=>at?localDay(at,timezone):"";
  if(type==="payments"){
    const entries=await ledgerEntries(db,tenantId,mode,dayRange(from,timezone,through));
    const isRefund=(e:LedgerEntry)=>e.kind==="SQUARE_REFUND"||e.kind==="CASH_REFUND";
    const kinds=(e:LedgerEntry)=>isRefund(e)?refundTypeLabels[e.refundType??"UNCLASSIFIED"]:(Object.keys(e.types) as SaleType[]).map(t=>saleTypeLabels[t]).join("; ");
    return [["Date","Time","Entry type","Method","Sale type","Bill or party reference","Amount USD","Payment ID","Report mode"],
      ...entries.map((e):CsvCell[]=>[day(e.at),clock(e.at),kindLabels[e.kind],methodLabels[e.method],kinds(e),e.reference,usd(isRefund(e)?-e.amountCents:e.amountCents),e.id,mode])];
  }
  if(type==="collections"){
    const entries=await ledgerEntries(db,tenantId,mode,dayRange(from,timezone,through)),days=new Map<string,LedgerEntry[]>();
    for(const e of entries){const key=day(e.at);days.set(key,[...(days.get(key)??[]),e]);}
    const saleTypes=Object.keys(saleTypeLabels) as SaleType[],refundTypes=(Object.keys(refundTypeLabels) as RefundType[]).filter(t=>entries.some(e=>e.refundType===t));
    const row=(label:string,list:LedgerEntry[]):CsvCell[]=>{const s=summarize(list);return [label,usd(s.receivedCents),usd(s.correctionCents),usd(s.collectedCents),usd(s.refundCents),usd(s.netCents),...saleTypes.map(t=>usd(s.saleTypes[t]??0)),...refundTypes.map(t=>usd(s.refundTypes[t]??0))];};
    return [["Date","Payments received USD","Entry corrections USD","Collections USD","Refunds USD","Net collections USD",...saleTypes.map(t=>`Collected: ${saleTypeLabels[t]} USD`),...refundTypes.map(t=>`Refunded: ${refundTypeLabels[t]} USD`)],
      ...[...days.keys()].sort().map(key=>row(key,days.get(key)!)),row("Total",entries)];
  }
  if(type==="attendance"){
    const report=await attendanceReport(db,tenantId,timezone,from,through);
    const row=(label:string,d:Omit<typeof report.totals,"day">):CsvCell[]=>[label,d.admissions,d.memberships,d.other,d.openPlay,d.party,d.total];
    return [["Date","Open play: admissions","Open play: memberships","Open play: other","Open play total","Party guests","All check-ins"],...report.days.map(d=>row(d.day,d)),row("Total",report.totals)];
  }
  if(type==="attendance-detail"){
    const rows=await attendanceDetail(db,tenantId,timezone,from,through);
    return [["Date","Time in","Time out","Attendance","Visit type","Child","Party reference"],...rows.map((r):CsvCell[]=>[day(r.in),clock(r.in),clock(r.out),r.source,r.type,r.child,r.party])];
  }
  if(type==="memberships"){
    const report=await membershipReport(db,tenantId,timezone,from,through);
    return [["Family","Plan","Coverage","Status today","Starts","Ends","Ended early on","Renewal","Visits used","Visit limit","Visits left"],
      ...report.rows.map((r):CsvCell[]=>[r.family,r.plan,r.coverage,membershipStatusLabels[r.state],day(r.startsAt),day(r.endsAt),day(r.cancelledAt),r.renewal?"Yes":"No",r.used,r.needsReview?"Needs review":r.limit??"Unlimited",r.needsReview?"Needs review":r.remaining??"Unlimited"])];
  }
  if(type==="closeouts"){
    const rows=await db.dailyCloseout.findMany({where:{tenantId,businessDay:{gte:from,lte:through}},orderBy:[{businessDay:"asc"},{revision:"asc"}],take:MAX_REPORT_ROWS+1,include:{events:{where:{action:"REOPENED"}}}});
    checkRows(rows.length);
    return [["Date","Revision","Later reopened","Opening cash USD","Expected cash USD","Counted cash USD","Over or short USD","Removed for deposit USD","Collections USD","Refunds USD","Net collections USD","Closed by","Closed on","Closed at"],
      ...rows.map((c):CsvCell[]=>{const s=(c.snapshot as unknown as CloseoutSnapshot).summary;return [c.businessDay,c.revision,c.events.length?"Yes":"No",usd(c.openingCents),usd(c.expectedCents),usd(c.countedCents),usd(c.countedCents-c.expectedCents),usd(c.removedCents),usd(s.collectedCents),usd(s.refundCents),usd(s.netCents),c.staffName,day(c.createdAt),clock(c.createdAt)];})];
  }
  throw new ReportError("Choose a report to export.");
}
