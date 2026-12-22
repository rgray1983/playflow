import {Prisma} from "@/generated/prisma/client";
import {hasPermission} from "@/lib/auth/permissions";
import {addDays,localDay} from "@/lib/calendar/dates";
import {dayRange} from "@/lib/calendar/day-range";
import {signingHash} from "@/lib/waivers/signing";
import {summarize} from "@/lib/reports/ledger";
import {ReportError} from "@/lib/reports/limits";
import {outstandingBalances} from "@/lib/reports/outstanding";
import {answerCents,compareLines,daySources,expectedCash,fingerprint,type DaySource,type DaySpan,type Carry,type ReentryAnswer,type SourceLine} from "./sources";

type DB=Prisma.TransactionClient;
type Actor={tenantId:string;employeeId:string;name:string;accessRole:string};
const HISTORY=14,MAX_CENTS=100000000;
export type CloseoutSnapshot={version:1;summary:ReturnType<typeof summarize>;outstanding:Omit<Awaited<ReturnType<typeof outstandingBalances>>,"rows">;opening:{carriedCents:number|null;fromDay:string|null};drawer:DaySource["drawer"]&{earlierCents:number};reentries:ReentryAnswer[];lines:SourceLine[];unresolvedAtClose:number};

function manager(actor:Actor){
  if(!hasPermission(actor.accessRole,"closeout.manage"))throw new ReportError("An owner or manager must handle daily closeout.",403);
}
function cents(value:unknown,name:string){
  if(!Number.isSafeInteger(value)||Number(value)<0||Number(value)>MAX_CENTS)throw new ReportError(`Enter a valid ${name}.`);
  return Number(value);
}
function text(value:unknown,name:string,required:boolean){
  if(value!==undefined&&value!==null&&typeof value!=="string"||typeof value==="string"&&value.length>1000)throw new ReportError(`Keep the ${name} under 1,000 characters.`);
  const clean=typeof value==="string"?value.trim():"";
  if(required&&!clean)throw new ReportError(`Enter a ${name}.`);
  return clean||null;
}
function requestKey(value:unknown){
  if(typeof value!=="string"||!/^[-a-zA-Z0-9]{16,100}$/.test(value))throw new ReportError("Refresh the closeout and try again.");
  return value;
}
function onlyFields(body:Record<string,unknown>,allowed:string[]){
  if(Object.keys(body).some(key=>!allowed.includes(key)))throw new ReportError("This request contains an unsupported field.");
}
const lock=(tx:DB,tenantId:string)=>tx.$queryRaw(Prisma.sql`SELECT id FROM "Tenant" WHERE id=${tenantId} FOR UPDATE`);
async function business(tx:DB,tenantId:string){
  const tenant=await tx.tenant.findUnique({where:{id:tenantId},select:{timezone:true}});
  if(!tenant)throw new ReportError("Business not found.",404);
  return tenant;
}
const latest=(tx:DB,tenantId:string,businessDay:string)=>tx.dailyCloseout.findFirst({where:{tenantId,businessDay},orderBy:{revision:"desc"},include:{events:{orderBy:{createdAt:"desc"}}}});
type Closeout=NonNullable<Awaited<ReturnType<typeof latest>>>;
const isReopened=(closeout:Pick<Closeout,"events">)=>closeout.events.some(e=>e.action==="REOPENED");
/**
 * Closing a reopened day starts from what was last saved. Counted cash, cash removed for deposit and a
 * deliberately changed opening amount stay as they were until a manager changes them.
 */
function startingPoint(previous:Closeout|null,carry:Carry){
  if(!previous)return {openingCents:carry?.cents??null,countedCents:null,removedCents:0,reentries:{} as Record<string,number>,note:null,revision:null};
  const snapshot=previous.snapshot as unknown as CloseoutSnapshot,chosen=snapshot.opening.carriedCents===null||snapshot.opening.carriedCents!==previous.openingCents;
  return {openingCents:chosen?previous.openingCents:carry?.cents??previous.openingCents,countedCents:previous.countedCents,removedCents:previous.removedCents,reentries:Object.fromEntries(snapshot.reentries.map(r=>[r.id,answerCents(r)])),note:previous.note,revision:previous.revision};
}
/** A closed day keeps the exact start and end it was closed with, even if the timezone changes later. */
const savedSpan=(c:{businessDay:string;rangeStart:Date;rangeEnd:Date}):DaySpan=>({day:c.businessDay,gte:c.rangeStart,lt:c.rangeEnd});

