"use client";
import {useCallback,useEffect,useRef,useState,type FormEvent,type ReactNode} from "react";
import SigningDialog from "@/components/forms/SigningDialog";
import {dollars} from "@/lib/counter/receipt";
import type {closeoutDetail,closeoutView} from "@/lib/closeout/service";
import {movementLabels} from "@/lib/reports/labels";
import CloseoutSummary from "./CloseoutSummary";
import ExportButton from "./ExportButton";
import {Alert,Card,MoneyInput,MoneyRow,input,message,parseMoney,postJson,primary,requestJson,secondary} from "./ui";
type View=Awaited<ReturnType<typeof closeoutView>>;
type Detail=Awaited<ReturnType<typeof closeoutDetail>>;
const longDay=(day:string)=>new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US",{timeZone:"UTC",weekday:"long",month:"long",day:"numeric",year:"numeric"});
const difference=(cents:number)=>cents===0?"Balanced":`${dollars(Math.abs(cents))} ${cents>0?"over":"short"}`;
function Notice({children}:{children:ReactNode}){return <div className="space-y-2 rounded-xl bg-amber-50 p-4 text-sm">{children}</div>;}
/** Reuses one request ID until the details change, so retrying after a lost response is safe. */
function useRequestId(){
  const saved=useRef<{key:string;id:string}|null>(null);
  return useCallback((values:unknown)=>{const key=JSON.stringify(values);if(saved.current?.key!==key)saved.current={key,id:crypto.randomUUID()};return saved.current.id;},[]);
}

