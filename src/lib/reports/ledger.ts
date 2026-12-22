import {Prisma} from "@/generated/prisma/client";
import {apportion,counterComponents,partyComponents,partyPaymentType,refundType,sumComponents,type Components,type RefundType,type SaleType} from "./sale-types";
import {MAX_REPORT_ROWS,checkRows} from "./limits";
import {methodLabels,type MethodKey} from "./labels";
export {methodLabels,type MethodKey};

/**
 * The one place that decides what counts as collected or returned money.
 * Money comes from payment entries and unallocated Square checkouts only: never from bill
 * totals, a party's deposit amount, or a checkout that already posted to its bills.
 */
export type ReportMode="live"|"sandbox";
export type DateRange={gte:Date;lt:Date};
export type LedgerKind="PAYMENT"|"CORRECTION"|"UNALLOCATED"|"SQUARE_REFUND"|"CASH_REFUND";
export const kindLabels:Record<LedgerKind,string>={PAYMENT:"Payment",CORRECTION:"Entry correction",UNALLOCATED:"Unallocated Square funds",SQUARE_REFUND:"Square refund",CASH_REFUND:"Cash refund"};
export type LedgerEntry={
  key:string;id:string;kind:LedgerKind;
  /** Corrections are negative. Refunds are positive amounts of returned money. */
  amountCents:number;
  method:MethodKey;at:Date;status:string;
  label:string;reference:string;
  types:Components;refundType?:RefundType;notItemized:boolean;
  target?:string;reversalOfId?:string|null;originalAt?:Date|null;
};
type DB=Prisma.TransactionClient;

export function paymentSource(mode:ReportMode){
  return mode==="sandbox"?{providerMode:"sandbox"}:{OR:[{providerMode:null},{providerMode:"live"}]};
}
const unallocatedWhere=(tenantId:string,mode:ReportMode,range:DateRange)=>({tenantId,mode,status:{in:["REVIEW","REFUNDED"]},paymentReceivedAt:range,providerPaymentId:{not:null}});
export const toCents=(value:unknown)=>Math.round(Number(value??0)*100);
export function methodKey(method:string,providerMode:string|null):MethodKey{
  if(providerMode)return "square";
  const key=method.toLowerCase();
  return key==="cash"||key==="card"?key:"other";
}

export function collections(counter:number,party:number,refunds:number,unallocated=0){
  return {counterCents:counter,partyCents:party,grossCents:counter+party+unallocated,refundCents:refunds,netCents:counter+party+unallocated-refunds,...(unallocated?{unallocatedCents:unallocated}:{})};
}
/** Headline totals, added up by the database. The dashboard and Reports both use these. */
export async function ledgerTotals(db:DB,tenantId:string,mode:ReportMode,range:DateRange){
  const [counter,party,refunds,cashRefunds,unallocated]=await Promise.all([
    db.counterPayment.aggregate({where:{tenantId,collectedAt:range,...paymentSource(mode)},_sum:{amountCents:true}}),
    db.eventPayment.aggregate({where:{tenantId,collectedAt:range,status:"PAID",...paymentSource(mode)},_sum:{amount:true}}),
    db.paymentRefund.aggregate({where:{tenantId,mode,status:"COMPLETED",completedAt:range},_sum:{amountCents:true}}),
    mode==="live"?db.cashRefund.aggregate({where:{tenantId,voidedAt:null,refundedAt:range},_sum:{amountCents:true}}):null,
    db.providerCheckout.aggregate({where:unallocatedWhere(tenantId,mode,range),_sum:{amountCents:true}}),
  ]);
  const cashRefundCents=cashRefunds?._sum.amountCents??0;
  return {...collections(counter._sum.amountCents??0,toCents(party._sum.amount),(refunds._sum.amountCents??0)+cashRefundCents,unallocated._sum.amountCents??0),cashRefundCents};
}