const unresolvedCount=async(tx:DB,tenantId:string)=>{
  const [checkouts,refunds]=await Promise.all([
    tx.providerCheckout.count({where:{tenantId,mode:"live",status:{in:["PENDING","REVIEW"]}}}),
    tx.paymentRefund.count({where:{tenantId,mode:"live",status:{in:["PENDING","REVIEW"]}}}),
  ]);
  return checkouts+refunds;
};
const reviewHash=(source:DaySource,unresolved:number)=>signingHash([fingerprint(source.lines),source.reentries.map(r=>[r.id,r.originalDay]),unresolved]);

function publicCloseout(c:Closeout,changes:ReturnType<typeof compareLines>=[]){
  const snapshot=c.snapshot as unknown as CloseoutSnapshot;
  return {id:c.id,businessDay:c.businessDay,revision:c.revision,timezone:c.timezone,openingCents:c.openingCents,expectedCents:c.expectedCents,countedCents:c.countedCents,removedCents:c.removedCents,differenceCents:c.countedCents-c.expectedCents,note:c.note,staffName:c.staffName,createdAt:c.createdAt,reopened:isReopened(c),events:c.events.map(e=>({id:e.id,action:e.action,reason:e.reason,staffName:e.staffName,createdAt:e.createdAt})),summary:snapshot.summary,drawer:snapshot.drawer,outstanding:snapshot.outstanding,unresolvedAtClose:snapshot.unresolvedAtClose,changes};
}

