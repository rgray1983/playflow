import {Prisma} from "@/generated/prisma/client";
import {dayRange} from "@/lib/calendar/day-range";
import {balanceFromUse} from "@/lib/memberships/balance";
import {MAX_REPORT_ROWS,checkRange,checkRows} from "./limits";
import {membershipStatusLabels,type MembershipState} from "./labels";
import {shortName} from "./attendance";
type DB=Prisma.TransactionClient;
/** The saved status stays ACTIVE after a term runs out, so work out what is true today. */
export function membershipState(m:{status:string;endsAt:Date|null},remaining:number|null,now:Date):MembershipState{
  if(m.status==="PENDING"||m.status==="PAUSED"||m.status==="CANCELLED")return m.status;
  if(m.status==="EXPIRED"||m.endsAt&&m.endsAt<=now)return "EXPIRED";
  return remaining===0?"USED_UP":"ACTIVE";
}
export async function membershipReport(db:DB,tenantId:string,timezone:string,from:string,through:string,now=new Date()){
  checkRange(from,through);
  const range=dayRange(from,timezone,through),within=(at:Date|null)=>!!at&&at>=range.gte&&at<range.lt;
  const [members,used,visitsInRange]=await Promise.all([
    db.membership.findMany({where:{tenantId},orderBy:[{endsAt:{sort:"asc",nulls:"last"}},{id:"asc"}],take:MAX_REPORT_ROWS+1,select:{id:true,tenantId:true,familyId:true,name:true,status:true,startsAt:true,endsAt:true,cancelledAt:true,renewedFromId:true,termsSnapshot:true,visitCreditAdjustment:true,family:{select:{name:true}},child:{select:{firstName:true,lastName:true}},membershipPlan:{select:{tenantId:true,visitLimit:true}}}}),
    db.$queryRaw<{id:string;used:number}[]>(Prisma.sql`SELECT m.id,COUNT(*)::integer AS used FROM "Membership" m JOIN "Visit" v ON v."membershipId"=m.id AND v."tenantId"=m."tenantId" AND v."familyId"=m."familyId" WHERE m."tenantId"=${tenantId} AND v.status<>'CANCELLED' AND v."checkedInAt">=m."startsAt" GROUP BY m.id`),
    db.visit.count({where:{tenantId,membershipId:{not:null},status:{not:"CANCELLED"},checkedInAt:range}}),
  ]);
  checkRows(members.length);
  const uses=new Map(used.map(u=>[u.id,u.used])),soon=new Date(now.getTime()+30*86400000);
  const rows=members.map(m=>{
    const balance=balanceFromUse(m,uses.get(m.id)??0),state=membershipState(m,balance.valid?balance.remaining:null,now);
    // A pending purchase has no term yet, so its placeholder start date is not reported.
    return {id:m.id,familyId:m.familyId,family:m.family.name,plan:m.name,coverage:m.child?shortName(m.child.firstName,m.child.lastName):"Whole family",state,startsAt:state==="PENDING"?null:m.startsAt,endsAt:m.endsAt,cancelledAt:m.cancelledAt,renewal:!!m.renewedFromId,needsReview:!balance.valid,used:balance.used,limit:balance.totalLimit,remaining:balance.remaining,endingSoon:state==="ACTIVE"&&!!m.endsAt&&m.endsAt<=soon};
  });
  const count=(test:(row:typeof rows[number])=>boolean)=>rows.filter(test).length;
  const ended=(row:typeof rows[number])=>within(row.cancelledAt)||!row.cancelledAt&&row.state==="EXPIRED"&&within(row.endsAt);
  return {
    from,through,timezone,
    states:Object.fromEntries((Object.keys(membershipStatusLabels) as MembershipState[]).map(state=>[state,count(r=>r.state===state)])) as Record<MembershipState,number>,
    period:{started:count(r=>within(r.startsAt)&&!r.renewal),renewed:count(r=>within(r.startsAt)&&r.renewal),ended:count(ended),visitsUsed:visitsInRange},
    endingSoon:rows.filter(r=>r.endingSoon),rows,
  };
}