const saleSelect={id:true,kind:true,quoteSnapshot:true,totalCents:true,family:{select:{name:true}}} as const;
const partySelect={id:true,title:true,eventNumber:true,pricingSnapshot:true} as const;
/** Every entry behind the totals, each with its saved sale types. */
export async function ledgerEntries(db:DB,tenantId:string,mode:ReportMode,range:DateRange):Promise<LedgerEntry[]>{
  const take=MAX_REPORT_ROWS+1;
  const [counter,party,unallocated,refunds,cashRefunds]=await Promise.all([
    db.counterPayment.findMany({where:{tenantId,collectedAt:range,...paymentSource(mode)},take,select:{id:true,saleId:true,amountCents:true,method:true,providerMode:true,collectedAt:true,reversalOfId:true,reversalOf:{select:{collectedAt:true}},sale:{select:saleSelect}}}),
    db.eventPayment.findMany({where:{tenantId,collectedAt:range,status:"PAID",...paymentSource(mode)},take,select:{id:true,partyId:true,amount:true,method:true,providerMode:true,collectedAt:true,reversalOfId:true,purpose:true,requestId:true,balanceAppliedCents:true,status:true,reversalOf:{select:{collectedAt:true,purpose:true,requestId:true,balanceAppliedCents:true}},party:{select:partySelect}}}),
    db.providerCheckout.findMany({where:unallocatedWhere(tenantId,mode,range),take,select:{id:true,amountCents:true,status:true,paymentReceivedAt:true}}),
    db.paymentRefund.findMany({where:{tenantId,mode,status:"COMPLETED",completedAt:range},take,select:{id:true,amountCents:true,status:true,completedAt:true,checkout:{select:{id:true,status:true,payload:true}}}}),
    mode==="live"?db.cashRefund.findMany({where:{tenantId,voidedAt:null,refundedAt:range},take,select:{id:true,amountCents:true,refundedAt:true,counterPayment:{select:{sale:{select:saleSelect}}},eventPayment:{select:{purpose:true,requestId:true,balanceAppliedCents:true,party:{select:partySelect}}}}}):[],
  ]);
  checkRows(counter.length+party.length+unallocated.length+refunds.length+cashRefunds.length);
  const entries:LedgerEntry[]=[];
  for(const p of counter)entries.push({key:`counter:${p.id}`,id:p.id,kind:p.reversalOfId?"CORRECTION":"PAYMENT",amountCents:p.amountCents,method:methodKey(p.method,p.providerMode),at:p.collectedAt,status:"PAID",label:p.sale.family.name,reference:p.saleId,types:apportion(p.amountCents,counterComponents(p.sale)),notItemized:false,target:`sale:${p.saleId}`,reversalOfId:p.reversalOfId,originalAt:p.reversalOf?.collectedAt??null});
  for(const p of party){
    const amountCents=toCents(p.amount);
    // A correction copies its original's classification, so the pair always cancels out.
    const source=p.reversalOf??p,details={purpose:source.purpose,requestId:source.requestId,balanceAppliedCents:source.balanceAppliedCents,party:p.party},parts=partyComponents(details);
    entries.push({key:`party:${p.id}`,id:p.id,kind:p.reversalOfId?"CORRECTION":"PAYMENT",amountCents,method:methodKey(p.method,p.providerMode),at:p.collectedAt,status:p.status,label:p.party.title,reference:p.party.eventNumber??p.partyId,types:parts?apportion(amountCents,parts):{[partyPaymentType(details)]:amountCents},notItemized:!parts,target:`party:${p.partyId}`,reversalOfId:p.reversalOfId,originalAt:p.reversalOf?.collectedAt??null});
  }
  for(const c of unallocated)entries.push({key:`checkout:${c.id}`,id:c.id,kind:"UNALLOCATED",amountCents:c.amountCents,method:"square",at:c.paymentReceivedAt!,status:c.status,label:"Square payment awaiting review",reference:c.id,types:{UNALLOCATED:c.amountCents},notItemized:false});
  // Older checkouts are not linked to their entries, so refunds are classified from the checkout's own targets.
  type Payload={kind?:string;partyId?:string;purpose?:string;bills?:{id:string}[]}|null;
  const saleIds=[...new Set(refunds.flatMap(r=>((r.checkout.payload as Payload)?.bills??[]).map(b=>b.id)))];
  const partyIds=[...new Set(refunds.flatMap(r=>{const id=(r.checkout.payload as Payload)?.partyId;return id?[id]:[];}))];
  const [sales,parties]=await Promise.all([
    saleIds.length?db.counterSale.findMany({where:{tenantId,id:{in:saleIds}},select:saleSelect}):[],
    partyIds.length?db.party.findMany({where:{tenantId,id:{in:partyIds}},select:partySelect}):[],
  ]);
  for(const r of refunds){
    const payload=r.checkout.payload as Payload,targets=sales.filter(s=>payload?.bills?.some(b=>b.id===s.id)),host=parties.find(p=>p.id===payload?.partyId);
    const type:RefundType=r.checkout.status!=="PAID"?"UNALLOCATED":host?(payload?.purpose==="DEPOSIT"?"PARTY_DEPOSIT":"PARTY_BALANCE"):refundType(targets.map(counterComponents));
    entries.push({key:`refund:${r.id}`,id:r.id,kind:"SQUARE_REFUND",amountCents:r.amountCents,method:"square",at:r.completedAt!,status:r.status,label:host?.title??targets[0]?.family.name??"Square payment",reference:r.checkout.id,types:{},refundType:type,notItemized:false});
  }
  for(const r of cashRefunds){
    const sale=r.counterPayment?.sale,host=r.eventPayment;
    entries.push({key:`cash-refund:${r.id}`,id:r.id,kind:"CASH_REFUND",amountCents:r.amountCents,method:"cash",at:r.refundedAt,status:"COMPLETED",label:sale?.family.name??host!.party.title,reference:sale?.id??host!.party.eventNumber??host!.party.id,types:{},refundType:sale?refundType([counterComponents(sale)]):partyPaymentType(host!),notItemized:false});
  }
  return entries.sort((a,b)=>b.at.getTime()-a.at.getTime()||(a.key<b.key?-1:1));
}

