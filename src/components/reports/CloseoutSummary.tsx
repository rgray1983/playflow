"use client";
import {useStaffIdentity} from "@/components/StaffIdentity";
import {dollars} from "@/lib/counter/receipt";
import type {closeoutDetail} from "@/lib/closeout/service";
import {closeoutHTML,closeoutRows} from "@/lib/closeout/print";
import {secondary} from "./ui";
type Detail=Awaited<ReturnType<typeof closeoutDetail>>;
const actions:Record<string,string>={CLOSED:"Closed",RECLOSED:"Closed again",REOPENED:"Reopened"};
export default function CloseoutSummary({detail,onOpen}:{detail:Detail;onOpen:(id:string)=>void}){
  const business=useStaffIdentity()?.business.name??"PlayFlow";
  const when=(value:string|Date)=>new Date(value).toLocaleString("en-US",{timeZone:detail.timezone,dateStyle:"medium",timeStyle:"short"});
  function download(){
    const url=URL.createObjectURL(new Blob([closeoutHTML(business,detail)],{type:"text/html;charset=utf-8"})),link=document.createElement("a");
    link.href=url;link.download=`closeout-${detail.businessDay}-version-${detail.revision}.html`;link.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <div className="space-y-5 text-sm">
    <p className="font-semibold">{detail.businessDay} · version {detail.revision}{detail.reopened?" · later reopened":""}</p>
    {closeoutRows(detail).map(section=><section key={section.title}><h3 className="mb-1 font-semibold">{section.title}</h3>{section.rows.map(([label,cents])=><p key={label} className="flex justify-between gap-4 border-b py-2"><span>{label}</span><span className="tabular-nums">{dollars(cents)}</span></p>)}</section>)}
    {detail.note&&<p className="rounded-lg bg-gray-50 p-3">Note: {detail.note}</p>}
    <section className="space-y-1"><h3 className="font-semibold">History</h3>{detail.events.map(e=><p key={e.id}>{actions[e.action]??e.action} by {e.staffName}, {when(e.createdAt)}{e.reason&&e.action==="REOPENED"?`: ${e.reason}`:""}</p>)}</section>
    {detail.revisions.length>1&&<section className="flex flex-wrap items-center gap-3"><h3 className="font-semibold">Versions</h3>{detail.revisions.map(r=><button key={r.id} disabled={r.id===detail.id} className={secondary} onClick={()=>onOpen(r.id)}>Version {r.revision}</button>)}</section>}
    <button className={secondary} onClick={download}>Download printable summary</button>
  </div>;
}
