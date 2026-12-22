"use client";
import Link from "next/link";
import {useEffect,useState} from "react";
import {useStaffIdentity} from "@/components/StaffIdentity";
import CashRefundDialog from "@/components/payments/CashRefundDialog";
import ManualCorrectionDialog from "@/components/payments/ManualCorrectionDialog";
import PaymentRecoveryPanel from "@/components/payments/PaymentRecoveryPanel";
import RefundDialog from "@/components/payments/RefundDialog";
import {dollars} from "@/lib/counter/receipt";
import {downloadCsv,toCsv} from "@/lib/reports/csv";
import type {dailyReport} from "@/lib/reports/daily";
import {methodLabels,type MethodKey} from "@/lib/reports/labels";
import {refundTypeLabels,saleTypeLabels,type RefundType,type SaleType} from "@/lib/reports/sale-types";
import ExportButton from "./ExportButton";
import {Alert,Card,MoneyRow,Tile,message,requestJson,secondary} from "./ui";
type Report=Awaited<ReturnType<typeof dailyReport>>;
type Target={kind:"counter"|"party";paymentId:string};

export default function DailySales(){
  const [data,setData]=useState<Report|null>(null),[from,setFrom]=useState(""),[through,setThrough]=useState(""),[mode,setMode]=useState("live"),[revision,setRevision]=useState(0),[error,setError]=useState("");
  const [refund,setRefund]=useState(""),[correction,setCorrection]=useState<Target|null>(null),[cashRefund,setCashRefund]=useState<Target|null>(null);
  const permissions=useStaffIdentity()?.staff.permissions,canManage=permissions?.includes("payments.refund"),canExport=permissions?.includes("reports.export");
  useEffect(()=>{
    let active=true;
    requestJson<Report>(`/api/reports?${new URLSearchParams({...(from?{day:from}:{}),...(through?{through}:{}),mode})}`)
      .then(report=>{if(active){setData(report);setError("");}}).catch(error=>{if(active)setError(message(error));});
    return()=>{active=false;};
  },[from,through,mode,revision]);
  const changed=()=>setRevision(n=>n+1);
  const start=from||data?.day||"",end=through||data?.through||"";
  const manual=(p:{amountCents:number;providerMode:string|null;providerCheckoutId:string|null;reversalOfId:string|null;reversal:{id:string}|null})=>p.amountCents>0&&!p.providerMode&&!p.providerCheckoutId&&!p.reversalOfId&&!p.reversal;
  const payments=data?[
    ...data.counterPayments.map(p=>({id:p.id,label:p.sale.family.name,type:p.reversalOfId?"Entry correction":"Counter",source:"counter" as const,cents:p.amountCents,method:p.methodLabel,at:p.collectedAt,manual:manual(p),cash:p.method==="cash",returned:p.cashRefunds.reduce((sum,r)=>sum+r.amountCents,0)})),
    ...data.partyPayments.map(p=>({id:p.id,label:p.party.title,type:p.reversalOfId?"Entry correction":p.purpose==="DEPOSIT"?"Party deposit":"Party balance",source:"party" as const,cents:p.amountCents,method:p.providerMode?"Square card":p.method==="CARD"?"Card":p.method==="CASH"?"Cash":"Other",at:p.collectedAt,manual:manual(p),cash:p.method==="CASH",returned:p.cashRefunds.reduce((sum,r)=>sum+r.amountCents,0)})),
  ].sort((a,b)=>new Date(b.at).getTime()-new Date(a.at).getTime()):[];
  const when=(value:string|Date)=>new Date(value).toLocaleString("en-US",{timeZone:data?.timezone,month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
  function exportDisplayed(){
    if(!data)return;
    downloadCsv(`playflow-displayed-payments-${data.day}-${data.mode}.csv`,toCsv([["Payment ID","Type","Customer / party","Amount USD","Method","Collected at","Report mode"],...payments.map(p=>[p.id,p.type,p.label,{cents:p.cents},p.method,new Date(p.at).toISOString(),data.mode])]));
  }
  const b=data?.breakdown,saleTypes=(b?Object.entries(b.saleTypes):[]) as [SaleType,number][],refundTypes=(b?Object.entries(b.refundTypes):[]) as [RefundType,number][];
  return <div className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <p className="max-w-xl text-sm">Money by the date it was collected or returned, in {data?.timezone??"your business timezone"}. This is cash activity before Square fees, not income earned.</p>
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm">From<input type="date" value={start} onChange={e=>{setFrom(e.target.value);if(end<e.target.value)setThrough(e.target.value);}} className="ml-2 rounded-lg border bg-white p-2"/></label>
        <label className="text-sm">Through<input type="date" min={start} value={end} onChange={e=>{setFrom(start);setThrough(e.target.value);}} className="ml-2 rounded-lg border bg-white p-2"/></label>
        <label className="text-sm">Mode<select value={mode} onChange={e=>{setMode(e.target.value);setData(null);}} className="ml-2 rounded-lg border bg-white p-2"><option value="live">Live + manually recorded</option><option value="sandbox">Sandbox tests only</option></select></label>
        <button className={secondary} onClick={changed}>Refresh</button>
      </div>
    </div>
    {mode==="sandbox"&&<p className="rounded-xl bg-amber-100 p-4 font-semibold">Sandbox: simulated payments and refunds. No real money.</p>}
    {error&&<Alert>{error}</Alert>}
    {!data?!error&&<p role="status">Loading sales…</p>:<>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Collections" value={dollars(data.breakdown.collectedCents)} note={data.breakdown.correctionCents?`After ${dollars(-data.breakdown.correctionCents)} in entry corrections`:"Payments received"}/>
        <Tile label="Refunds" value={dollars(data.breakdown.refundCents)} note={data.breakdown.cashRefundCents?`${dollars(data.breakdown.cashRefundCents)} returned in cash`:"Money returned to customers"}/>
        <Tile label="Net collections" value={dollars(data.breakdown.netCents)} note="Collections minus refunds"/>
        <Tile label="Still owed today" value={dollars(data.outstanding.totalCents)} note={`${data.outstanding.count} open balance${data.outstanding.count===1?"":"s"}, all dates`}/>
      </div>
      {data.pending>0&&<p className="rounded-xl bg-amber-50 p-4 text-sm font-semibold">{data.pending} Square payment{data.pending===1?" needs":"s need"} review. Check {canManage?"Payment recovery below":"with a manager"} before collecting again.</p>}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="By payment method"><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{["Method","Collected","Refunded","Net"].map((h,i)=><th key={h} className={`py-2 ${i?"text-right":""}`}>{h}</th>)}</tr></thead><tbody className="tabular-nums">{(Object.keys(methodLabels) as MethodKey[]).map(key=>{const m=data.breakdown.methods[key];return <tr key={key} className="border-t"><td className="py-3">{methodLabels[key]}</td><td className="text-right">{dollars(m.receivedCents+m.correctionCents)}</td><td className="text-right">{dollars(m.refundCents)}</td><td className="text-right font-semibold">{dollars(m.netCents)}</td></tr>;})}</tbody></table></div></Card>
        <Card title="Collections by sale type"><div className="text-sm">{saleTypes.length?(Object.keys(saleTypeLabels) as SaleType[]).filter(type=>type in data.breakdown.saleTypes).map(type=><MoneyRow key={type} label={saleTypeLabels[type]} cents={data.breakdown.saleTypes[type]!}/>):<p>No collections in these dates.</p>}<MoneyRow strong label="Collections" cents={data.breakdown.collectedCents}/></div>
          {!!refundTypes.length&&<div className="text-sm"><h3 className="font-semibold">Refunds by sale type</h3>{refundTypes.map(([type,cents])=><MoneyRow key={type} label={refundTypeLabels[type]} cents={cents}/>)}</div>}
          {data.breakdown.depositCents!==0&&<p className="text-sm">Party deposits received in full: {dollars(data.breakdown.depositCents)}{saleTypes.some(([t])=>t==="TAXES"||t==="FEES")?", including any tax and fee portion shown above":""}.</p>}
          {data.breakdown.notItemizedCents!==0&&<p className="text-sm text-gray-600">{dollars(data.breakdown.notItemizedCents)} of party payments has no saved tax and fee split, so those are not itemized.</p>}
          {!!data.breakdown.taxCents&&<p className="text-sm text-gray-600">Taxes shown are the share of money collected. They are not a sales tax filing.</p>}
        </Card>
      </div>
      <Card title="Payment activity" action={canExport?<div className="flex flex-wrap gap-3"><ExportButton type="payments" from={data.day} through={data.through} mode={data.mode}>Export payments</ExportButton><ExportButton type="collections" from={data.day} through={data.through} mode={data.mode}>Export daily summary</ExportButton></div>:<button onClick={exportDisplayed} className={secondary}>Export displayed payments</button>}>
        {(data.counterPayments.length>=100||data.partyPayments.length>=100)&&<p className="text-sm">Showing the latest 100 counter and 100 party payments. The totals above include every payment.</p>}
        {!payments.length?<p>No collections for these dates and mode.</p>:<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{["Time","Customer / party","Type","Method","Amount",...(canManage?["Actions"]:[])].map(s=><th key={s} className="p-3">{s}</th>)}</tr></thead><tbody>{payments.map(p=><tr key={p.id} className="border-t"><td className="whitespace-nowrap p-3">{when(p.at)}</td><td className="p-3">{p.label}</td><td className="p-3">{p.type}</td><td className="p-3">{p.method}</td><td className="p-3 tabular-nums">{dollars(p.cents)}{p.returned>0&&<p className="text-xs">{dollars(p.returned)} returned in cash</p>}</td>{canManage&&<td className="p-3"><div className="flex flex-wrap gap-x-4">{p.manual&&p.cash&&<button className="min-h-11 underline" onClick={()=>setCashRefund({kind:p.source,paymentId:p.id})}>{p.returned?"Cash refunds":"Return cash"}</button>}{p.manual&&!p.returned&&<button className="min-h-11 underline" onClick={()=>setCorrection({kind:p.source,paymentId:p.id})}>Correct entry</button>}</div></td>}</tr>)}</tbody></table></div>}
        {!!data.cashReturns.length&&<div className="space-y-2 border-t pt-4 text-sm"><h3 className="font-semibold">Cash returned</h3>{data.cashReturns.map(r=><p key={r.id} className="flex justify-between gap-3"><span>{when(r.at)} · {r.label}</span><strong className="tabular-nums">{dollars(r.amountCents)}</strong></p>)}</div>}
      </Card>
      <Card title="Square receipts & refunds">
        <p className="text-sm">Refunds go to the original card and keep the bill settled. Use Correct entry only for money recorded by mistake.</p>
        {!data.checkouts.length&&<p>No completed Square checkouts started in these dates. Older receipts are in a party or family’s payment history.</p>}
        {data.checkouts.map(c=><article key={c.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm"><div><strong>{dollars(c.amountCents)}</strong> · {c.channel==="READER"?"Reader":"Card"} · {when(c.createdAt)}<p>Refunded / reserved: {dollars(c.refunds.filter(r=>["PENDING","COMPLETED","REVIEW"].includes(r.status)).reduce((n,r)=>n+r.amountCents,0))}</p></div><div className="flex gap-4">{c.receiptUrl&&<a href={c.receiptUrl} target="_blank" rel="noopener noreferrer" className="py-3 underline">Square receipt</a>}{canManage&&<button onClick={()=>setRefund(c.id)} className="min-h-11 underline">Review / issue refund</button>}</div></article>)}
        {data.refunds.map(r=><article key={r.id} className="rounded-lg border p-3 text-sm"><p>{dollars(r.amountCents)} · {r.status} · {r.reason||"No note"}</p><p>{r.staffName}</p>{canManage&&<button onClick={()=>setRefund(r.checkoutId)} className="min-h-11 underline">Review original refund</button>}</article>)}
      </Card>
      {canManage&&<PaymentRecoveryPanel mode={mode} refreshKey={revision} onChanged={changed}/>}
      <Card title="Outstanding balances">
        <p className="text-sm">Money still owed right now, across all dates. It is not part of collections. Cancelled parties and expired holds are left out.</p>
        <div className="text-sm"><MoneyRow label={`Counter bills (${data.outstanding.counter.count})`} cents={data.outstanding.counter.cents}/><MoneyRow label={`Party balances (${data.outstanding.party.count})`} cents={data.outstanding.party.cents}/><MoneyRow strong label="Total still owed" cents={data.outstanding.totalCents}/></div>
        {data.outstanding.unpaidDeposits.count>0&&<p className="text-sm">{data.outstanding.unpaidDeposits.count} upcoming part{data.outstanding.unpaidDeposits.count===1?"y has":"ies have"} {dollars(data.outstanding.unpaidDeposits.cents)} in unpaid deposits. This is shown separately and not added to the total.</p>}
        {data.outstanding.unbilledVisits.count>0&&<p className="text-sm">{data.outstanding.unbilledVisits.count} admission visit{data.outstanding.unbilledVisits.count===1?" has":"s have"} no bill yet, listed at {dollars(data.outstanding.unbilledVisits.listedCents)}. Bill them from <Link href="/pos" className="underline">POS</Link>.</p>}
        {data.missingAgreements>0&&<p className="text-sm">{data.missingAgreements} part{data.missingAgreements===1?"y":"ies"} in these dates still need{data.missingAgreements===1?"s":""} a rental agreement.</p>}
        {data.outstanding.count>data.unpaid.length&&<p className="text-sm">Showing the {data.unpaid.length} largest. The total includes all {data.outstanding.count}.</p>}
        {!data.unpaid.length?<p>No open balances.</p>:data.unpaid.map(u=><Link key={u.id} href={u.kind==="party"?`/parties/${u.id}`:"/pos"} className="flex justify-between gap-3 rounded-lg border p-3 text-sm"><span>{u.label} · {u.kind}</span><strong className="tabular-nums">{dollars(u.dueCents)}</strong></Link>)}
      </Card>
    </>}
    {refund&&<RefundDialog checkoutId={refund} onClose={()=>setRefund("")} onChanged={changed}/>}
    {correction&&<ManualCorrectionDialog {...correction} onClose={()=>setCorrection(null)} onChanged={changed}/>}
    {cashRefund&&<CashRefundDialog {...cashRefund} onClose={()=>setCashRefund(null)} onChanged={changed}/>}
  </div>;
}
