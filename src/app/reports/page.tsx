"use client";
import {useEffect,useState} from "react";
import {useStaffIdentity} from "@/components/StaffIdentity";
import Attendance from "@/components/reports/Attendance";
import Closeout from "@/components/reports/Closeout";
import DailySales from "@/components/reports/DailySales";
import Memberships from "@/components/reports/Memberships";
import {addDays,localDay} from "@/lib/calendar/dates";

const tabs=[
  {key:"sales",label:"Daily sales",permission:"payments.write"},
  {key:"closeout",label:"Closeout",permission:"closeout.manage"},
  {key:"attendance",label:"Attendance",permission:"reports.export"},
  {key:"memberships",label:"Memberships",permission:"reports.export"},
] as const;
type Tab=typeof tabs[number]["key"];

export default function Reports(){
  const identity=useStaffIdentity(),[tab,setTab]=useState<Tab>("sales");
  useEffect(()=>{const requested=new URLSearchParams(window.location.search).get("tab"),found=tabs.find(t=>t.key===requested);if(found)Promise.resolve(found.key).then(setTab);},[]);
  const visible=tabs.filter(t=>identity?.staff.permissions.includes(t.permission)),active=visible.find(t=>t.key===tab)??visible[0];
  function choose(key:Tab){setTab(key);window.history.replaceState(null,"",key==="sales"?"/reports":`/reports?tab=${key}`);}
  const today=identity?localDay(new Date(),identity.business.timezone):"";
  return <section className="public-scroll min-h-0 min-w-0 flex-1 overflow-y-auto p-4 text-[#1E293B] sm:p-7"><div className="mx-auto max-w-6xl space-y-5">
    <h1 className="text-3xl font-semibold">Reports</h1>
    {!identity?<p role="status">Loading reports…</p>:!active?<p className="rounded-xl bg-white p-5">Your role does not include reports. Ask an owner or manager if you need access.</p>:<>
      {visible.length>1&&<nav aria-label="Report sections" className="flex flex-wrap gap-2">{visible.map(t=><button key={t.key} aria-current={t.key===active.key?"page":undefined} onClick={()=>choose(t.key)} className={`min-h-11 rounded-lg px-4 py-2 text-sm font-semibold ${t.key===active.key?"bg-[#1E293B] text-white":"border bg-white"}`}>{t.label}</button>)}</nav>}
      {active.key==="sales"&&<DailySales/>}
      {active.key==="closeout"&&<Closeout/>}
      {active.key==="attendance"&&<Attendance initial={{from:addDays(today,-6),through:today}}/>}
      {active.key==="memberships"&&<Memberships initial={{from:`${today.slice(0,8)}01`,through:today}}/>}
    </>}
  </div></section>;
}
