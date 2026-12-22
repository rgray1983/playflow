"use client";
import {useState} from "react";
import {downloadCsv} from "@/lib/reports/csv";
import type {ExportType} from "@/lib/reports/exports";
import {message,secondary} from "./ui";
export default function ExportButton({type,from,through,mode="live",children}:{type:ExportType;from:string;through:string;mode?:string;children:string}){
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  async function save(){
    setBusy(true);setError("");
    try{
      const response=await fetch(`/api/reports/export?${new URLSearchParams({type,from,through,mode})}`,{cache:"no-store"});
      if(!response.ok)throw new Error((await response.json().catch(()=>({}))).error||"Unable to create this export.");
      const name=/filename="([^"]+)"/.exec(response.headers.get("Content-Disposition")??"")?.[1]??`playflow-${type}.csv`;
      downloadCsv(name,await response.blob());
    }catch(error){setError(message(error));}finally{setBusy(false);}
  }
  return <span className="inline-flex flex-col gap-1"><button type="button" disabled={busy||!from} onClick={save} className={secondary}>{busy?"Preparing…":children}</button>{error&&<span role="alert" className="max-w-xs text-sm text-red-700">{error}</span>}</span>;
}
