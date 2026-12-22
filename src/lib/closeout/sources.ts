import {Prisma} from "@/generated/prisma/client";
import {addDays,localDay} from "@/lib/calendar/dates";
import {signingHash} from "@/lib/waivers/signing";
import {kindLabels,ledgerEntries,methodKey,methodLabels,toCents,type DateRange,type LedgerEntry} from "@/lib/reports/ledger";
import {movementLabels} from "@/lib/reports/labels";
import {saleTypeLabels,refundTypeLabels,type SaleType} from "@/lib/reports/sale-types";

/** Loads everything a business day's closeout is built from, for one or many days at once. */
type DB=Prisma.TransactionClient;
export type DaySpan={day:string}&DateRange;
/** One fact behind a closeout, in the exact form that is saved and compared later. */
export type SourceLine={key:string;what:string;label:string;amountCents:number;method:string;at:string;detail:string};
export type Reentry={id:string;source:"counter"|"party";label:string;amountCents:number;at:string;originalDay:string};
/** `earlierCents` is the part already counted in the original day's drawer. The rest belongs to the day it was entered. */
export type ReentryAnswer=Reentry&{earlierCents:number};
type SavedAnswer=Reentry&{earlier?:boolean;earlierCents?:number};
/** Closeouts saved before split answers existed only said yes or no. */
export const answerCents=(answer:SavedAnswer)=>answer.earlierCents??(answer.earlier?answer.amountCents:0);
export type Movement={id:string;businessDay:string;kind:string;amountCents:number;reason:string;staffName:string;createdAt:Date;voidedAt:Date|null;voidedBy:string|null;voidReason:string|null};
export type Carry={day:string;cents:number}|null;
export type Drawer={cashReceivedCents:number;correctionCents:number;cashRefundCents:number;cashInCents:number;cashOutCents:number;movedInCents:number};
export type DaySource={span:DaySpan;entries:LedgerEntry[];lines:SourceLine[];movements:Movement[];carry:Carry;drawer:Drawer;reentries:Reentry[]};

const inside=(at:Date,range:DateRange)=>at>=range.gte&&at<range.lt;
export function entryLine(entry:LedgerEntry):SourceLine{
  const types=(Object.entries(entry.types) as [SaleType,number][]).sort(([a],[b])=>a<b?-1:1).map(([type,cents])=>`${saleTypeLabels[type]} ${(cents/100).toFixed(2)}`);
  return {key:entry.key,what:kindLabels[entry.kind],label:entry.label,amountCents:entry.amountCents,method:methodLabels[entry.method],at:entry.at.toISOString(),detail:[entry.status,...types,...(entry.refundType?[refundTypeLabels[entry.refundType]]:[])].join(" · ")};
}
export const fingerprint=(lines:SourceLine[])=>signingHash([...lines].sort((a,b)=>a.key<b.key?-1:1).map(l=>[l.key,l.amountCents,l.method,l.at,l.detail]));

export type SourceChange={type:"ADDED"|"REMOVED"|"CHANGED";key:string;what:string;label:string;before:SourceLine|null;after:SourceLine|null};
/** Compares entry by entry, so changes that cancel out in the totals are still found. */
export function compareLines(saved:SourceLine[],current:SourceLine[]):SourceChange[]{
  const before=new Map(saved.map(l=>[l.key,l])),after=new Map(current.map(l=>[l.key,l]));
  return [...new Set([...before.keys(),...after.keys()])].sort().flatMap((key):SourceChange[]=>{
    const a=before.get(key)??null,b=after.get(key)??null,line=(b??a)!;
    if(a&&b&&a.amountCents===b.amountCents&&a.method===b.method&&a.at===b.at&&a.detail===b.detail)return [];
    return [{type:!a?"ADDED":!b?"REMOVED":"CHANGED",key,what:line.what,label:line.label,before:a,after:b}];
  });
}

type CashEntry={id:string;source:"counter"|"party";target:string;label:string;amountCents:number;cash:boolean;at:Date;reversalOfId:string|null;originalAt:Date|null};
/**
 * Full payment history of every corrected bill or party that touches these days. The payment, its
 * correction and its replacement can each fall on a different day, so all three are looked for.
 */