export async function closeoutView(tx:DB,actor:Actor,requested?:string|null){
  manager(actor);
  const {tenantId}=actor,{timezone}=await business(tx,tenantId),today=localDay(new Date(),timezone),day=requested||today;
  if(day>today)throw new ReportError("Choose today or an earlier day.");
  dayRange(day,timezone);
  const [current,recent,unresolved,outstanding]=await Promise.all([
    latest(tx,tenantId,day),
    recentCloseouts(tx,tenantId),
    unresolvedCount(tx,tenantId),
    outstandingBalances(tx,tenantId),
  ]);
  const span=current?savedSpan(current):{day,...dayRange(day,timezone)};
  const compared=recent.some(c=>c.businessDay===day)||!current?recent:[...recent,current];
  const [[source],history]=await Promise.all([daySources(tx,tenantId,timezone,[span]),compareMany(tx,tenantId,timezone,compared)]);
  const closed=compared.find(c=>c.businessDay===day),status=!current?"OPEN":isReopened(current)?"REOPENED":"CLOSED";
  const previous=recent.find(c=>c.businessDay<day)??await tx.dailyCloseout.findFirst({where:{tenantId,businessDay:{lt:day}},orderBy:[{businessDay:"desc"},{revision:"desc"}]});
  const gapDays=previous?await unclosedCashDays(tx,tenantId,timezone,{gte:previous.rangeEnd,lt:span.gte}):[];
  return {
    day,today,timezone,status,
    closeout:closed?history.find(h=>h.id===closed.id)!:null,
    preview:{
      reviewHash:reviewHash(source,unresolved),opening:source.carry,starting:startingPoint(status==="REOPENED"?current:null,source.carry),drawer:source.drawer,reentries:source.reentries,movements:source.movements,summary:summarize(source.entries),
      warnings:{unresolved,unclosedDays:gapDays,unbilledVisits:outstanding.unbilledVisits.count,timezoneShift:!!previous&&!current&&previous.timezone!==timezone&&previous.rangeEnd.getTime()!==span.gte.getTime()&&addDays(previous.businessDay,1)===day},
    },
    history:history.filter(h=>recent.some(c=>c.id===h.id)).map(({summary,drawer,outstanding:owed,...h})=>{void drawer;void owed;return {...h,collectedCents:summary.collectedCents,netCents:summary.netCents,changes:h.changes.length};}),
  };
}
async function recentCloseouts(tx:DB,tenantId:string){
  // Snapshots are large, so pick the latest revision of each day before loading them.
  const ids=await tx.$queryRaw<{id:string}[]>(Prisma.sql`SELECT id FROM (SELECT DISTINCT ON ("businessDay") id,"businessDay" FROM "DailyCloseout" WHERE "tenantId"=${tenantId} ORDER BY "businessDay" DESC,revision DESC) latest ORDER BY "businessDay" DESC LIMIT ${HISTORY}`);
  return tx.dailyCloseout.findMany({where:{tenantId,id:{in:ids.map(r=>r.id)}},orderBy:{businessDay:"desc"},include:{events:{orderBy:{createdAt:"desc"}}}});
}
/** Loads neighbouring days together and distant days apart, so old closeouts never scan the months between. */
async function compareMany(tx:DB,tenantId:string,timezone:string,closeouts:Closeout[]){
  const groups:Closeout[][]=[];
  for(const closeout of [...closeouts].sort((a,b)=>a.businessDay<b.businessDay?-1:1)){
    const group=groups.at(-1);
    if(group&&closeout.rangeEnd.getTime()-group[0].rangeStart.getTime()<=8*86400000)group.push(closeout);else groups.push([closeout]);
  }
  const compared=await Promise.all(groups.map(async group=>{
    const sources=await daySources(tx,tenantId,timezone,group.map(savedSpan));
    return group.map((c,i)=>publicCloseout(c,compareLines((c.snapshot as unknown as CloseoutSnapshot).lines,sources[i].lines)));
  }));
  return compared.flat().sort((a,b)=>a.businessDay<b.businessDay?1:-1);
}
async function unclosedCashDays(tx:DB,tenantId:string,timezone:string,range:{gte:Date;lt:Date}){
  if(range.gte>=range.lt)return [];
  const rows=await tx.$queryRaw<{day:string}[]>(Prisma.sql`SELECT DISTINCT to_char(at AT TIME ZONE 'UTC' AT TIME ZONE ${timezone},'YYYY-MM-DD') AS day FROM (
    SELECT "collectedAt" AS at FROM "CounterPayment" WHERE "tenantId"=${tenantId} AND method='cash' AND "providerMode" IS NULL AND "collectedAt">=${range.gte} AND "collectedAt"<${range.lt}
    UNION ALL SELECT "collectedAt" FROM "EventPayment" WHERE "tenantId"=${tenantId} AND method='CASH' AND status='PAID' AND "providerMode" IS NULL AND "collectedAt">=${range.gte} AND "collectedAt"<${range.lt}
    UNION ALL SELECT "refundedAt" FROM "CashRefund" WHERE "tenantId"=${tenantId} AND "voidedAt" IS NULL AND "refundedAt">=${range.gte} AND "refundedAt"<${range.lt}) cash ORDER BY day LIMIT 31`);
  return rows.map(r=>r.day);
}

/** One saved revision in full, for viewing or printing. */
export async function closeoutDetail(tx:DB,actor:Actor,id:string){
  manager(actor);
  const c=await tx.dailyCloseout.findFirst({where:{id,tenantId:actor.tenantId},include:{events:{orderBy:{createdAt:"desc"}}}});
  if(!c)throw new ReportError("Closeout not found.",404);
  const revisions=await tx.dailyCloseout.findMany({where:{tenantId:actor.tenantId,businessDay:c.businessDay},orderBy:{revision:"desc"},select:{id:true,revision:true,createdAt:true,staffName:true}});
  return {...publicCloseout(c),revisions,lines:(c.snapshot as unknown as CloseoutSnapshot).lines,reentries:(c.snapshot as unknown as CloseoutSnapshot).reentries};
}