export default function Closeout(){
  const [day,setDay]=useState(""),[data,setData]=useState<View|null>(null),[error,setError]=useState(""),[notice,setNotice]=useState(""),[revision,setRevision]=useState(0);
  const [detail,setDetail]=useState<Detail|null>(null),[movement,setMovement]=useState(false),[reopening,setReopening]=useState(false);
  useEffect(()=>{
    let active=true;
    requestJson<View>(`/api/closeout?${new URLSearchParams(day?{day}:{})}`).then(view=>{if(active){setData(view);setError("");}}).catch(e=>{if(active)setError(message(e));});
    return()=>{active=false;};
  },[day,revision]);
  const refresh=()=>setRevision(n=>n+1);
  const open=(next:string)=>{setNotice("");setDay(next);};
  async function show(id:string){try{setDetail(await requestJson<Detail>(`/api/closeout?id=${encodeURIComponent(id)}`));}catch(e){setError(message(e));}}
  const when=(value:string|Date)=>new Date(value).toLocaleString("en-US",{timeZone:data?.timezone,dateStyle:"medium",timeStyle:"short"});
  const closed=data?.status==="CLOSED"?data.closeout:null;
  return <div className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div><h2 className="text-2xl font-semibold">{data?longDay(data.day):"Daily closeout"}</h2>{data&&<p className="mt-1 text-sm">{data.status==="CLOSED"?"Closed":data.status==="REOPENED"?"Reopened. Count again to close it.":data.day===data.today?"Today is open":"Not closed yet"} · {data.timezone}</p>}</div>
      <label className="text-sm">Day<input type="date" value={day||data?.day||""} max={data?.today} onChange={e=>e.target.value&&open(e.target.value)} className="ml-2 rounded-lg border bg-white p-2"/></label>
    </div>
    {error&&<Alert>{error} <button className="underline" onClick={refresh}>Try again</button></Alert>}
    {notice&&<p role="status" className="rounded-xl bg-green-50 p-4 font-semibold">{notice}</p>}
    {!data?!error&&<p role="status">Loading closeout…</p>:<>
      {closed?<Card title={difference(closed.differenceCents)} action={<span className="rounded-full bg-gray-100 px-3 py-1 text-sm font-semibold">Closed · version {closed.revision}</span>}>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">{([["Expected cash",closed.expectedCents],["Counted cash",closed.countedCents],["Removed for deposit",closed.removedCents],["Left in drawer",closed.countedCents-closed.removedCents]] as const).map(([label,cents])=><p key={label} className="text-sm">{label}<strong className="mt-1 block text-xl tabular-nums">{dollars(cents)}</strong></p>)}</div>
        {closed.note&&<p className="rounded-lg bg-gray-50 p-3 text-sm">{closed.note}</p>}
        <p className="text-sm text-gray-600">Closed by {closed.staffName}, {when(closed.createdAt)}.</p>
        {!!closed.changes.length&&<Notice><p className="font-semibold">Payments changed after this day was closed.</p><ul className="space-y-2">{closed.changes.map(c=>{const line=(c.after??c.before)!;return <li key={c.key}>{c.type==="ADDED"?"Added":c.type==="REMOVED"?"Removed":"Changed"}: {c.what} · {c.label} · {c.type==="CHANGED"&&c.before&&c.after?`${dollars(c.before.amountCents)} ${c.before.method}, now ${dollars(c.after.amountCents)} ${c.after.method}`:`${dollars(line.amountCents)} ${line.method}`}</li>;})}</ul><p>The saved closeout has not changed. Reopen the day to count and close it again.</p></Notice>}
        <div className="flex flex-wrap gap-3"><button className={secondary} onClick={()=>show(closed.id)}>View or print summary</button><button className={secondary} onClick={()=>setReopening(true)}>Reopen day</button></div>
      </Card>:<CloseForm key={`${data.day}:${data.closeout?.revision??0}`} data={data} onChanged={refresh} onDone={text=>{setNotice(text);refresh();}} onOpenDay={open}/>}
      <Card title="Other cash in and out" action={!closed&&<button className={secondary} onClick={()=>setMovement(true)}>Add cash in or out</button>}>
        {!data.preview.movements.length?<p className="text-sm">None recorded. Use this for change brought in, petty cash or a deposit made during the day. Return cash to customers from their original payment.</p>:data.preview.movements.map(m=><MovementRow key={m.id} item={m} locked={!!closed} when={when} onChanged={refresh}/>)}
      </Card>
      <Card title="Recent closeouts" action={<ExportButton type="closeouts" from={data.history.at(-1)?.businessDay??data.day} through={data.today}>Export closeouts</ExportButton>}>
        {!data.history.length?<p className="text-sm">Closed days will appear here.</p>:<div className="space-y-2">{data.history.map(h=><button key={h.id} onClick={()=>open(h.businessDay)} className="flex min-h-11 w-full flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-left text-sm"><span><strong>{longDay(h.businessDay)}</strong>{h.reopened?" · Reopened":""}{h.changes>0?<span className="ml-2 rounded-full bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900">Changed after close</span>:null}</span><span className="tabular-nums">Counted {dollars(h.countedCents)} · {difference(h.differenceCents)}</span></button>)}</div>}
      </Card>
    </>}
    {movement&&data&&<MovementDialog day={data.day} onClose={()=>setMovement(false)} onSaved={()=>{setMovement(false);refresh();}}/>}
    {reopening&&closed&&<ReopenDialog id={closed.id} onClose={()=>setReopening(false)} onSaved={()=>{setReopening(false);setNotice("Day reopened. The earlier closeout is still saved.");refresh();}}/>}
    {detail&&<SigningDialog title="Closeout summary" busy={false} onClose={()=>setDetail(null)}><CloseoutSummary detail={detail} onOpen={show}/></SigningDialog>}
  </div>;
}