async function correctedTargets(db:DB,tenantId:string,range:DateRange):Promise<CashEntry[]>{
  const live={OR:[{providerMode:null},{providerMode:"live"}]};
  const touches={AND:[
    {payments:{some:{reversalOfId:{not:null}}}},
    {OR:[{payments:{some:{collectedAt:range}}},{payments:{some:{reversalOf:{collectedAt:range}}}}]},
  ]};
  const [counter,party]=await Promise.all([
    db.counterPayment.findMany({where:{tenantId,...live,sale:{tenantId,...touches}},select:{id:true,saleId:true,amountCents:true,method:true,providerMode:true,collectedAt:true,reversalOfId:true,reversalOf:{select:{collectedAt:true}},sale:{select:{family:{select:{name:true}}}}}}),
    db.eventPayment.findMany({where:{tenantId,status:"PAID",...live,party:{tenantId,...touches}},select:{id:true,partyId:true,amount:true,method:true,providerMode:true,collectedAt:true,reversalOfId:true,reversalOf:{select:{collectedAt:true}},party:{select:{title:true}}}}),
  ]);
  return [
    ...counter.map((p):CashEntry=>({id:p.id,source:"counter",target:`sale:${p.saleId}`,label:p.sale.family.name,amountCents:p.amountCents,cash:methodKey(p.method,p.providerMode)==="cash",at:p.collectedAt,reversalOfId:p.reversalOfId,originalAt:p.reversalOf?.collectedAt??null})),
    ...party.map((p):CashEntry=>({id:p.id,source:"party",target:`party:${p.partyId}`,label:p.party.title,amountCents:toCents(p.amount),cash:methodKey(p.method,p.providerMode)==="cash",at:p.collectedAt,reversalOfId:p.reversalOfId,originalAt:p.reversalOf?.collectedAt??null})),
  ].sort((a,b)=>a.at.getTime()-b.at.getTime()||(a.id<b.id?-1:1));
}
/**
 * Cash entered to replace a corrected entry from an earlier day may already have been counted then.
 * A replacement can be split over several payments and days, so each one uses up part of the corrected
 * amount until none is left. If a replacement is itself corrected, its own replacement still points to
 * the first day. Entries must be in time order.
 */
export function findReentries(entries:CashEntry[],span:DaySpan,timezone:string):Reentry[]{
  const waiting=new Map<string,{origin:Date;cents:number}[]>(),origins=new Map<string,Date>(),reversed=new Set(entries.flatMap(e=>e.reversalOfId?[e.reversalOfId]:[])),found:Reentry[]=[];
  for(const entry of entries){
    const queue=waiting.get(entry.target)??[];
    if(entry.reversalOfId){
      const origin=origins.get(entry.reversalOfId)??entry.originalAt;
      if(origin)waiting.set(entry.target,[...queue,{origin,cents:Math.abs(entry.amountCents)}]);
      continue;
    }
    if(entry.amountCents<=0||!queue.length)continue;
    const {origin}=queue[0];let left=entry.amountCents;
    while(left>0&&queue.length){const used=Math.min(left,queue[0].cents);queue[0].cents-=used;left-=used;if(!queue[0].cents)queue.shift();}
    origins.set(entry.id,origin);
    // A replacement that was corrected again cancels itself out on its own day, so it needs no answer.
    if(entry.cash&&!reversed.has(entry.id)&&inside(entry.at,span)&&origin<span.gte)found.push({id:entry.id,source:entry.source,label:entry.label,amountCents:entry.amountCents,at:entry.at.toISOString(),originalDay:localDay(origin,timezone)});
  }
  return found;
}

/** Later closeouts can say that re-entered cash was really counted in one of these drawers. */
async function movedIntoDays(db:DB,tenantId:string,timezone:string,days:string[],targets:CashEntry[]){
  const reversed=new Set(targets.flatMap(e=>e.reversalOfId?[e.reversalOfId]:[]));
  // Only days holding a payment on a corrected bill can have answers. Neighbours cover a changed timezone.
  const closeDays=[...new Set(targets.filter(e=>e.cash&&!e.reversalOfId&&!reversed.has(e.id)).flatMap(e=>{const day=localDay(e.at,timezone);return [addDays(day,-1),day,addDays(day,1)];}))];
  if(!closeDays.length)return [];
  const rows=await db.$queryRaw<{day:string;item:SavedAnswer}[]>(Prisma.sql`SELECT item->>'originalDay' AS day,item FROM "DailyCloseout" c CROSS JOIN LATERAL jsonb_array_elements(c.snapshot->'reentries') item
    WHERE c."tenantId"=${tenantId} AND c."businessDay" IN (${Prisma.join(closeDays)}) AND item->>'originalDay' IN (${Prisma.join(days)})
    AND NOT EXISTS (SELECT 1 FROM "DailyCloseout" n WHERE n."tenantId"=c."tenantId" AND n."businessDay"=c."businessDay" AND n.revision>c.revision)`);
  return rows.flatMap(({day,item})=>{const amountCents=answerCents(item);return amountCents>0&&!reversed.has(item.id)?[{day,item:{...item,amountCents}}]:[];});
}