export async function closeDay(tx:DB,actor:Actor,body:Record<string,unknown>){
  manager(actor);
  onlyFields(body,["day","countedCents","removedCents","openingCents","note","reentries","reviewHash","acknowledgeUnresolved","requestId"]);
  const {tenantId}=actor,requestId=requestKey(body.requestId),requestHash=signingHash({body,staffId:actor.employeeId});
  if(typeof body.day!=="string")throw new ReportError("Choose a day to close.");
  const day=body.day,countedCents=cents(body.countedCents,"counted cash amount"),typedNote=text(body.note,"note",false);
  // Payments, refunds and corrections use the same lock, so nothing can land halfway through a close.
  await lock(tx,tenantId);
  const prior=await tx.dailyCloseout.findUnique({where:{tenantId_requestId:{tenantId,requestId}}});
  if(prior){
    if(prior.requestHash!==requestHash)throw new ReportError("This closeout was already saved with different details.",409);
    return {id:prior.id,saved:true,replayed:true};
  }
  const {timezone}=await business(tx,tenantId);
  if(day>localDay(new Date(),timezone))throw new ReportError("Choose today or an earlier day.");
  const current=await latest(tx,tenantId,day);
  if(current&&!isReopened(current))throw new ReportError("This day is already closed. Reopen it before closing again.",409);
  const span=current?savedSpan(current):{day,...dayRange(day,timezone)},[source]=await daySources(tx,tenantId,timezone,[span]),unresolved=await unresolvedCount(tx,tenantId);
  if(body.reviewHash!==reviewHash(source,unresolved))throw new ReportError("Payments changed while you were counting. Review the updated expected cash.",409);
  if(unresolved&&body.acknowledgeUnresolved!==true)throw new ReportError("Acknowledge the unresolved Square payments or refunds before closing.",409);
  const carried=source.carry?.cents??null,starting=startingPoint(current,source.carry);
  // An amount left out of the request keeps its saved value instead of becoming zero.
  const removedCents=body.removedCents===undefined?starting.removedCents:cents(body.removedCents,"amount removed for deposit");
  if(removedCents>countedCents)throw new ReportError("Cash removed cannot be more than the cash counted.");
  if(starting.openingCents===null&&body.openingCents===undefined)throw new ReportError("Enter the cash that was in the drawer at the start of the day.");
  const openingCents=body.openingCents===undefined?starting.openingCents!:cents(body.openingCents,"opening cash amount");
  const answers=(body.reentries??{}) as Record<string,unknown>;
  if(typeof answers!=="object"||Array.isArray(answers)||Object.keys(answers).length!==source.reentries.length||source.reentries.some(r=>!Number.isSafeInteger(answers[r.id])||Number(answers[r.id])<0||Number(answers[r.id])>r.amountCents))throw new ReportError("Say which drawer each re-entered cash payment was counted in.",409);
  const reentries=source.reentries.map((r):ReentryAnswer=>({...r,earlierCents:Number(answers[r.id])})),earlierCents=reentries.reduce((sum,r)=>sum+r.earlierCents,0);
  const expectedCents=expectedCash(openingCents,source.drawer,earlierCents);
  if(!typedNote&&countedCents!==expectedCents)throw new ReportError("Add a note about the difference before closing.");
  if(!typedNote&&starting.openingCents!==null&&openingCents!==starting.openingCents)throw new ReportError("Add a note explaining the changed opening cash.");
  if(!typedNote&&current&&(countedCents!==starting.countedCents||removedCents!==starting.removedCents))throw new ReportError("Add a note explaining what changed since this day was last closed.");
  const {rows,...outstanding}=await outstandingBalances(tx,tenantId);void rows;
  const snapshot:CloseoutSnapshot={version:1,summary:summarize(source.entries),outstanding,opening:{carriedCents:carried,fromDay:source.carry?.day??null},drawer:{...source.drawer,earlierCents},reentries,lines:source.lines,unresolvedAtClose:unresolved};
  const saved=await tx.dailyCloseout.create({data:{tenantId,businessDay:day,revision:(current?.revision??0)+1,timezone:current?.timezone??timezone,rangeStart:span.gte,rangeEnd:span.lt,openingCents,expectedCents,countedCents,removedCents,note:typedNote,snapshot:snapshot as unknown as Prisma.InputJsonValue,fingerprint:fingerprint(source.lines),staffId:actor.employeeId,staffName:actor.name,requestId,requestHash}});
  await tx.dailyCloseoutEvent.create({data:{tenantId,closeoutId:saved.id,businessDay:day,action:current?"RECLOSED":"CLOSED",reason:typedNote,staffId:actor.employeeId,staffName:actor.name,requestId:`event-${requestId}`,requestHash}});
  return {id:saved.id,saved:true,replayed:false,differenceCents:countedCents-expectedCents};
}