function CloseForm({data,onChanged,onDone,onOpenDay}:{data:View;onChanged:()=>void;onDone:(text:string)=>void;onOpenDay:(day:string)=>void}){
  const {preview}=data,{drawer,warnings,starting}=preview;
  const typed=(cents:number|null)=>cents===null?"":(cents/100).toFixed(2);
  const [counted,setCounted]=useState(typed(starting.countedCents)),[typedOpening,setOpening]=useState<string|null>(null),[editOpening,setEditOpening]=useState(false),[removed,setRemoved]=useState(starting.removedCents?typed(starting.removedCents):""),[note,setNote]=useState("");
  const [answers,setAnswers]=useState<Record<string,string>>(()=>Object.fromEntries(Object.entries(starting.reentries).map(([id,cents])=>[id,typed(cents)]))),[ack,setAck]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const requestId=useRequestId();
  // Typed amounts survive a refresh, so a payment that lands mid-count never erases the count.
  const opening=typedOpening??typed(starting.openingCents);
  const openingCents=parseMoney(opening),countedCents=parseMoney(counted),removedCents=removed.trim()?parseMoney(removed):0;
  const earlier=preview.reentries.map(r=>({id:r.id,cents:r.id in answers?parseMoney(answers[r.id]):null,limit:r.amountCents}));
  const answered=earlier.every(r=>r.cents!==null&&r.cents<=r.limit),earlierCents=earlier.reduce((sum,r)=>sum+(r.cents??0),0);
  const activity=drawer.cashReceivedCents+drawer.correctionCents-drawer.cashRefundCents+drawer.cashInCents-drawer.cashOutCents+drawer.movedInCents-earlierCents;
  const expected=openingCents===null?null:openingCents+activity,gap=expected===null||countedCents===null?null:countedCents-expected;
  const openingChanged=starting.openingCents!==null&&openingCents!==starting.openingCents;
  const recounted=starting.countedCents!==null&&countedCents!==null&&countedCents!==starting.countedCents,removedChanged=starting.revision!==null&&removedCents!==null&&removedCents!==starting.removedCents;
  const needsNote=!!gap||openingChanged||recounted||removedChanged;
  const blocked=busy||gap===null||!answered||removedCents===null||(countedCents!==null&&removedCents>countedCents)||needsNote&&!note.trim()||warnings.unresolved>0&&!ack;
  async function submit(event:FormEvent){
    event.preventDefault();
    if(blocked||gap===null)return;
    const values={day:data.day,countedCents,removedCents,openingCents,note,reentries:Object.fromEntries(earlier.map(r=>[r.id,r.cents])),reviewHash:preview.reviewHash,acknowledgeUnresolved:ack};
    setBusy(true);setError("");
    try{await postJson("/api/closeout",{action:"close",...values,requestId:requestId(values)});onDone(`Day closed. ${difference(gap)}.`);}
    catch(e){setError(message(e));setBusy(false);}
  }
  return <form onSubmit={submit} className="space-y-5 rounded-xl bg-white p-5">
    {error&&<Alert>{error} <button type="button" className="underline" onClick={()=>{setError("");onChanged();}}>Refresh expected cash</button></Alert>}
    {!!warnings.unclosedDays.length&&<Notice><p className="font-semibold">Earlier days with cash are not closed.</p><p>Close them first so opening cash carries forward correctly.</p><div className="flex flex-wrap gap-2">{warnings.unclosedDays.map(d=><button type="button" key={d} className={secondary} onClick={()=>onOpenDay(d)}>{longDay(d)}</button>)}</div></Notice>}
    {warnings.timezoneShift&&<Notice><p>Your business timezone changed since the last closeout. This day may overlap it or leave a gap, so check payments around midnight.</p></Notice>}
    {starting.revision!==null&&<p className="rounded-xl bg-[#F6F0E6] p-4 text-sm">Counted cash and cash removed for deposit are kept from version {starting.revision}. Change them only if they were wrong or you counted again.{starting.note?` Earlier note: ${starting.note}`:""}</p>}
    {starting.openingCents===null&&<MoneyInput label="Cash in the drawer at the start of the day" value={opening} disabled={busy} onChange={setOpening} help="You only enter this for your first closeout. After that it carries forward."/>}
    {preview.reentries.map(r=><ReentryQuestion key={r.id} item={r} value={answers[r.id]} disabled={busy} onChange={value=>setAnswers(all=>({...all,[r.id]:value}))}/>)}
    <div className="grid gap-5 md:grid-cols-2">
      <div className="rounded-xl bg-[#F6F0E6] p-5"><p className="text-sm">Expected cash</p><strong className="mt-2 block text-4xl tabular-nums">{expected===null?"—":dollars(expected)}</strong>
        <details className="mt-3 text-sm"><summary className="min-h-11 cursor-pointer py-3 font-semibold">How this was calculated</summary>
          <MoneyRow label={preview.opening?`Opening cash, left on ${longDay(preview.opening.day)}`:"Opening cash"} cents={openingCents??0}/>
          <MoneyRow label="Cash payments received" cents={drawer.cashReceivedCents}/>
          {drawer.correctionCents!==0&&<MoneyRow label="Corrected cash entries" cents={drawer.correctionCents}/>}
          {drawer.movedInCents!==0&&<MoneyRow label="Re-entered later, counted here" cents={drawer.movedInCents}/>}
          {earlierCents!==0&&<MoneyRow label="Counted in an earlier drawer" cents={-earlierCents}/>}
          {drawer.cashRefundCents!==0&&<MoneyRow label="Cash returned to customers" cents={-drawer.cashRefundCents}/>}
          {drawer.cashInCents!==0&&<MoneyRow label="Cash added" cents={drawer.cashInCents}/>}
          {drawer.cashOutCents!==0&&<MoneyRow label="Cash taken out" cents={-drawer.cashOutCents}/>}
          <MoneyRow strong label="Expected cash" cents={expected??0}/>
          {starting.openingCents!==null&&(editOpening?<MoneyInput label="Opening cash" value={opening} disabled={busy} onChange={setOpening} help="Changing this requires a note."/>:<button type="button" className="min-h-11 underline" onClick={()=>setEditOpening(true)}>Opening cash was different</button>)}
        </details>
      </div>
      <div className="space-y-3"><MoneyInput large label="Counted cash" value={counted} disabled={busy} onChange={setCounted} help={recounted?`Version ${starting.revision} counted ${dollars(starting.countedCents!)}.`:"Count everything in the drawer, including opening cash."}/>
        {gap!==null&&<p role="status" className={`rounded-lg p-3 text-lg font-semibold ${gap===0?"bg-green-50 text-green-900":"bg-amber-100 text-amber-900"}`}>{difference(gap)}</p>}</div>
    </div>
    {(needsNote||note)&&<label className="block font-semibold">{gap?"What explains the difference?":recounted||removedChanged?"What changed since the last closeout?":"Note"}<textarea required={needsNote} maxLength={1000} value={note} disabled={busy} onChange={e=>setNote(e.target.value)} className={input}/><span className="mt-1 block text-sm font-normal text-gray-600">If you cannot explain it, say so. The difference is saved with the closeout.</span></label>}
    <MoneyInput label="Cash removed for deposit (optional)" value={removed} disabled={busy} onChange={setRemoved} help={removedChanged?`Version ${starting.revision} removed ${dollars(starting.removedCents)}. Changing it also changes the next day’s opening cash.`:countedCents===null||removedCents===null?"The rest carries forward as tomorrow’s opening cash.":removedCents>countedCents?"This is more than the cash you counted.":`${dollars(countedCents-removedCents)} stays in the drawer as the next opening cash.`}/>
    {warnings.unbilledVisits>0&&<p className="text-sm">{warnings.unbilledVisits} admission visit{warnings.unbilledVisits===1?" has":"s have"} no bill yet. You can still close the day.</p>}
    {warnings.unresolved>0&&<label className="flex gap-3 rounded-xl bg-amber-50 p-4 text-sm"><input type="checkbox" checked={ack} disabled={busy} onChange={e=>setAck(e.target.checked)}/><span>{warnings.unresolved} Square payment or refund still needs review. I will follow up in Daily sales. If it changes this day, the closeout will be flagged.</span></label>}
    <button disabled={blocked} className={`${primary} w-full md:w-auto`}>{busy?"Closing…":"Close day"}</button>
  </form>;
}

