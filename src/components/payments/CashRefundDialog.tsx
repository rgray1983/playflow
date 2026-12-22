"use client";
import {useEffect,useState,type FormEvent} from "react";
import SigningDialog from "@/components/forms/SigningDialog";
import {useStaffIdentity} from "@/components/StaffIdentity";
import {Alert,MoneyInput,input,message,parseMoney,postJson,primary,requestJson} from "@/components/reports/ui";
import {dollars} from "@/lib/counter/receipt";
import {beginAttempt,loadAttempt,saveAttempt,sendAttempt,type RefundAttempt} from "@/lib/payments/refund-attempt";
type Refund={id:string;requestId:string;amountCents:number;reason:string;staffName:string;refundedAt:string;voidedAt:string|null;voidedBy:string|null;voidReason:string|null};
type Review={label:string;amountCents:number;remainingCents:number;collectedAt:string;blockedReason:string|null;refunds:Refund[];rules:{enabled:boolean;allowFullRefund:boolean;allowPartialRefund:boolean;requireReason:boolean}};
const endpoint="/api/payments/cash-refunds";

export default function CashRefundDialog({kind,paymentId,onClose,onChanged}:{kind:"counter"|"party";paymentId:string;onClose:()=>void;onChanged:()=>void}){
  const [data,setData]=useState<Review|null>(null),[amount,setAmount]=useState(""),[reason,setReason]=useState(""),[ack,setAck]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[revision,setRevision]=useState(0);
  const [voiding,setVoiding]=useState(""),[voidReason,setVoidReason]=useState("");
  // A refund whose response was lost. The form stays locked to it until PlayFlow confirms what happened.
  const [pending,setPending]=useState<RefundAttempt|null>(()=>loadAttempt(kind,paymentId));
  const timeZone=useStaffIdentity()?.business.timezone;
  useEffect(()=>{
    let active=true;
    requestJson<Review>(`${endpoint}?${new URLSearchParams({kind,paymentId})}`).then(review=>{
      if(!active)return;
      setData(review);
      const lost=loadAttempt(kind,paymentId);
      if(lost&&review.refunds.some(r=>r.requestId===lost.request.requestId)){saveAttempt(kind,paymentId,null);setPending(null);setError("");setAmount("");setReason("");setNotice(`The ${dollars(lost.request.amountCents)} cash refund was already saved. Nothing was recorded twice.`);}
    }).catch(error=>{if(active)setError(message(error));});
    return()=>{active=false;};
  },[kind,paymentId,revision]);
  const when=(value:string)=>new Date(value).toLocaleString("en-US",{timeZone,dateStyle:"medium",timeStyle:"short"});
  async function send(attempt:RefundAttempt){
    setBusy(true);setError("");setNotice("");
    // Remember the attempt before sending it, so even a closed tab cannot lose track of it.
    saveAttempt(kind,paymentId,attempt);
    const {result,pending:unresolved}=await sendAttempt(attempt,async request=>{
      const response=await fetch(endpoint,{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"refund",...request})});
      return {status:response.status,body:await response.json().catch(()=>null)};
    });
    saveAttempt(kind,paymentId,unresolved);setPending(unresolved);
    if(result.state==="saved"){setNotice(`${dollars(attempt.request.amountCents)} cash refund recorded.`);setAmount("");setReason("");onChanged();}
    else setError(result.message);
    setBusy(false);setAck(false);setRevision(n=>n+1);
  }
  async function voidRefund(id:string){
    setBusy(true);setError("");setNotice("");
    try{await postJson(endpoint,{action:"void",id,reason:voidReason});setNotice("Cash refund record voided.");setVoiding("");setVoidReason("");onChanged();}
    catch(error){setError(message(error));}
    finally{setBusy(false);setRevision(n=>n+1);}
  }
  function submit(event:FormEvent){
    event.preventDefault();
    const amountCents=parseMoney(amount);
    if(!data||busy||pending)return;
    if(!amountCents){setError("Enter the amount being handed back.");return;}
    if(!ack)return;
    void send(beginAttempt(pending,{kind,paymentId,amountCents,expectedRemainingCents:data.remainingCents,reason,acknowledged:true},()=>crypto.randomUUID()));
  }
  return <SigningDialog title="Return cash" busy={busy} onClose={onClose}><div className="space-y-4">
    {error&&<Alert>{error}</Alert>}{notice&&<p role="status" className="rounded-lg bg-green-50 p-3">{notice}</p>}
    {!data?!error&&<p role="status">Loading payment…</p>:<>
      <section className="space-y-1 rounded-xl bg-gray-50 p-4"><h3 className="font-semibold">{data.label}</h3><p>Original cash payment: {dollars(data.amountCents)} · {when(data.collectedAt)}</p>{!pending&&<p className="text-lg font-semibold">Can still be returned: {dollars(Math.max(0,data.remainingCents))}</p>}</section>
      <p className="text-sm">Use this only when cash is handed back. The bill stays settled, and the booking, attendance and membership do not change.</p>
      {pending?<section className="space-y-3 rounded-xl bg-amber-50 p-4"><h3 className="font-semibold">Check the {dollars(pending.request.amountCents)} refund first</h3><p>PlayFlow did not confirm this refund. Do not hand back more cash or start another refund yet. Checking is safe: it finds the original, or saves it once.</p><button type="button" disabled={busy} className={primary} onClick={()=>send(pending)}>{busy?"Checking…":"Check original refund"}</button></section>:data.blockedReason?<p className="rounded-lg bg-amber-50 p-4">{data.blockedReason}</p>:!data.rules.enabled?<p className="rounded-lg bg-amber-50 p-4">Cash refunds are turned off in Commerce Settings.</p>:data.remainingCents>0&&<form onSubmit={submit} className="space-y-4">
        <MoneyInput label="Cash handed back" value={amount} disabled={busy} onChange={value=>{setAmount(value);setAck(false);}}/>
        {data.rules.allowFullRefund&&<button type="button" disabled={busy} className="min-h-11 rounded-lg border px-4 py-2 text-sm font-semibold" onClick={()=>{setAmount((data.remainingCents/100).toFixed(2));setAck(false);}}>Return all {dollars(data.remainingCents)}</button>}
        {!data.rules.allowPartialRefund&&<p className="text-sm">Company settings allow only a full refund.</p>}{!data.rules.allowFullRefund&&<p className="text-sm">Company settings allow only partial refunds.</p>}
        <label className="block font-semibold">Reason{data.rules.requireReason?"":" (optional)"}<textarea required={data.rules.requireReason} maxLength={500} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)} className={input}/></label>
        <label className="flex gap-3"><input type="checkbox" checked={ack} disabled={busy} onChange={e=>setAck(e.target.checked)}/><span>I am handing this cash to the customer now.</span></label>
        <button disabled={busy||!ack} className={primary}>{busy?"Saving…":"Record cash refund"}</button>
      </form>}
      {!!data.refunds.length&&<section className="space-y-3"><h3 className="font-semibold">Cash returned for this payment</h3>{data.refunds.map(r=><article key={r.id} className="space-y-2 rounded-lg border p-3 text-sm">
        <p className={r.voidedAt?"line-through":"font-semibold"}>{dollars(r.amountCents)} · {when(r.refundedAt)} · {r.staffName}</p><p>{r.reason||"No reason recorded"}</p>
        {r.voidedAt?<p className="font-semibold">Voided by {r.voidedBy}: {r.voidReason}</p>:voiding===r.id?<div className="space-y-2"><label className="block">Why is this record wrong?<input value={voidReason} maxLength={500} disabled={busy} onChange={e=>setVoidReason(e.target.value)} className={input}/></label><p>Void it only if this cash was never handed back.</p><div className="flex gap-3"><button disabled={busy||!voidReason.trim()} className="min-h-11 rounded-lg border px-4 font-semibold disabled:opacity-40" onClick={()=>voidRefund(r.id)}>Void this record</button><button disabled={busy} className="min-h-11 px-2 underline" onClick={()=>setVoiding("")}>Keep it</button></div></div>:<button disabled={busy} className="min-h-11 underline" onClick={()=>{setVoiding(r.id);setVoidReason("");}}>Recorded by mistake</button>}
      </article>)}</section>}
    </>}
  </div></SigningDialog>;
}
