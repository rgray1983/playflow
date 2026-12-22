"use client";
import type {ReactNode} from "react";
import {dollars} from "@/lib/counter/receipt";

export const primary="min-h-11 rounded-lg bg-[#1E293B] px-5 py-3 font-semibold text-white disabled:opacity-40";
export const secondary="min-h-11 rounded-lg border bg-white px-4 py-2 text-sm font-semibold disabled:opacity-40";
export const input="mt-2 block w-full rounded-lg border bg-white p-3";

export function Card({title,action,children}:{title:string;action?:ReactNode;children:ReactNode}){
  return <section className="space-y-4 rounded-xl bg-white p-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-semibold">{title}</h2>{action}</div>
    {children}
  </section>;
}
export function Tile({label,value,note}:{label:string;value:string|number;note?:string}){
  return <article className="rounded-xl bg-white p-5"><p className="text-sm">{label}</p><strong className="mt-2 block text-2xl tabular-nums">{value}</strong>{note&&<p className="mt-1 text-xs text-gray-600">{note}</p>}</article>;
}
export function MoneyRow({label,cents,strong}:{label:string;cents:number;strong?:boolean}){
  return <div className={`flex justify-between gap-4 py-2 ${strong?"border-t font-semibold":""}`}><span>{label}</span><span className="tabular-nums">{dollars(cents)}</span></div>;
}
export function Alert({children}:{children:ReactNode}){
  return <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{children}</p>;
}
/** Accepts what staff type, such as 412.5 or 1,250. Returns null until it is a valid amount. */
export function parseMoney(value:string){
  const text=value.trim().replace(/^\$/,"").replace(/,/g,"");
  return /^\d{1,6}(\.\d{0,2})?$/.test(text)?Math.round(Number(text)*100):null;
}
export function MoneyInput({label,value,onChange,disabled,help,large}:{label:string;value:string;onChange:(value:string)=>void;disabled?:boolean;help?:string;large?:boolean}){
  return <label className="block font-semibold">{label}
    <input inputMode="decimal" autoComplete="off" placeholder="0.00" value={value} disabled={disabled} onChange={event=>onChange(event.target.value)} className={`${input} tabular-nums ${large?"text-2xl":""}`}/>
    {help&&<span className="mt-1 block text-sm font-normal text-gray-600">{help}</span>}
  </label>;
}
export function RangeFields({from,through,onChange}:{from:string;through:string;onChange:(range:{from:string;through:string})=>void}){
  return <div className="flex flex-wrap gap-3">
    <label className="text-sm">From<input type="date" value={from} onChange={e=>e.target.value&&onChange({from:e.target.value,through:through<e.target.value?e.target.value:through})} className="ml-2 rounded-lg border bg-white p-2"/></label>
    <label className="text-sm">Through<input type="date" value={through} min={from} onChange={e=>e.target.value&&onChange({from,through:e.target.value})} className="ml-2 rounded-lg border bg-white p-2"/></label>
  </div>;
}
export async function requestJson<T>(url:string,init?:RequestInit):Promise<T>{
  const response=await fetch(url,{cache:"no-store",...init}).catch(()=>{throw new Error("PlayFlow could not be reached. Check the connection and try again.");}),data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.error||"Something went wrong. Try again.");
  return data;
}
export const postJson=<T,>(url:string,body:object)=>requestJson<T>(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
export const message=(error:unknown)=>error instanceof Error?error.message:"Something went wrong. Try again.";