export type Breakdown=ReturnType<typeof summarize>;
/** Totals by method and sale type. Pure, so closeouts and exports share it. */
export function summarize(entries:LedgerEntry[]){
  const methods=Object.fromEntries((Object.keys(methodLabels) as MethodKey[]).map(key=>[key,{receivedCents:0,correctionCents:0,refundCents:0,netCents:0}])) as Record<MethodKey,{receivedCents:number;correctionCents:number;refundCents:number;netCents:number}>;
  const saleTypes:Components={},refundTypes:Partial<Record<RefundType,number>>={};
  let receivedCents=0,correctionCents=0,squareRefundCents=0,cashRefundCents=0,unallocatedCents=0,notItemizedCents=0,depositCents=0;
  for(const entry of entries){
    const row=methods[entry.method];
    if(entry.kind==="SQUARE_REFUND"||entry.kind==="CASH_REFUND"){
      row.refundCents+=entry.amountCents;row.netCents-=entry.amountCents;
      if(entry.kind==="CASH_REFUND")cashRefundCents+=entry.amountCents;else squareRefundCents+=entry.amountCents;
      const type=entry.refundType??"UNCLASSIFIED";refundTypes[type]=(refundTypes[type]??0)+entry.amountCents;
      continue;
    }
    row.netCents+=entry.amountCents;
    if(entry.kind==="CORRECTION"){correctionCents+=entry.amountCents;row.correctionCents+=entry.amountCents;}
    else{receivedCents+=entry.amountCents;row.receivedCents+=entry.amountCents;}
    if(entry.kind==="UNALLOCATED")unallocatedCents+=entry.amountCents;
    if(entry.notItemized)notItemizedCents+=entry.amountCents;
    // The whole deposit as received, including any tax or fee portion shown on its own line.
    if(entry.types.PARTY_DEPOSIT||entry.types.PARTY_DEPOSIT_SEPARATE)depositCents+=entry.amountCents;
    for(const [type,cents] of Object.entries(entry.types) as [SaleType,number][])saleTypes[type]=(saleTypes[type]??0)+cents;
  }
  const collectedCents=receivedCents+correctionCents,refundCents=squareRefundCents+cashRefundCents;
  if(sumComponents(saleTypes)!==collectedCents)throw new Error("Sale-type totals do not match collections.");
  return {receivedCents,correctionCents,collectedCents,refundCents,squareRefundCents,cashRefundCents,netCents:collectedCents-refundCents,depositCents,unallocatedCents,notItemizedCents,feeCents:saleTypes.FEES??0,taxCents:saleTypes.TAXES??0,methods,saleTypes,refundTypes};
}
