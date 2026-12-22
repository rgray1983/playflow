// Runs real queries, locks and triggers against a throwaway LOCAL Postgres database.
// npm run test:database (needs TEST_DATABASE_URL; see docs/DAILY-CLOSEOUT.md)
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {after,before,test} from "node:test";
const url=process.env.TEST_DATABASE_URL;
if(!url)throw new Error("Set TEST_DATABASE_URL to a throwaway local database.");
if(!["127.0.0.1","localhost","[::1]"].includes(new URL(url).hostname))throw new Error("Database tests only run against a local database.");
process.env.DATABASE_URL=url;
const {prisma}=await import("../../src/lib/prisma");
const {dailyReport}=await import("../../src/lib/reports/daily");
const {dashboardFinance}=await import("../../src/lib/reports/dashboard");
const {exportRows}=await import("../../src/lib/reports/exports");
const {attendanceReport}=await import("../../src/lib/reports/attendance");
const {membershipReport}=await import("../../src/lib/reports/memberships");
const {addMovement,closeDay,closeoutDetail,closeoutView,reopenDay,voidMovement}=await import("../../src/lib/closeout/service");
const {recordCashRefund,voidCashRefund,cashRefundReview}=await import("../../src/lib/payments/cash-refunds");
const {reverseManualPayment}=await import("../../src/lib/payments/corrections");
const {createProductSale,recordCounterPayment,recordCheckoutPayment}=await import("../../src/lib/counter/service");
const {productCartQuote,saveCounterProduct}=await import("../../src/lib/counter/products");
const {recordPartyPayment}=await import("../../src/lib/payments/party");
const {beginAttempt,sendAttempt}=await import("../../src/lib/payments/refund-attempt");
const {defaultCommerceSettings}=await import("../../src/lib/commerce-settings");
const {receiptSelect}=await import("../../src/lib/counter/select");

const TZ="America/New_York",key=()=>randomUUID();
type Venue={id:string;family:string;actor:{tenantId:string;employeeId:string;name:string;accessRole:string}};
async function venue(settings:Record<string,unknown>={},timezone=TZ):Promise<Venue>{
  const id=`t-${key()}`;
  await prisma.tenant.create({data:{id,name:id,slug:id,timezone}});
  const family=(await prisma.family.create({data:{tenantId:id,name:"Test Family"}})).id;
  await prisma.commerceSettings.create({data:{...defaultCommerceSettings,...settings,tenantId:id} as never});
  return {id,family,actor:{tenantId:id,employeeId:"manager",name:"Test Manager",accessRole:"MANAGER"}};
}
const at=(day:string,hour=12)=>new Date(`${day}T${String(hour+5).padStart(2,"0")}:00:00Z`);
async function sale(v:Venue,kind:string,cents:number,extra:Record<string,unknown>={}){
  return prisma.counterSale.create({data:{tenantId:v.id,familyId:v.family,requestId:key(),requestHash:"h",kind,subtotalCents:cents,taxCents:0,feeCents:0,totalCents:cents,quoteSnapshot:{lines:[{id:"line",label:kind,priceCents:cents}],fees:[],feeCents:0,taxCents:0,includedTaxCents:0},businessSnapshot:{},staffId:"s",staffName:"S",...extra} as never});
}
async function pay(v:Venue,saleId:string,amountCents:number,when:Date,method="cash",execution:Record<string,unknown>={}){
  return (await prisma.$transaction(tx=>recordCounterPayment(tx,v.actor,{saleId,requestId:key(),amountCents,method,notes:"test",collectedAcknowledged:true},undefined,{collectedAt:when,...execution}))).paymentId;
}
async function reverse(v:Venue,kind:string,paymentId:string,expectedDueCents:number,when:Date){
  const r=await prisma.$transaction(tx=>reverseManualPayment(tx,v.actor,{kind,paymentId,requestId:key(),reason:"Keyed wrong",acknowledged:true,expectedDueCents}));
  if(kind==="counter")await prisma.counterPayment.update({where:{id:r.paymentId},data:{collectedAt:when}});else await prisma.eventPayment.update({where:{id:r.paymentId},data:{collectedAt:when}});
}
async function party(v:Venue,total:number,deposit:number,extra:Record<string,unknown>={}){
  return prisma.party.create({data:{tenantId:v.id,familyId:v.family,title:"Sam Testchild's party",eventNumber:`EVT-${key()}`,eventDate:at("2026-12-30"),startTime:at("2026-12-30"),endTime:at("2026-12-30",14),status:"CONFIRMED",depositAmount:deposit,balanceDue:total,depositStatus:"PENDING",pricingSnapshot:{subtotal:total,tax:0,fees:[],total},...extra} as never});
}
const partyPay=(v:Venue,partyId:string,purpose:string,amount:string,when:Date)=>prisma.$transaction(tx=>recordPartyPayment(tx,v.actor,partyId,{purpose,amount,method:"cash",requestId:key()},{collectedAt:when}));
const refund=(v:Venue,paymentId:string,amountCents:number,expectedRemainingCents:number,extra:Record<string,unknown>={})=>prisma.$transaction(tx=>recordCashRefund(tx,v.actor,{kind:"counter",paymentId,amountCents,expectedRemainingCents,reason:"Customer left early",requestId:key(),acknowledged:true,...extra}));
const view=(v:Venue,day?:string)=>closeoutView(prisma,v.actor,day);
async function close(v:Venue,day:string,countedCents:number,extra:Record<string,unknown>={}){
  const {preview}=await view(v,day);
  return prisma.$transaction(tx=>closeDay(tx,v.actor,{day,countedCents,reviewHash:preview.reviewHash,requestId:key(),...(preview.opening?{}:{openingCents:0}),...extra}));
}
const report=(v:Venue,day:string,through=day,mode:"live"|"sandbox"="live")=>dailyReport(v.id,TZ,day,mode,through);
async function connection(v:Venue){return prisma.paymentConnection.create({data:{tenantId:v.id,mode:"live"}});}
async function checkout(v:Venue,connectionId:string,amountCents:number,status:string,when:Date,payload:object={}){
  return prisma.providerCheckout.create({data:{tenantId:v.id,connectionId,mode:"live",requestId:key(),requestHash:"h",status,amountCents,targetKeys:[],payload,actor:{},providerPaymentId:key(),paymentReceivedAt:when,createdAt:when}});
}
const squareRefund=(v:Venue,checkoutId:string,amountCents:number,when:Date)=>prisma.paymentRefund.create({data:{tenantId:v.id,checkoutId,requestId:key(),amountCents,reason:"",staffId:"s",staffName:"S",status:"COMPLETED",mode:"live",completedAt:when}});

