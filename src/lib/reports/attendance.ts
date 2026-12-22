import {Prisma} from "@/generated/prisma/client";
import {dayRange} from "@/lib/calendar/day-range";
import {MAX_REPORT_ROWS,checkRange,checkRows} from "./limits";
type DB=Prisma.TransactionClient;
type Row={day:string;hour:number;source:"OPEN_PLAY"|"PARTY";mode:string;type:string;count:number};
export type AttendanceDay={day:string;admissions:number;memberships:number;other:number;openPlay:number;party:number;total:number};

/** Attendance follows check-in time. Party no-shows keep an old check-in time, so status decides. */
export async function attendanceReport(db:DB,tenantId:string,timezone:string,from:string,through:string){
  checkRange(from,through);
  const {gte,lt}=dayRange(from,timezone,through);
  const rows=await db.$queryRaw<Row[]>(Prisma.sql`
    SELECT to_char(local,'YYYY-MM-DD') AS day,EXTRACT(HOUR FROM local)::integer AS hour,source,mode,type,COUNT(*)::integer AS count FROM (
      SELECT v."checkedInAt" AT TIME ZONE 'UTC' AT TIME ZONE ${timezone} AS local,'OPEN_PLAY' AS source,CASE WHEN v."membershipId" IS NOT NULL THEN 'MEMBERSHIP' WHEN v."admissionSnapshot"->>'mode'='ADMISSION' THEN 'ADMISSION' ELSE 'OTHER' END AS mode,v."visitType" AS type
      FROM "Visit" v WHERE v."tenantId"=${tenantId} AND v.status<>'CANCELLED' AND v."checkedInAt">=${gte} AND v."checkedInAt"<${lt}
      UNION ALL SELECT g."checkedInAt" AT TIME ZONE 'UTC' AT TIME ZONE ${timezone},'PARTY','PARTY','Party guest'
      FROM "PartyGuest" g WHERE g."tenantId"=${tenantId} AND g.status IN ('CHECKED_IN','CHECKED_OUT') AND g."checkedInAt">=${gte} AND g."checkedInAt"<${lt}
    ) a GROUP BY 1,2,3,4,5 ORDER BY 1`);
  const days=new Map<string,AttendanceDay>(),hours=Array.from({length:24},(_,hour)=>({hour,count:0})),types=new Map<string,number>();
  for(const row of rows){
    const day=days.get(row.day)??{day:row.day,admissions:0,memberships:0,other:0,openPlay:0,party:0,total:0};days.set(row.day,day);
    if(row.source==="PARTY")day.party+=row.count;
    else{day.openPlay+=row.count;if(row.mode==="ADMISSION")day.admissions+=row.count;else if(row.mode==="MEMBERSHIP")day.memberships+=row.count;else day.other+=row.count;types.set(row.type,(types.get(row.type)??0)+row.count);}
    day.total+=row.count;hours[row.hour].count+=row.count;
  }
  const list=[...days.values()],sum=(key:Exclude<keyof AttendanceDay,"day">)=>list.reduce((total,day)=>total+day[key],0);
  return {from,through,timezone,days:list,hours,types:[...types].map(([type,count])=>({type,count})).sort((a,b)=>b.count-a.count||(a.type<b.type?-1:1)),totals:{admissions:sum("admissions"),memberships:sum("memberships"),other:sum("other"),openPlay:sum("openPlay"),party:sum("party"),total:sum("total")}};
}

/** First name and last initial only. */
export function shortName(first:string|null|undefined,last:string|null|undefined){
  const initial=last?.trim().charAt(0);
  return [first?.trim(),initial?`${initial.toUpperCase()}.`:""].filter(Boolean).join(" ")||"Not recorded";
}
const shortGuest=(name:string|null)=>{const parts=(name??"").trim().split(/\s+/);return shortName(parts[0],parts.length>1?parts.at(-1):"");};
export async function attendanceDetail(db:DB,tenantId:string,timezone:string,from:string,through:string){
  checkRange(from,through);
  const checkedInAt=dayRange(from,timezone,through),take=MAX_REPORT_ROWS+1;
  const [visits,guests]=await Promise.all([
    db.visit.findMany({where:{tenantId,status:{not:"CANCELLED"},checkedInAt},take,select:{checkedInAt:true,checkedOutAt:true,visitType:true,membershipId:true,child:{select:{firstName:true,lastName:true}}}}),
    db.partyGuest.findMany({where:{tenantId,status:{in:["CHECKED_IN","CHECKED_OUT"]},checkedInAt},take,select:{checkedInAt:true,checkedOutAt:true,guestName:true,child:{select:{firstName:true,lastName:true}},party:{select:{eventNumber:true,id:true}}}}),
  ]);
  checkRows(visits.length+guests.length);
  return [
    ...visits.map(v=>({source:v.membershipId?"Open play, membership":"Open play",type:v.visitType,in:v.checkedInAt,out:v.checkedOutAt,child:shortName(v.child.firstName,v.child.lastName),party:""})),
    ...guests.map(g=>({source:"Party",type:"Party guest",in:g.checkedInAt!,out:g.checkedOutAt,child:g.child?shortName(g.child.firstName,g.child.lastName):shortGuest(g.guestName),party:g.party.eventNumber??g.party.id})),
  ].sort((a,b)=>a.in.getTime()-b.in.getTime());
}