/** `value` is the amount already counted in the earlier drawer. */
function ReentryQuestion({item,value,disabled,onChange}:{item:View["preview"]["reentries"][number];value:string|undefined;disabled:boolean;onChange:(value:string)=>void}){
  const cents=value===undefined?null:parseMoney(value),[split,setSplit]=useState(cents!==null&&cents>0&&cents<item.amountCents);
  const options=[{label:"On this day",value:"0.00",checked:!split&&cents===0},{label:`On ${longDay(item.originalDay)}`,value:(item.amountCents/100).toFixed(2),checked:!split&&cents===item.amountCents}];
  return <fieldset className="space-y-2 rounded-xl bg-amber-50 p-4 text-sm"><legend className="float-left mb-2 w-full font-semibold">{dollars(item.amountCents)} from {item.label} replaces a corrected entry from {longDay(item.originalDay)}. When did this cash go in the drawer?</legend>
    {options.map(o=><label key={o.label} className="clear-both flex min-h-11 items-center gap-3"><input type="radio" name={item.id} checked={o.checked} disabled={disabled} onChange={()=>{setSplit(false);onChange(o.value);}}/>{o.label}</label>)}
    <label className="flex min-h-11 items-center gap-3"><input type="radio" name={item.id} checked={split} disabled={disabled} onChange={()=>{setSplit(true);onChange("");}}/>Part on each day</label>
    {split&&<MoneyInput label={`Amount already in the drawer on ${longDay(item.originalDay)}`} value={value??""} disabled={disabled} onChange={onChange} help={cents!==null&&cents>item.amountCents?"This is more than the payment.":cents!==null?`${dollars(item.amountCents-cents)} counts toward this day.`:undefined}/>}
  </fieldset>;
}