before(async()=>{assert.equal((await prisma.$queryRaw<{n:bigint}[]>`SELECT COUNT(*) AS n FROM pg_trigger WHERE tgname='DailyCloseout_immutable'`)[0].n,BigInt(1),"Apply the daily closeout migration first.");});
after(async()=>{await prisma.$disconnect();});

test("1: a mixed day adds up by method and by sale type",async()=>{
  const v=await venue(),day="2026-12-01",snack=await prisma.$transaction(tx=>saveCounterProduct(tx,v.actor,{requestId:key(),name:"Chips",category:"SNACK",priceCents:400,active:true})),socks=await prisma.$transaction(tx=>saveCounterProduct(tx,v.actor,{requestId:key(),name:"Socks",category:"RETAIL",priceCents:400,active:true}));
  const cart={products:[{productId:snack.id,quantity:2},{productId:socks.id,quantity:1}],custom:[]},quoted=await productCartQuote(prisma,v.actor,cart);
  const {saleId}=await prisma.$transaction(tx=>createProductSale(tx,v.actor,{...cart,familyId:v.family,requestId:key(),quoteHash:quoted.quoteHash}));
  await pay(v,saleId,1200,at(day));
  await pay(v,(await sale(v,"ADMISSION",3000)).id,3000,at(day),"card");
  await pay(v,(await sale(v,"MEMBERSHIP",5000)).id,5000,at(day),"other");
  await partyPay(v,(await party(v,300,100)).id,"DEPOSIT","100.00",at(day));
  const r=await report(v,day);
  assert.equal(r.summary.grossCents,19200);assert.equal(r.breakdown.collectedCents,19200);
  assert.deepEqual(r.breakdown.saleTypes,{CONCESSIONS:800,RETAIL:400,ADMISSIONS:3000,MEMBERSHIPS:5000,PARTY_DEPOSIT:10000});
  assert.deepEqual(Object.fromEntries(Object.entries(r.breakdown.methods).map(([k,m])=>[k,m.netCents])),{cash:11200,square:0,card:3000,other:5000});
  // 16: later product edits must not rewrite history.
  await prisma.counterProduct.update({where:{id:snack.id},data:{category:"RETAIL",name:"Renamed",active:false}});
  assert.deepEqual((await report(v,day)).breakdown.saleTypes,r.breakdown.saleTypes);
});
test("2-3: deposits count once, and separate deposits have their own line",async()=>{
  const v=await venue(),p=await party(v,300,100);
  await partyPay(v,p.id,"DEPOSIT","100.00",at("2026-12-07"));await partyPay(v,p.id,"BALANCE","200.00",at("2026-12-12"));
  assert.equal((await report(v,"2026-12-07")).summary.netCents,10000);assert.equal((await report(v,"2026-12-12")).summary.netCents,20000);
  assert.deepEqual((await report(v,"2026-12-07","2026-12-12")).breakdown.saleTypes,{PARTY_DEPOSIT:10000,PARTY_BALANCE:20000});
  const s=await venue({depositRules:{...defaultCommerceSettings.depositRules,applyDepositToBalance:false}}),q=await party(s,300,100);
  await partyPay(s,q.id,"DEPOSIT","100.00",at("2026-12-07"));await partyPay(s,q.id,"BALANCE","300.00",at("2026-12-07"));
  assert.deepEqual((await report(s,"2026-12-07")).breakdown.saleTypes,{PARTY_DEPOSIT_SEPARATE:10000,PARTY_BALANCE:30000});
});
test("4: a same-day correction lowers collections and expected cash once",async()=>{
  const v=await venue(),day="2026-12-02",s=await sale(v,"ADMISSION",5000),p=await pay(v,s.id,5000,at(day,10));await reverse(v,"counter",p,0,at(day,11));await pay(v,s.id,2000,at(day,12));
  const r=await report(v,day);assert.equal(r.summary.netCents,2000);assert.equal(r.breakdown.correctionCents,-5000);assert.deepEqual(r.breakdown.saleTypes,{ADMISSIONS:2000});
  const c=await view(v,day);assert.equal(c.preview.drawer.cashReceivedCents+c.preview.drawer.correctionCents,2000);assert.equal(c.preview.reentries.length,0);
});
test("5: a next-day correction and re-entry leave today's drawer right and flag the original day",async()=>{
  const v=await venue(),s=await sale(v,"ADMISSION",6000),p=await pay(v,s.id,5000,at("2026-12-03"));
  await close(v,"2026-12-03",6000,{note:"Keyed $50, took $60"});
  await reverse(v,"counter",p,1000,at("2026-12-04",10));const again=await pay(v,s.id,6000,at("2026-12-04",11));await pay(v,(await sale(v,"ADMISSION",2000)).id,2000,at("2026-12-04"));
  const {preview}=await view(v,"2026-12-04");
  assert.deepEqual(preview.reentries.map(r=>[r.id,r.originalDay]),[[again,"2026-12-03"]]);assert.equal(preview.drawer.correctionCents,0);assert.deepEqual(preview.opening,{day:"2026-12-03",cents:6000});
  await assert.rejects(close(v,"2026-12-04",8000),/which drawer/);await assert.rejects(close(v,"2026-12-04",8000,{reentries:{[again]:6001}}),/which drawer/);
  await close(v,"2026-12-04",8000,{reentries:{[again]:6000}});
  const day4=await view(v,"2026-12-04");assert.equal(day4.closeout!.differenceCents,0);assert.equal(day4.closeout!.changes.length,0);
  // The money is now credited to the drawer that really held it: 50 - 50 + 60.
  const day3=await view(v,"2026-12-03"),d=day3.preview.drawer;assert.equal(d.cashReceivedCents+d.correctionCents+d.movedInCents,6000);assert.deepEqual(day3.closeout!.changes.map(c=>c.what).sort(),["Cash corrected on a later day","Cash re-entered on a later day"]);
});
test("6-8: Square refunds, grouped checkouts and unallocated funds count once",async()=>{
  const v=await venue(),c=await connection(v),day="2026-12-05",sales=await Promise.all([sale(v,"ADMISSION",1000),sale(v,"ADMISSION",2000),sale(v,"RETAIL",3000)]),bills=sales.map(s=>({id:s.id,dueCents:s.totalCents}));
  const paid=await checkout(v,c.id,6000,"PAID",at(day),{kind:"counter",familyId:v.family,bills});
  await prisma.$transaction(tx=>recordCheckoutPayment(tx,v.actor,{familyId:v.family,bills,amountCents:6000,method:"card",notes:"Square card",requestId:key(),collectedAcknowledged:true},{providerCheckoutId:paid.id,sourceMode:"live",sourceLabel:"Square card",collectedAt:at(day)}));
  assert.equal((await report(v,day)).summary.grossCents,6000);await close(v,day,0);
  await squareRefund(v,paid.id,1000,at("2026-12-06"));await squareRefund(v,paid.id,5000,at("2026-12-07"));
  assert.equal((await report(v,day)).summary.netCents,6000);const range=await report(v,day,"2026-12-07");assert.equal(range.summary.netCents,0);assert.deepEqual(range.breakdown.refundTypes,{MIXED:6000});
  assert.equal((await prisma.counterSale.findMany({where:{tenantId:v.id,status:"PAID"}})).length,3);assert.equal((await view(v,day)).closeout!.changes.length,0);
  const held=await checkout(v,c.id,1500,"REVIEW",at("2026-12-08"));assert.deepEqual((await report(v,"2026-12-08")).breakdown.saleTypes,{UNALLOCATED:1500});
  await squareRefund(v,held.id,1500,at("2026-12-08",13));await prisma.providerCheckout.update({where:{id:held.id},data:{status:"REFUNDED"}});
  const back=await report(v,"2026-12-08");assert.equal(back.summary.netCents,0);assert.equal(back.breakdown.collectedCents,1500);assert.deepEqual(back.breakdown.refundTypes,{UNALLOCATED:1500});
});
test("10-14: cash refunds follow the original payment, limits, duplicates and settled bills",async()=>{
  const v=await venue(),day="2026-12-09",s=await sale(v,"ADMISSION",5000),p=await pay(v,s.id,5000,at(day));
  await refund(v,p,2000,5000);await refund(v,p,3000,3000);await assert.rejects(refund(v,p,100,0),/Only \$0.00/);
  const receipt=await prisma.counterSale.findUniqueOrThrow({where:{id:s.id},select:receiptSelect});assert.equal(receipt.status,"PAID");assert.deepEqual(receipt.payments.map(x=>x.cashRefunds.map(r=>r.amountCents)),[[2000,3000]]);
  await assert.rejects(reverse(v,"counter",p,0,at(day)),/Cash was already returned/);
  // Simultaneous requests cannot pass the limit together, and a retry is saved once.
  const q=await pay(v,(await sale(v,"ADMISSION",5000)).id,5000,at(day)),race=await Promise.allSettled([refund(v,q,3000,5000),refund(v,q,3000,5000)]);assert.deepEqual(race.map(r=>r.status).sort(),["fulfilled","rejected"]);
  const requestId=key();await refund(v,q,500,2000,{requestId});assert.equal((await refund(v,q,500,2000,{requestId})).replayed,true);await assert.rejects(refund(v,q,600,2000,{requestId}),/different details/);
  assert.equal((await cashRefundReview(prisma,v.actor,"counter",q)).remainingCents,1500);
  const saved=(await cashRefundReview(prisma,v.actor,"counter",q)).refunds[0];await prisma.$transaction(tx=>voidCashRefund(tx,v.actor,{id:saved.id,reason:"No cash left the drawer"}));assert.equal((await cashRefundReview(prisma,v.actor,"counter",q)).remainingCents,2000);
  const card=await pay(v,(await sale(v,"ADMISSION",100)).id,100,at(day),"card");await assert.rejects(refund(v,card,100,100),/Only cash payments/);
  const square=await pay(v,(await sale(v,"ADMISSION",100)).id,100,at(day),"card",{sourceMode:"live"});await assert.rejects(refund(v,square,100,100),/Square refund/);
  const wrong=await sale(v,"ADMISSION",100),mistake=await pay(v,wrong.id,100,at(day));await reverse(v,"counter",mistake,0,at(day));await assert.rejects(refund(v,mistake,100,100),/corrected as a mistake/);
  const other=await venue(),foreign=await pay(other,(await sale(other,"ADMISSION",100)).id,100,at(day));await assert.rejects(refund(v,foreign,100,100),/not found/);
  await assert.rejects(refund({...v,actor:{...v.actor,accessRole:"FRONT_DESK"}},q,100,2000),/owner or manager/);
  const party1=await party(v,100,100),dep=await partyPay(v,party1.id,"DEPOSIT","100.00",at(day));await prisma.party.update({where:{id:party1.id},data:{status:"CANCELLED"}});
  await refund(v,dep.paymentId,10000,10000,{kind:"party"});const after=await prisma.party.findUniqueOrThrow({where:{id:party1.id}});assert.equal(Number(after.balanceDue),0);assert.equal(after.depositStatus,"CASH_COLLECTED");
  const off=await venue({paymentMethods:defaultCommerceSettings.paymentMethods.map(m=>({...m,allowRefunds:false}))}),blocked=await pay(off,(await sale(off,"ADMISSION",100)).id,100,at(day));await assert.rejects(refund(off,blocked,100,100),/turned off/);
});
test("15, 18: drops and refunds change expected cash; the next day needs only a count",async()=>{
  const v=await venue(),today=(await view(v)).today,s=await sale(v,"ADMISSION",10000),p=await pay(v,s.id,10000,new Date());
  await refund(v,p,2000,10000);const move=await prisma.$transaction(tx=>addMovement(tx,v.actor,{day:today,kind:"BANK_DROP",amountCents:5000,reason:"Midday deposit",requestId:key()}));
  const extra=await prisma.$transaction(tx=>addMovement(tx,v.actor,{day:today,kind:"CASH_OUT",amountCents:100,reason:"Mistake",requestId:key()}));await prisma.$transaction(tx=>voidMovement(tx,v.actor,{id:extra.id,reason:"Entered twice"}));
  await assert.rejects(close(v,today,12000,{openingCents:10000}),/note about the difference/);
  await close(v,today,13000,{openingCents:10000,removedCents:8000});const r=await report(v,today);assert.equal(r.summary.netCents,8000);assert.equal(r.summary.cashRefundCents,2000);
  await assert.rejects(prisma.$transaction(tx=>voidMovement(tx,v.actor,{id:move.id,reason:"x"})),/Reopen it/);
  const old=await venue();await close(old,"2026-12-10",10000,{openingCents:10000,removedCents:4000});assert.deepEqual((await view(old,"2026-12-11")).preview.opening,{day:"2026-12-10",cents:6000});await close(old,"2026-12-11",6000);assert.equal((await view(old,"2026-12-11")).status,"CLOSED");
});
test("19-22: one close wins, stale reviews fail, snapshots never change and swaps are detected",async()=>{
  const v=await venue(),day="2026-12-14",a=await pay(v,(await sale(v,"ADMISSION",2000)).id,2000,at(day)),{preview}=await view(v,day);
  const body={day,countedCents:2000,openingCents:0,reviewHash:preview.reviewHash};
  const race=await Promise.allSettled([key(),key()].map(requestId=>prisma.$transaction(tx=>closeDay(tx,v.actor,{...body,requestId}))));assert.deepEqual(race.map(r=>r.status).sort(),["fulfilled","rejected"]);
  const id=(await view(v,day)).closeout!.id,before=JSON.stringify(await prisma.dailyCloseout.findUnique({where:{id}}));
  // Replace one $20 payment with another: every total stays the same.
  await prisma.counterPayment.update({where:{id:a},data:{collectedAt:at("2026-12-13")}});await pay(v,(await sale(v,"ADMISSION",2000)).id,2000,at(day));
  let now=await view(v,day);assert.equal(now.preview.summary.netCents,2000);assert.deepEqual(now.closeout!.changes.map(c=>c.type).sort(),["ADDED","REMOVED"]);assert.equal(now.history.find(h=>h.businessDay===day)!.changes,2);
  await assert.rejects(prisma.dailyCloseout.update({where:{id},data:{countedCents:1}}),/cannot be edited or deleted/);await assert.rejects(prisma.dailyCloseout.delete({where:{id}}),/cannot be edited or deleted|violates/);await assert.rejects(prisma.$executeRaw`TRUNCATE "DailyCloseout" CASCADE`,/cannot be edited or deleted/);
  await assert.rejects(close(v,day,2000),/already closed/);
  const reopen={id,reason:"Payment replaced",requestId:key()};await prisma.$transaction(tx=>reopenDay(tx,v.actor,reopen));assert.equal((await prisma.$transaction(tx=>reopenDay(tx,v.actor,reopen))).replayed,true);
  const stale=(await view(v,day)).preview.reviewHash;await pay(v,(await sale(v,"ADMISSION",500)).id,500,at(day));await assert.rejects(prisma.$transaction(tx=>closeDay(tx,v.actor,{...body,countedCents:2500,reviewHash:stale,requestId:key()})),/changed while you were counting/);
  await assert.rejects(close(v,day,2500),/what changed since/);await close(v,day,2500,{note:"Counted again with the late payment"});now=await view(v,day);assert.equal(now.closeout!.revision,2);assert.equal(now.closeout!.changes.length,0);assert.equal(JSON.stringify(await prisma.dailyCloseout.findUnique({where:{id}})),before);
  assert.deepEqual((await closeoutDetail(prisma,v.actor,id)).revisions.map(r=>r.revision),[2,1]);
  // A changed payment method alone is also a change.
  await prisma.$executeRaw`UPDATE "CounterPayment" SET method='card' WHERE "tenantId"=${v.id} AND "amountCents"=500`;assert.deepEqual((await view(v,day)).closeout!.changes.map(c=>c.type),["CHANGED"]);
});
test("unresolved Square work must be acknowledged; linking an old receipt is not a change",async()=>{
  const v=await venue(),c=await connection(v),day="2026-12-15",paid=await checkout(v,c.id,700,"PAID",at(day)),p=await pay(v,(await sale(v,"ADMISSION",700)).id,700,at(day),"card",{sourceMode:"live"});
  await prisma.providerCheckout.create({data:{tenantId:v.id,connectionId:c.id,mode:"live",requestId:key(),requestHash:"h",status:"PENDING",amountCents:100,targetKeys:[],payload:{},actor:{}}});
  await assert.rejects(close(v,day,0),/Acknowledge the unresolved/);await close(v,day,0,{acknowledgeUnresolved:true});
  await prisma.counterPayment.update({where:{id:p},data:{providerCheckoutId:paid.id}});assert.equal((await view(v,day)).closeout!.changes.length,0);
});
test("23: added tax, included tax and fees reconcile, and legacy records stay legacy",async()=>{
  const v=await venue(),day="2026-12-16";
  await pay(v,(await sale(v,"ADMISSION",1000,{subtotalCents:1000,taxCents:80,feeCents:100,totalCents:1180,quoteSnapshot:{lines:[{id:"a",priceCents:1000}],fees:[{amountCents:100,taxCents:0}],feeCents:100,taxCents:80,includedTaxCents:0}})).id,1180,at(day));
  assert.deepEqual((await report(v,day)).breakdown.saleTypes,{ADMISSIONS:1000,FEES:100,TAXES:80});
  await pay(v,(await sale(v,"RETAIL",1080,{quoteSnapshot:{lines:[{id:"product:x",priceCents:1080}],fees:[],feeCents:0,taxCents:0,includedTaxCents:80}})).id,1080,at(day));
  const p=await party(v,108,0,{pricingSnapshot:{subtotal:90,tax:8,fees:[{amount:10}],total:108}});await partyPay(v,p.id,"BALANCE","108.00",at(day));
  await prisma.eventPayment.create({data:{tenantId:v.id,partyId:p.id,amount:5,method:"CASH",collectedAt:at(day)}});
  const b=(await report(v,day)).breakdown;assert.deepEqual(b.saleTypes,{ADMISSIONS:1000,FEES:1100,TAXES:960,LEGACY_PRODUCT:1000,PARTY_BALANCE:9000,PARTY_LEGACY:500});assert.equal(b.notItemizedCents,500);
});
test("24: another business sees nothing, even with guessed IDs",async()=>{
  const a=await venue(),b=await venue(),day="2026-12-17",p=await pay(a,(await sale(a,"ADMISSION",900)).id,900,at(day));await close(a,day,900);const id=(await view(a,day)).closeout!.id;
  assert.equal((await report(b,day)).summary.grossCents,0);assert.equal((await view(b,day)).closeout,null);await assert.rejects(closeoutDetail(prisma,b.actor,id),/not found/);
  await assert.rejects(prisma.$transaction(tx=>reopenDay(tx,b.actor,{id,reason:"x",requestId:key()})),/not found/);await assert.rejects(cashRefundReview(prisma,b.actor,"counter",p),/not found/);
  for(const type of ["payments","closeouts","attendance-detail","memberships"])assert.equal((await exportRows(prisma,type,{tenantId:b.id,timezone:TZ,from:day,through:day,mode:"live"})).length,1,type);
});
test("26: payments near midnight fall in exactly one business day, including midnight clock changes",async()=>{
  const v=await venue();for(const when of ["2026-12-19T04:59:59.999Z","2026-12-19T05:00:00.000Z"])await pay(v,(await sale(v,"ADMISSION",100)).id,100,new Date(when));
  assert.equal((await report(v,"2026-12-18")).summary.grossCents,100);assert.equal((await report(v,"2026-12-19")).summary.grossCents,100);
  const h=await venue({},"America/Havana");await pay(h,(await sale(h,"ADMISSION",100)).id,100,new Date("2026-03-08T05:30:00Z"));assert.equal((await dailyReport(h.id,"America/Havana","2026-03-08","live")).summary.grossCents,100);assert.equal((await dailyReport(h.id,"America/Havana","2026-03-07","live")).summary.grossCents,0);assert.equal((await dashboardFinance(h.id,"America/Havana","2026-03-08")).grossCents,100);
});
test("27: outstanding totals cover every open bill, and a closed day keeps its timezone",async()=>{
  const v=await venue();for(let i=0;i<104;i++)await sale(v,"ADMISSION",100);await party(v,300,100);
  const r=await report(v,"2026-12-18");assert.equal(r.unpaid.length,100);assert.deepEqual([r.outstanding.count,r.outstanding.totalCents],[105,40400]);assert.deepEqual(r.outstanding.unpaidDeposits,{count:1,cents:10000});
  await close(v,"2026-12-18",0);await prisma.tenant.update({where:{id:v.id},data:{timezone:"America/Los_Angeles"}});assert.equal((await view(v,"2026-12-18")).closeout!.changes.length,0);assert.equal((await view(v,"2026-12-19")).preview.warnings.timezoneShift,true);
});
test("29-31: attendance and membership reports use real status and minimal details",async()=>{
  const v=await venue(),day="2026-12-20",child=await prisma.child.create({data:{tenantId:v.id,familyId:v.family,firstName:"Ava",lastName:"Secretname",medicalNotes:"PRIVATE"}});
  const member=(name:string,extra:object)=>prisma.membership.create({data:{tenantId:v.id,familyId:v.family,childId:child.id,name,startsAt:at("2026-12-01"),termsSnapshot:{version:1,visitLimit:2},...extra}});
  const used=await member("Used",{endsAt:at("2027-12-01")});await member("Past",{endsAt:at("2026-12-10")});await member("Paused",{status:"PAUSED"});await member("Renewed",{renewedFromId:used.id,termsSnapshot:{version:1,visitLimit:null}});
  for(const extra of [{membershipId:used.id},{membershipId:used.id},{admissionSnapshot:{mode:"ADMISSION",listedPrice:12}}])await prisma.visit.create({data:{tenantId:v.id,familyId:v.family,childId:child.id,checkedInAt:at(day),checkedOutAt:at(day,14),status:"CHECKED_OUT",...extra}});
  const p=await party(v,1,0);for(const status of ["CHECKED_OUT","CHECKED_IN","NO_SHOW","EXPECTED"] as const)await prisma.partyGuest.create({data:{tenantId:v.id,partyId:p.id,guestName:"Leo Hiddenname",guestEmail:"private@example.invalid",status,checkedInAt:status==="EXPECTED"?null:at(day)}});
  const a=await attendanceReport(prisma,v.id,TZ,day,day);assert.deepEqual(a.totals,{admissions:1,memberships:2,other:0,openPlay:3,party:2,total:5});assert.equal(a.hours[12].count,5);
  const m=await membershipReport(prisma,v.id,TZ,"2026-12-01","2026-12-31");assert.deepEqual(m.states,{ACTIVE:1,USED_UP:1,PAUSED:1,PENDING:0,EXPIRED:1,CANCELLED:0});assert.deepEqual(m.period,{started:3,renewed:1,ended:1,visitsUsed:2});
  assert.equal((await report(v,day)).outstanding.unbilledVisits.count,1);
  const scope={tenantId:v.id,timezone:TZ,from:day,through:day,mode:"live" as const},text=JSON.stringify([await exportRows(prisma,"attendance-detail",scope),await exportRows(prisma,"memberships",scope),await exportRows(prisma,"payments",scope)]);
  assert.match(text,/Ava S\./);assert.match(text,/Leo H\./);for(const hidden of ["Secretname","Hiddenname","PRIVATE","private@","Testchild"])assert.ok(!text.includes(hidden),hidden);
  assert.ok(!JSON.stringify(await exportRows(prisma,"attendance",scope)).includes("Ava"));
});
test("dashboard, Reports and exports agree, and sandbox money stays out of closeouts",async()=>{
  const v=await venue(),day="2026-12-21",p=await pay(v,(await sale(v,"ADMISSION",4000)).id,4000,at(day));await pay(v,(await sale(v,"ADMISSION",900)).id,900,at(day),"card",{sourceMode:"sandbox"});
  const r=await report(v,day);assert.equal(r.summary.netCents,4000);assert.equal((await dashboardFinance(v.id,TZ,day)).netCents,4000);assert.equal((await view(v,day)).preview.summary.netCents,4000);assert.equal((await report(v,day,day,"sandbox")).summary.netCents,900);
  await reverse(v,"counter",p,0,at(day));const rows=await exportRows(prisma,"payments",{tenantId:v.id,timezone:TZ,from:day,through:day,mode:"live"});assert.deepEqual(rows.slice(1).map(x=>(x[6] as {cents:number}).cents).sort(),[-4000,4000]);
});

