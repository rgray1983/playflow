"use client";
import {useEffect,useState} from "react";
import type {attendanceReport} from "@/lib/reports/attendance";
import ExportButton from "./ExportButton";
import {Alert,Card,RangeFields,Tile,message,requestJson} from "./ui";
type Report=Awaited<ReturnType<typeof attendanceReport>>;
const hourLabel=(hour:number)=>`${hour%12||12} ${hour<12?"AM":"PM"}`;
export default function Attendance({initial}:{initial:{from:string;through:string}}){
  const [range,setRange]=useState(initial),[data,setData]=useState<Report|null>(null),[error,setError]=useState("");
  useEffect(()=>{
    let active=true;
    requestJson<Report>(`/api/reports/attendance?${new URLSearchParams(range)}`).then(d=>{if(active){setData(d);setError("");}}).catch(e=>{if(active)setError(message(e));});
    return()=>{active=false;};
  },[range]);
  const busiest=Math.max(1,...(data?.hours.map(h=>h.count)??[]));
  return <div className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-4"><p className="max-w-xl text-sm">Children counted at check-in, in your business timezone. Open play and party guests are counted separately.</p><RangeFields {...range} onChange={setRange}/></div>
    {error&&<Alert>{error}</Alert>}
    {!data?!error&&<p role="status">Loading attendance…</p>:<>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Tile label="All check-ins" value={data.totals.total}/><Tile label="Open play, admission" value={data.totals.admissions} note={data.totals.other?`Plus ${data.totals.other} with no saved type`:undefined}/><Tile label="Open play, membership" value={data.totals.memberships}/><Tile label="Party guests" value={data.totals.party} note="No-shows not counted"/></div>
      {!data.totals.total?<Card title="Daily attendance"><p>No check-ins in these dates.</p></Card>:<>
        <div className="grid gap-5 lg:grid-cols-2">
          <Card title="Busiest hours"><div className="space-y-2 text-sm">{data.hours.filter(h=>h.count).map(h=><div key={h.hour} className="grid grid-cols-[4rem_1fr_3rem] items-center gap-3"><span>{hourLabel(h.hour)}</span><span className="h-4 rounded bg-gray-100"><span className="block h-4 rounded bg-[#63BDEB]" style={{width:`${h.count/busiest*100}%`}}/></span><span className="text-right tabular-nums">{h.count}</span></div>)}</div></Card>
          <Card title="Open play by type">{data.types.length?<div className="text-sm">{data.types.map(t=><div key={t.type} className="flex justify-between gap-4 border-b py-2"><span>{t.type}</span><span className="tabular-nums">{t.count}</span></div>)}</div>:<p>No open play visits in these dates.</p>}</Card>
        </div>
        <Card title="Daily attendance" action={<ExportButton type="attendance" {...range}>Export daily counts</ExportButton>}><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{["Date","Admission","Membership","Party guests","Total"].map((h,i)=><th key={h} className={`p-3 ${i?"text-right":""}`}>{h}</th>)}</tr></thead><tbody className="tabular-nums">{data.days.map(d=><tr key={d.day} className="border-t"><td className="p-3">{d.day}</td><td className="p-3 text-right">{d.admissions}</td><td className="p-3 text-right">{d.memberships}</td><td className="p-3 text-right">{d.party}</td><td className="p-3 text-right font-semibold">{d.total}</td></tr>)}</tbody></table></div></Card>
        <Card title="Detailed visit list" action={<ExportButton type="attendance-detail" {...range}>Export visit details</ExportButton>}><p className="text-sm">Includes visit times with each child’s first name and last initial. Contact, birth date and medical details are never included. Share it only with people who need it.</p></Card>
      </>}
    </>}
  </div>;
}