function MovementRow({item,locked,when,onChanged}:{item:View["preview"]["movements"][number];locked:boolean;when:(value:string|Date)=>string;onChanged:()=>void}){
  const [asking,setAsking]=useState(false),[reason,setReason]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
  async function save(){setBusy(true);setError("");try{await postJson("/api/closeout/movements",{action:"void",id:item.id,reason});onChanged();}catch(e){setError(message(e));setBusy(false);}}
  return <article className="space-y-2 rounded-lg border p-3 text-sm"><p className={`flex justify-between gap-3 ${item.voidedAt?"line-through":""}`}><span><strong>{movementLabels[item.kind]}</strong> · {item.reason}</span><span className="tabular-nums">{dollars(item.kind==="CASH_IN"?item.amountCents:-item.amountCents)}</span></p><p className="text-gray-600">{item.staffName} · {when(item.createdAt)}</p>
    {error&&<Alert>{error}</Alert>}{item.voidedAt?<p>Voided by {item.voidedBy}: {item.voidReason}</p>:!locked&&(asking?<div className="flex flex-wrap items-end gap-3"><label className="grow">Why void this entry?<input value={reason} maxLength={1000} disabled={busy} onChange={e=>setReason(e.target.value)} className={input}/></label><button disabled={busy||!reason.trim()} className={secondary} onClick={save}>Void entry</button><button disabled={busy} className="min-h-11 underline" onClick={()=>setAsking(false)}>Keep it</button></div>:<button className="min-h-11 underline" onClick={()=>setAsking(true)}>Void</button>)}</article>;
}
function MovementDialog({day,onClose,onSaved}:{day:string;onClose:()=>void;onSaved:()=>void}){
  const [kind,setKind]=useState("CASH_OUT"),[amount,setAmount]=useState(""),[reason,setReason]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),requestId=useRequestId();
  async function save(event:FormEvent){
    event.preventDefault();
    const amountCents=parseMoney(amount);
    if(!amountCents){setError("Enter an amount above zero.");return;}
    const values={day,kind,amountCents,reason};setBusy(true);setError("");
    try{await postJson("/api/closeout/movements",{action:"add",...values,requestId:requestId(values)});onSaved();}catch(e){setError(message(e));setBusy(false);}
  }
  return <SigningDialog title="Cash in or out" busy={busy} onClose={onClose}><form onSubmit={save} className="space-y-4">{error&&<Alert>{error}</Alert>}<p className="text-sm">For {longDay(day)}. To give money back to a customer, use Return cash on their payment instead.</p><label className="block font-semibold">What happened?<select value={kind} disabled={busy} onChange={e=>setKind(e.target.value)} className={input}>{Object.entries(movementLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label><MoneyInput label="Amount" value={amount} disabled={busy} onChange={setAmount}/><label className="block font-semibold">Reason<input required maxLength={1000} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)} className={input}/></label><button disabled={busy||!reason.trim()} className={primary}>{busy?"Saving…":"Save"}</button></form></SigningDialog>;
}
function ReopenDialog({id,onClose,onSaved}:{id:string;onClose:()=>void;onSaved:()=>void}){
  const [reason,setReason]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),requestId=useRequestId();
  async function save(event:FormEvent){event.preventDefault();const values={id,reason};setBusy(true);setError("");try{await postJson("/api/closeout",{action:"reopen",...values,requestId:requestId(values)});onSaved();}catch(e){setError(message(e));setBusy(false);}}
  return <SigningDialog title="Reopen day" busy={busy} onClose={onClose}><form onSubmit={save} className="space-y-4">{error&&<Alert>{error}</Alert>}<p className="text-sm">The saved closeout stays on record. Closing again adds a new version.</p><label className="block font-semibold">Why does this day need to be reopened?<textarea required maxLength={1000} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)} className={input}/></label><button disabled={busy||!reason.trim()} className={primary}>{busy?"Reopening…":"Reopen day"}</button></form></SigningDialog>;
}