export async function reopenDay(tx:DB,actor:Actor,body:Record<string,unknown>){
  manager(actor);onlyFields(body,["id","reason","requestId"]);
  const {tenantId}=actor,requestId=requestKey(body.requestId),reason=text(body.reason,"reason for reopening",true),requestHash=signingHash({body,staffId:actor.employeeId});
  if(typeof body.id!=="string"||body.id.length>100)throw new ReportError("Choose a closed day.");
  await lock(tx,tenantId);
  const prior=await tx.dailyCloseoutEvent.findUnique({where:{tenantId_requestId:{tenantId,requestId}}});
  if(prior){if(prior.requestHash!==requestHash)throw new ReportError("This request was already saved with different details.",409);return {saved:true,replayed:true};}
  const target=await tx.dailyCloseout.findFirst({where:{id:body.id,tenantId}});
  if(!target)throw new ReportError("Closeout not found.",404);
  const current=await latest(tx,tenantId,target.businessDay);
  if(current?.id!==target.id||isReopened(current))throw new ReportError("This day was already reopened or closed again. Refresh to see the latest version.",409);
  await tx.dailyCloseoutEvent.create({data:{tenantId,closeoutId:target.id,businessDay:target.businessDay,action:"REOPENED",reason,staffId:actor.employeeId,staffName:actor.name,requestId,requestHash}});
  return {saved:true,replayed:false};
}

async function assertOpenDay(tx:DB,tenantId:string,day:string){
  const current=await latest(tx,tenantId,day);
  if(current&&!isReopened(current))throw new ReportError("This day is closed. Reopen it before changing its cash.",409);
}
export async function addMovement(tx:DB,actor:Actor,body:Record<string,unknown>){
  manager(actor);onlyFields(body,["day","kind","amountCents","reason","requestId"]);
  const {tenantId}=actor,requestId=requestKey(body.requestId),amountCents=cents(body.amountCents,"amount"),reason=text(body.reason,"reason",true)!,requestHash=signingHash({body,staffId:actor.employeeId});
  if(!amountCents)throw new ReportError("Enter an amount above zero.");
  if(typeof body.kind!=="string"||!["CASH_IN","CASH_OUT","BANK_DROP"].includes(body.kind))throw new ReportError("Choose what happened to the cash.");
  if(typeof body.day!=="string")throw new ReportError("Choose a day.");
  await lock(tx,tenantId);
  const prior=await tx.cashMovement.findUnique({where:{tenantId_requestId:{tenantId,requestId}}});
  if(prior){if(prior.requestHash!==requestHash)throw new ReportError("This entry was already saved with different details.",409);return {id:prior.id,saved:true,replayed:true};}
  const {timezone}=await business(tx,tenantId);
  dayRange(body.day,timezone);
  if(body.day>localDay(new Date(),timezone))throw new ReportError("Choose today or an earlier day.");
  await assertOpenDay(tx,tenantId,body.day);
  const saved=await tx.cashMovement.create({data:{tenantId,businessDay:body.day,kind:body.kind,amountCents,reason,staffId:actor.employeeId,staffName:actor.name,requestId,requestHash}});
  return {id:saved.id,saved:true,replayed:false};
}
export async function voidMovement(tx:DB,actor:Actor,body:Record<string,unknown>){
  manager(actor);onlyFields(body,["id","reason"]);
  const reason=text(body.reason,"reason",true);
  if(typeof body.id!=="string"||body.id.length>100)throw new ReportError("Choose a cash entry.");
  await lock(tx,actor.tenantId);
  const movement=await tx.cashMovement.findFirst({where:{id:body.id,tenantId:actor.tenantId}});
  if(!movement)throw new ReportError("Cash entry not found.",404);
  if(movement.voidedAt)return {saved:true,replayed:true};
  await assertOpenDay(tx,actor.tenantId,movement.businessDay);
  await tx.cashMovement.update({where:{id:movement.id,tenantId:actor.tenantId},data:{voidedAt:new Date(),voidedBy:actor.name,voidReason:reason}});
  return {saved:true,replayed:false};
}
