"use client";
import Link from "next/link";
import {useEffect,useState} from "react";
import {membershipStatusLabels,type MembershipState} from "@/lib/reports/labels";
import type {membershipReport} from "@/lib/reports/memberships";
import ExportButton from "./ExportButton";
import {Alert,Card,RangeFields,Tile,message,requestJson} from "./ui";
type Report=Omit<Awaited<ReturnType<typeof membershipReport>>,"rows">&{total:number;endingSoonCount:number};
export default function Memberships({initial}:{initial:{from:string;through:string}}){
  const [range,setRange]=useState(initial),[data,setData]=useState<Report|null>(null),[error,setError]=useState("");
  useEffect(()=>{
    let active=true;
    requestJson<Report>(`/api/reports/memberships?${new URLSearchParams(range)}`).then(d=>{if(active){setData(d);setError("");}}).catch(e=>{if(active)setError(message(e));});
    return()=>{active=false;};
  },[range]);
  const date=(value:string|Date|null)=>value?new Date(value).toLocaleDateString("en-US",{timeZone:data?.timezone,dateStyle:"medium"}):"No end date";
  return <div className="space-y-5">
    {error&&<Alert>{error}</Alert>}
    {!data?!error&&<p role="status">Loading memberships…</p>:<>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">{(Object.keys(membershipStatusLabels) as MembershipState[]).map(state=><Tile key={state} label={membershipStatusLabels[state]} value={data.states[state]} note="Today"/>)}</div>
      <Card title="Activity" action={<RangeFields {...range} onChange={setRange}/>}><div className="grid grid-cols-2 gap-4 text-sm md:grid-cols-4">{([["New memberships",data.period.started],["Renewals",data.period.renewed],["Ended",data.period.ended],["Membership visits",data.period.visitsUsed]] as const).map(([label,value])=><p key={label}>{label}<strong className="mt-1 block text-2xl tabular-nums">{value}</strong></p>)}</div></Card>
      <Card title="Ending in the next 30 days" action={<ExportButton type="memberships" {...range}>Export all memberships</ExportButton>}>
        {!data.endingSoon.length?<p>No active memberships end in the next 30 days.</p>:<div className="space-y-3">{data.endingSoonCount>data.endingSoon.length&&<p className="text-sm">Showing the first {data.endingSoon.length} of {data.endingSoonCount}.</p>}{data.endingSoon.map(m=><Link key={m.id} href={`/families/${m.familyId}`} className="flex flex-wrap justify-between gap-3 rounded-lg border p-3 text-sm"><span><strong>{m.family}</strong> · {m.plan} · {m.coverage}</span><span>Ends {date(m.endsAt)}{m.remaining!==null?` · ${m.remaining} visits left`:""}</span></Link>)}</div>}
      </Card>
    </>}
  </div>;
}
