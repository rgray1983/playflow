import type {closeoutDetail} from "./service";
import {dollars} from "@/lib/counter/receipt";
import {methodLabels,type MethodKey} from "@/lib/reports/labels";
import {refundTypeLabels,saleTypeLabels,type RefundType,type SaleType} from "@/lib/reports/sale-types";
type Detail=Awaited<ReturnType<typeof closeoutDetail>>;
type Section={title:string;rows:[string,number][]};
/** The same figures on screen and on paper. */
export function closeoutRows(d:Detail):Section[]{
  const s=d.summary,c=d.drawer,some=(rows:[string,number][])=>rows.filter(([,cents])=>cents!==0);
  return [
    {title:"Cash drawer",rows:[["Opening cash",d.openingCents],["Cash payments received",c.cashReceivedCents],...some([["Corrected cash entries",c.correctionCents],["Re-entered later, counted here",c.movedInCents],["Counted in an earlier drawer",-c.earlierCents],["Cash returned to customers",-c.cashRefundCents],["Cash added",c.cashInCents],["Cash taken out",-c.cashOutCents]]),["Expected cash",d.expectedCents],["Counted cash",d.countedCents],["Over or short",d.differenceCents],["Removed for deposit",d.removedCents],["Left in drawer",d.countedCents-d.removedCents]]},
    {title:"Collections and refunds",rows:[["Payments received",s.receivedCents],["Entry corrections",s.correctionCents],["Collections",s.collectedCents],["Refunds",-s.refundCents],["Net collections",s.netCents]]},
    {title:"Net by payment method",rows:(Object.keys(methodLabels) as MethodKey[]).map(key=>[methodLabels[key],s.methods[key].netCents])},
    {title:"Collections by sale type",rows:(Object.keys(saleTypeLabels) as SaleType[]).filter(t=>s.saleTypes[t]).map(t=>[saleTypeLabels[t],s.saleTypes[t]!])},
    {title:"Refunds by sale type",rows:(Object.keys(refundTypeLabels) as RefundType[]).filter(t=>s.refundTypes[t]).map((t):[string,number]=>[refundTypeLabels[t],s.refundTypes[t]!])},
    {title:"Still owed when closed (not collections)",rows:[["Counter bills",d.outstanding.counter.cents],["Party balances",d.outstanding.party.cents]] as [string,number][]},
  ].filter((section):section is Section=>section.rows.length>0);
}
const escape=(value:unknown)=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
export function closeoutHTML(business:string,d:Detail){
  const closed=new Date(d.createdAt).toLocaleString("en-US",{timeZone:d.timezone,dateStyle:"medium",timeStyle:"short"});
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Closeout ${escape(d.businessDay)}</title><style>body{font:16px system-ui;color:#17212b;max-width:720px;margin:40px auto;padding:24px}table{width:100%;border-collapse:collapse}td{padding:8px 0;border-bottom:1px solid #ddd}td:last-child{text-align:right}h2{font-size:18px;margin-top:28px}@media print{body{margin:0}}</style><h1>${escape(business)}</h1><p>Daily closeout for ${escape(d.businessDay)}, version ${d.revision}${d.reopened?" (later reopened)":""}<br>Closed by ${escape(d.staffName)}, ${escape(closed)} (${escape(d.timezone)})</p>${closeoutRows(d).map(s=>`<h2>${escape(s.title)}</h2><table>${s.rows.map(([label,cents])=>`<tr><td>${escape(label)}</td><td>${escape(dollars(cents))}</td></tr>`).join("")}</table>`).join("")}${d.note?`<h2>Note</h2><p>${escape(d.note)}</p>`:""}<p>Collections are money received before Square fees. They are not income earned or a bank settlement report.</p></html>`;
}