export async function daySources(db:DB,tenantId:string,timezone:string,spans:DaySpan[]):Promise<DaySource[]>{
  if(!spans.length)return [];
  const range={gte:new Date(Math.min(...spans.map(s=>s.gte.getTime()))),lt:new Date(Math.max(...spans.map(s=>s.lt.getTime())))},days=spans.map(s=>s.day);
  const [entries,targets,movements,closeouts]=await Promise.all([
    ledgerEntries(db,tenantId,"live",range),
    correctedTargets(db,tenantId,range),
    db.cashMovement.findMany({where:{tenantId,businessDay:{in:days}},orderBy:{createdAt:"asc"},select:{id:true,businessDay:true,kind:true,amountCents:true,reason:true,staffName:true,createdAt:true,voidedAt:true,voidedBy:true,voidReason:true}}),
    db.$queryRaw<{businessDay:string;countedCents:number;removedCents:number}[]>(Prisma.sql`SELECT DISTINCT ON ("businessDay") "businessDay","countedCents","removedCents" FROM "DailyCloseout" WHERE "tenantId"=${tenantId} AND "businessDay"<${days.reduce((a,b)=>a>b?a:b)} ORDER BY "businessDay" DESC,revision DESC`),
  ]);
  const moved=await movedIntoDays(db,tenantId,timezone,days,targets);
  return spans.map(span=>{
    const own=entries.filter(e=>inside(e.at,span)),dayMovements=movements.filter(m=>m.businessDay===span.day),active=dayMovements.filter(m=>!m.voidedAt);
    const previous=closeouts.find(c=>c.businessDay<span.day),carry=previous?{day:previous.businessDay,cents:previous.countedCents-previous.removedCents}:null;
    // Corrections belong to the drawer that recorded the mistake, whichever day they were made.
    const corrections=targets.filter(e=>e.reversalOfId&&e.cash&&e.originalAt&&inside(e.originalAt,span)),later=corrections.filter(e=>!inside(e.at,span));
    const movedIn=moved.filter(m=>m.day===span.day).map(m=>m.item);
    const sum=(items:{amountCents:number}[])=>items.reduce((total,item)=>total+item.amountCents,0);
    const lines:SourceLine[]=[
      ...own.map(entryLine),
      ...active.map((m):SourceLine=>({key:`movement:${m.id}`,what:movementLabels[m.kind]??m.kind,label:m.reason,amountCents:m.amountCents,method:methodLabels.cash,at:m.createdAt.toISOString(),detail:m.kind})),
      ...later.map((e):SourceLine=>({key:`later-correction:${e.id}`,what:"Cash corrected on a later day",label:e.label,amountCents:e.amountCents,method:methodLabels.cash,at:e.at.toISOString(),detail:e.source})),
      ...movedIn.map((e):SourceLine=>({key:`moved-in:${e.id}`,what:"Cash re-entered on a later day",label:e.label,amountCents:e.amountCents,method:methodLabels.cash,at:e.at,detail:e.source})),
      ...(carry?[{key:"opening",what:"Opening cash",label:`Left in the drawer on ${carry.day}`,amountCents:carry.cents,method:methodLabels.cash,at:span.gte.toISOString(),detail:carry.day}]:[]),
    ];
    return {span,entries:own,lines,movements:dayMovements,carry,reentries:findReentries(targets,span,timezone),drawer:{
      cashReceivedCents:sum(own.filter(e=>e.kind==="PAYMENT"&&e.method==="cash")),
      correctionCents:sum(corrections),
      cashRefundCents:sum(own.filter(e=>e.kind==="CASH_REFUND")),
      cashInCents:sum(active.filter(m=>m.kind==="CASH_IN")),
      cashOutCents:sum(active.filter(m=>m.kind!=="CASH_IN")),
      movedInCents:sum(movedIn),
    }};
  });
}
/** Expected cash. `earlierCents` is re-entered cash that was already counted in an earlier drawer. */
export function expectedCash(openingCents:number,drawer:Drawer,earlierCents:number){
  return openingCents+drawer.cashReceivedCents+drawer.correctionCents-drawer.cashRefundCents+drawer.cashInCents-drawer.cashOutCents+drawer.movedInCents-earlierCents;
}