const wrongEntry=async(v:Venue,cents:number,total:number)=>{const s=await sale(v,"ADMISSION",total),p=await pay(v,s.id,cents,at("2026-12-01"));await reverse(v,"counter",p,total-cents,at("2026-12-02"));return s.id;};
const net=(d:{cashReceivedCents:number;correctionCents:number;movedInCents:number})=>d.cashReceivedCents+d.correctionCents+d.movedInCents;
test("cash paid on day one, corrected on day two and re-entered on day three stays in day one's drawer",async()=>{
  const v=await venue(),saleId=await wrongEntry(v,5000,6000),again=await pay(v,saleId,6000,at("2026-12-03"));
  const two=(await view(v,"2026-12-02")).preview;assert.equal(net(two.drawer),0);assert.equal(two.reentries.length,0);
  const three=(await view(v,"2026-12-03")).preview;assert.deepEqual(three.reentries.map(r=>[r.id,r.originalDay,r.amountCents]),[[again,"2026-12-01",6000]]);
  await close(v,"2026-12-03",0,{reentries:{[again]:6000}});
  const drawers=await Promise.all(["2026-12-01","2026-12-02","2026-12-03"].map(async day=>(await view(v,day)).preview.drawer));assert.deepEqual(drawers.map(net),[6000,0,6000]);
  assert.equal((await view(v,"2026-12-03")).closeout!.differenceCents,0);
});
test("the same three-day path works for a party payment first recorded as a card",async()=>{
  const v=await venue(),p=await party(v,100,0),entry=(await prisma.$transaction(tx=>recordPartyPayment(tx,v.actor,p.id,{purpose:"BALANCE",amount:"100.00",method:"card",requestId:key()},{collectedAt:at("2026-12-01")}))).paymentId;
  await reverse(v,"party",entry,0,at("2026-12-02"));const again=(await partyPay(v,p.id,"BALANCE","100.00",at("2026-12-03"))).paymentId;
  assert.deepEqual((await view(v,"2026-12-03")).preview.reentries.map(r=>[r.id,r.originalDay]),[[again,"2026-12-01"]]);await close(v,"2026-12-03",0,{reentries:{[again]:10000}});
  assert.equal(net((await view(v,"2026-12-01")).preview.drawer),10000);
});
test("partial replacements on different days are each asked about, and one payment can be split between drawers",async()=>{
  const v=await venue(),saleId=await wrongEntry(v,6000,9000),a=await pay(v,saleId,2000,at("2026-12-03")),b=await pay(v,saleId,5000,at("2026-12-04")),c=await pay(v,saleId,2000,at("2026-12-05"));
  assert.deepEqual((await view(v,"2026-12-03")).preview.reentries.map(r=>r.id),[a]);assert.deepEqual((await view(v,"2026-12-04")).preview.reentries.map(r=>r.id),[b]);
  // The corrected $60 is fully replaced, so the last $20 is ordinary new cash.
  assert.deepEqual((await view(v,"2026-12-05")).preview.reentries.map(r=>r.id).includes(c),false);
  await close(v,"2026-12-03",0,{reentries:{[a]:2000}});await close(v,"2026-12-04",1000,{reentries:{[b]:4000}});await close(v,"2026-12-05",3000);
  for(const day of ["2026-12-03","2026-12-04","2026-12-05"])assert.equal((await view(v,day)).closeout!.differenceCents,0,day);
  assert.equal(net((await view(v,"2026-12-01")).preview.drawer),6000);
});
test("a replacement that is itself corrected still points to the first day and counts once",async()=>{
  const v=await venue(),saleId=await wrongEntry(v,5000,6000),wrong=await pay(v,saleId,4000,at("2026-12-03"));await close(v,"2026-12-03",0,{reentries:{[wrong]:4000}});
  await reverse(v,"counter",wrong,2000,at("2026-12-04"));const right=await pay(v,saleId,6000,at("2026-12-05"));
  assert.deepEqual((await view(v,"2026-12-05")).preview.reentries.map(r=>[r.id,r.originalDay]),[[right,"2026-12-01"]]);await close(v,"2026-12-05",0,{reentries:{[right]:6000}});
  assert.equal(net((await view(v,"2026-12-01")).preview.drawer),6000);const three=await view(v,"2026-12-03");assert.equal(net(three.preview.drawer),0);assert.equal(three.preview.reentries.length,0);assert.ok(three.closeout!.changes.length>0);
});
test("a refund saved behind a lost response is found again, never repeated",async()=>{
  const v=await venue(),p=await pay(v,(await sale(v,"ADMISSION",5000)).id,5000,at("2026-12-01")),review=()=>cashRefundReview(prisma,v.actor,"counter",p);
  const post=async({requestId,...rest}:{requestId:string}&Record<string,unknown>)=>({status:200,body:await prisma.$transaction(tx=>recordCashRefund(tx,v.actor,{...rest,requestId}))});
  const values=(remaining:number)=>({kind:"counter" as const,paymentId:p,amountCents:2000,expectedRemainingCents:remaining,reason:"Left early",acknowledged:true as const});
  const first=await sendAttempt(beginAttempt(null,values(5000),key),async request=>{await post(request);throw new TypeError("Failed to fetch");});assert.equal(first.result.state,"uncertain");
  const refreshed=await review();assert.equal(refreshed.remainingCents,3000);assert.equal(refreshed.refunds[0].requestId,first.pending!.request.requestId);
  // The refreshed amount must not start a second refund.
  const retry=beginAttempt(first.pending,values(refreshed.remainingCents),key);assert.deepEqual(retry.request,first.pending!.request);assert.equal((await sendAttempt(retry,post)).result.state,"saved");
  assert.deepEqual([(await review()).remainingCents,(await review()).refunds.length],[3000,1]);
});
test("reopening keeps counted cash, removed cash and a chosen opening until a manager changes them",async()=>{
  const v=await venue(),day="2026-12-07",next="2026-12-08";await close(v,"2026-12-06",20000,{openingCents:20000});await pay(v,(await sale(v,"ADMISSION",5000)).id,5000,at(day));
  await close(v,day,24000,{openingCents:19000,removedCents:4000,note:"Opening was $10 light"});await close(v,next,20000);
  const reopen=async()=>prisma.$transaction(async tx=>reopenDay(tx,v.actor,{id:(await view(v,day)).closeout!.id,reason:"Check",requestId:key()}));
  await reopen();const {starting,opening}=(await view(v,day)).preview;assert.deepEqual([starting.openingCents,starting.countedCents,starting.removedCents,starting.revision,opening!.cents],[19000,24000,4000,1,20000]);
  // Values left out of the request keep what was saved. The next day is not disturbed.
  await close(v,day,24000);const two=(await view(v,day)).closeout!;assert.deepEqual([two.revision,two.openingCents,two.countedCents,two.removedCents,two.differenceCents],[2,19000,24000,4000,0]);assert.equal((await view(v,next)).closeout!.changes.length,0);
  await reopen();await assert.rejects(close(v,day,24000,{removedCents:0}),/what changed since/);await assert.rejects(close(v,day,23000),/note/);
  await close(v,day,24000,{removedCents:5000,note:"Deposit was $50"});assert.equal((await view(v,day)).closeout!.removedCents,5000);assert.deepEqual((await view(v,next)).closeout!.changes.map(c=>c.key),["opening"]);
});
test("answers saved before split amounts existed still count",async()=>{
  const v=await venue(),saleId=await wrongEntry(v,5000,5000),again=await pay(v,saleId,5000,at("2026-12-03"));await close(v,"2026-12-03",0,{reentries:{[again]:5000}});
  const {id,...old}=await prisma.dailyCloseout.findFirstOrThrow({where:{tenantId:v.id}}),snapshot=old.snapshot as {reentries:Record<string,unknown>[]};void id;
  await prisma.dailyCloseout.create({data:{...old,revision:2,requestId:key(),snapshot:{...snapshot,reentries:snapshot.reentries.map(({earlierCents,...r})=>{void earlierCents;return {...r,earlier:true};})}} as never});
  assert.equal(net((await view(v,"2026-12-01")).preview.drawer),5000);
});
