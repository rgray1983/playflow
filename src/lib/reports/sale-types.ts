/**
 * Classifies collected money using only what was saved with the sale. Current product
 * settings are never consulted, so past reports cannot change when a product is edited.
 */
export const saleTypeLabels={
  ADMISSIONS:"Admissions",
  MEMBERSHIPS:"Memberships & visit packs",
  CONCESSIONS:"Snacks & concessions",
  RETAIL:"Retail",
  CUSTOM:"Custom charges",
  LEGACY_PRODUCT:"Unclassified product sales (legacy)",
  PARTY_DEPOSIT:"Party deposits",
  PARTY_BALANCE:"Party balances",
  PARTY_DEPOSIT_SEPARATE:"Deposits not applied to the party price",
  PARTY_LEGACY:"Party payment, type not recorded (legacy)",
  UNCLASSIFIED:"Unclassified (no saved details)",
  FEES:"Fees",
  TAXES:"Taxes",
  UNALLOCATED:"Unallocated Square funds",
} as const;
export type SaleType=keyof typeof saleTypeLabels;
export type Components=Partial<Record<SaleType,number>>;
export const refundTypeLabels={...saleTypeLabels,MIXED:"Refunds across mixed bills"} as const;
export type RefundType=keyof typeof refundTypeLabels;

type SavedLine={id?:unknown;priceCents?:unknown;category?:unknown};
type SavedQuote={lines?:unknown;fees?:unknown;feeCents?:unknown;taxCents?:unknown;includedTaxCents?:unknown};
const whole=(value:unknown)=>Number.isSafeInteger(value)&&Number(value)>=0?Number(value):0;
const add=(target:Components,type:SaleType,cents:number)=>{if(cents)target[type]=(target[type]??0)+cents;};
export const sumComponents=(parts:Components)=>Object.values(parts).reduce((sum,cents)=>sum+cents,0);

function lineType(kind:string,line:SavedLine):SaleType{
  if(kind==="ADMISSION")return "ADMISSIONS";
  if(kind==="MEMBERSHIP")return "MEMBERSHIPS";
  const id=typeof line.id==="string"?line.id:"";
  if(id.startsWith("custom:"))return "CUSTOM";
  if(line.category==="SNACK")return "CONCESSIONS";
  if(line.category==="RETAIL")return "RETAIL";
  return id.startsWith("product:")?"LEGACY_PRODUCT":"UNCLASSIFIED";
}

/** Splits cents in proportion to whole-number weights. The parts always add up exactly. */
export function apportion(amountCents:number,weights:Components):Components{
  const entries=(Object.entries(weights) as [SaleType,number][]).filter(([,weight])=>weight>0).sort(([a],[b])=>a<b?-1:1);
  const total=entries.reduce((sum,[,weight])=>sum+weight,0);
  if(!total)return amountCents?{UNCLASSIFIED:amountCents}:{};
  const size=BigInt(Math.abs(amountCents)),sign=amountCents<0?-1:1;
  const shares=entries.map(([type,weight])=>{
    const product=size*BigInt(weight);
    return {type,cents:Number(product/BigInt(total)),rest:Number(product%BigInt(total))};
  });
  let left=Math.abs(amountCents)-shares.reduce((sum,share)=>sum+share.cents,0);
  for(const share of [...shares].sort((a,b)=>b.rest-a.rest||(a.type<b.type?-1:1))){if(!left)break;share.cents++;left--;}
  return Object.fromEntries(shares.filter(share=>share.cents).map(share=>[share.type,share.cents*sign]));
}

export function counterComponents(sale:{kind:string;quoteSnapshot:unknown;totalCents:number}):Components{
  const quote=(sale.quoteSnapshot??{}) as SavedQuote,parts:Components={},items:Components={};
  for(const line of Array.isArray(quote.lines)?quote.lines as SavedLine[]:[])if(line&&typeof line==="object")add(items,lineType(sale.kind,line),whole(line.priceCents));
  const fees=Array.isArray(quote.fees)?quote.fees as {taxCents?:unknown}[]:[];
  const included=whole(quote.includedTaxCents),feeTax=included?fees.reduce((sum,fee)=>sum+whole(fee?.taxCents),0):0;
  // Tax-included prices: take the saved tax out of the items and fees so it is reported once, as tax.
  const itemTax=apportion(Math.max(0,included-feeTax),items);
  for(const [type,cents] of Object.entries(items) as [SaleType,number][])add(parts,type,cents-(itemTax[type]??0));
  add(parts,"FEES",whole(quote.feeCents)-feeTax);
  add(parts,"TAXES",whole(quote.taxCents)+included);
  const known=sumComponents(parts);
  if(known===sale.totalCents)return parts;
  // Never stretch incomplete saved details over the whole bill.
  return known<sale.totalCents?{...parts,UNCLASSIFIED:(parts.UNCLASSIFIED??0)+sale.totalCents-known}:{UNCLASSIFIED:sale.totalCents};
}

export type PartyPaymentDetails={purpose:string;requestId:string|null;balanceAppliedCents:number|null;party:{pricingSnapshot:unknown}};
export function partyPaymentType(payment:PartyPaymentDetails):SaleType{
  // Entries saved before request IDs existed were labelled BALANCE by a migration default.
  if(!payment.requestId)return "PARTY_LEGACY";
  if(payment.purpose!=="DEPOSIT")return "PARTY_BALANCE";
  return payment.balanceAppliedCents===0?"PARTY_DEPOSIT_SEPARATE":"PARTY_DEPOSIT";
}
/** Returns null when tax and fees cannot be separated from saved booking details. */
export function partyComponents(payment:PartyPaymentDetails):Components|null{
  const type=partyPaymentType(payment);
  if(type==="PARTY_LEGACY"||type==="PARTY_DEPOSIT_SEPARATE"||payment.balanceAppliedCents===null)return null;
  const saved=payment.party.pricingSnapshot as {tax?:unknown;total?:unknown;fees?:{amount?:unknown}[]}|null;
  const cents=(value:unknown)=>typeof value==="number"&&Number.isFinite(value)&&value>=0?Math.round(value*100):NaN;
  if(!saved||typeof saved!=="object"||!Array.isArray(saved.fees))return null;
  const total=cents(saved.total),tax=cents(saved.tax),fees=saved.fees.reduce((sum,fee)=>sum+cents(fee?.amount),0);
  if(!(total>0)||!(tax>=0)||!(fees>=0)||tax+fees>total)return null;
  const parts:Components={};
  add(parts,type,total-tax-fees);add(parts,"FEES",fees);add(parts,"TAXES",tax);
  return parts;
}
/** A refund belongs to one sale type only when nothing else was on the bill. */
export function refundType(parts:Components[]):RefundType{
  const types=new Set(parts.flatMap(part=>(Object.entries(part) as [SaleType,number][]).filter(([type,cents])=>cents&&type!=="FEES"&&type!=="TAXES").map(([type])=>type)));
  return types.size===1?[...types][0]:types.size?"MIXED":"UNCLASSIFIED";
}
