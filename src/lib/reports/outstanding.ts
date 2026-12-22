import {Prisma} from "@/generated/prisma/client";
export type OpenBalance={kind:string;id:string;label:string;dueCents:number};
export const OPEN_BALANCE_ROWS=100;
/** Amounts still owed right now. These are never collections, and the totals cover every record. */
export async function outstandingBalances(db:Prisma.TransactionClient,tenantId:string,now=new Date()){
  const liveParty=Prisma.sql`p."tenantId"=${tenantId} AND p.status<>'CANCELLED' AND (p.status<>'PENDING' OR p."confirmationExpiresAt" IS NULL OR p."confirmationExpiresAt">${now})`;
  const open=Prisma.sql`
    SELECT 'counter' AS kind,s.id,f.name AS label,(s."totalCents"-COALESCE(SUM(cp."amountCents"),0))::bigint AS due
    FROM "CounterSale" s JOIN "Family" f ON f.id=s."familyId" LEFT JOIN "CounterPayment" cp ON cp."saleId"=s.id AND cp."tenantId"=${tenantId}
    WHERE s."tenantId"=${tenantId} AND s.status='OPEN' GROUP BY s.id,f.name HAVING s."totalCents">COALESCE(SUM(cp."amountCents"),0)
    UNION ALL SELECT 'party',p.id,p.title,ROUND(p."balanceDue"*100)::bigint FROM "Party" p WHERE ${liveParty} AND p."balanceDue">0`;
  const [rows,totals,deposits,unbilled]=await Promise.all([
    db.$queryRaw<{kind:string;id:string;label:string;due:bigint}[]>(Prisma.sql`SELECT * FROM (${open}) o ORDER BY due DESC,id ASC LIMIT ${OPEN_BALANCE_ROWS}`),
    db.$queryRaw<{kind:string;count:bigint;due:bigint}[]>(Prisma.sql`SELECT kind,COUNT(*)::bigint AS count,SUM(due)::bigint AS due FROM (${open}) o GROUP BY kind`),
    db.$queryRaw<{count:bigint;due:bigint|null}[]>(Prisma.sql`SELECT COUNT(*)::bigint AS count,SUM(due)::bigint AS due FROM (
      SELECT ROUND(p."depositAmount"*100)-COALESCE((SELECT ROUND(SUM(e.amount)*100) FROM "EventPayment" e WHERE e."tenantId"=${tenantId} AND e."partyId"=p.id AND e.purpose='DEPOSIT' AND e.status='PAID'),0) AS due
      FROM "Party" p WHERE ${liveParty} AND p.status<>'COMPLETED' AND p."depositStatus"='PENDING' AND p."depositAmount">0) d WHERE due>0`),
    db.$queryRaw<{count:bigint;listed:bigint|null}[]>(Prisma.sql`SELECT COUNT(*)::bigint AS count,SUM(CASE WHEN jsonb_typeof(v."admissionSnapshot"->'listedPrice')='number' THEN ROUND((v."admissionSnapshot"->>'listedPrice')::numeric*100) ELSE 0 END)::bigint AS listed
      FROM "Visit" v WHERE v."tenantId"=${tenantId} AND v.status<>'CANCELLED' AND v."counterSaleId" IS NULL AND v."membershipId" IS NULL AND v."admissionSnapshot"->>'mode'='ADMISSION'
      AND (CASE WHEN jsonb_typeof(v."admissionSnapshot"->'listedPrice')='number' THEN (v."admissionSnapshot"->>'listedPrice')::numeric>0 ELSE true END)`),
  ]);
  const total=(kind:string)=>{const row=totals.find(t=>t.kind===kind);return {count:Number(row?.count??0),cents:Number(row?.due??0)};};
  const counter=total("counter"),party=total("party");
  return {
    rows:rows.map(({due,...row}):OpenBalance=>({...row,dueCents:Number(due)})),
    counter,party,totalCents:counter.cents+party.cents,count:counter.count+party.count,
    unpaidDeposits:{count:Number(deposits[0]?.count??0),cents:Number(deposits[0]?.due??0)},
    unbilledVisits:{count:Number(unbilled[0]?.count??0),listedCents:Number(unbilled[0]?.listed??0)},
  };
}
