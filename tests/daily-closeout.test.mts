import assert from "node:assert/strict";
import {mock,test} from "node:test";
import {readdirSync,readFileSync} from "node:fs";
const guards:Record<string,string>={};let route="";
mock.module("../src/lib/prisma.ts",{namedExports:{prisma:{}}});
mock.module("../src/lib/auth/staff.ts",{namedExports:{withStaff:(permission:string,handler:unknown)=>{guards[route]=permission;return handler;},getStaffContext:()=>({}),getStaffTenant:async()=>null}});
const {toCsv}=await import("../src/lib/reports/csv");
const {apportion,counterComponents,partyComponents,partyPaymentType,refundType,sumComponents}=await import("../src/lib/reports/sale-types");
const {checkRange,checkRows}=await import("../src/lib/reports/limits");
const {dayRange,daysBetween}=await import("../src/lib/calendar/day-range");
const {hasPermission,accessRoles}=await import("../src/lib/auth/permissions");
const {compareLines,expectedCash,findReentries,fingerprint}=await import("../src/lib/closeout/sources");
const {membershipState}=await import("../src/lib/reports/memberships");
const {shortName}=await import("../src/lib/reports/attendance");
const {receiptHTML}=await import("../src/lib/counter/receipt");
const {closeoutHTML}=await import("../src/lib/closeout/print");
const {beginAttempt,loadAttempt,saveAttempt,sendAttempt}=await import("../src/lib/payments/refund-attempt");
const {summarize}=await import("../src/lib/reports/ledger");

test("exports keep money numeric and never run customer text as a formula",()=>{
  const csv=toCsv([["Name","Amount USD"],['=HYPERLINK("x")',{cents:-5000}],["  +cmd",{cents:5}],['José "Pepe", Jr.',{cents:120000}],["-1",3]]);
  assert.ok(csv.startsWith("\uFEFF"));assert.deepEqual(csv.slice(1).split("\r\n"),['"Name","Amount USD"','"\'=HYPERLINK(""x"")",-50.00','"\'  +cmd",0.05','"José ""Pepe"", Jr.",1200.00','"\'-1",3']);
});
test("split amounts always add up exactly and reversals cancel exactly",()=>{
  const weights={ADMISSIONS:1000,TAXES:73,FEES:299,RETAIL:1};
  for(const amount of [1,2,99,1373,100000000]){const paid=apportion(amount,weights),undone=apportion(-amount,weights);assert.equal(sumComponents(paid),amount);for(const type of Object.keys(weights) as (keyof typeof weights)[])assert.equal((paid[type]??0)+(undone[type]??0),0);}
  assert.deepEqual(apportion(500,{}),{UNCLASSIFIED:500});
});
test("sale types come only from saved details, and older sales stay legacy",()=>{
  const quote=(lines:object[],totalCents:number)=>({kind:"RETAIL",totalCents,quoteSnapshot:{lines,fees:[],feeCents:0,taxCents:0,includedTaxCents:0}});
  assert.deepEqual(counterComponents(quote([{id:"product:a",priceCents:200,category:"SNACK"},{id:"product:b",priceCents:300,category:"RETAIL"},{id:"product:old",priceCents:400},{id:"custom:c",priceCents:100}],1000)),{CONCESSIONS:200,RETAIL:300,LEGACY_PRODUCT:400,CUSTOM:100});
  assert.deepEqual(counterComponents({kind:"RETAIL",totalCents:700,quoteSnapshot:null}),{UNCLASSIFIED:700});assert.deepEqual(counterComponents(quote([{id:"product:a",priceCents:200,category:"SNACK"}],700)),{CONCESSIONS:200,UNCLASSIFIED:500});
  const party=(extra:object)=>({purpose:"DEPOSIT",requestId:"r",balanceAppliedCents:100,party:{pricingSnapshot:{total:100,tax:8,fees:[{amount:2}]}},...extra});
  assert.deepEqual(partyComponents(party({})),{PARTY_DEPOSIT:9000,FEES:200,TAXES:800});assert.equal(partyPaymentType(party({requestId:null})),"PARTY_LEGACY");assert.equal(partyComponents(party({balanceAppliedCents:null})),null);assert.equal(partyPaymentType(party({balanceAppliedCents:0})),"PARTY_DEPOSIT_SEPARATE");
  assert.equal(refundType([{ADMISSIONS:1,TAXES:1}]),"ADMISSIONS");assert.equal(refundType([{ADMISSIONS:1},{RETAIL:1}]),"MIXED");
});
test("oversized reports are refused instead of shortened",()=>{assert.equal(checkRange("2026-01-01","2026-12-31"),365);assert.throws(()=>checkRange("2026-01-01","2027-01-02"),/366 days/);assert.throws(()=>checkRange("2026-01-02","2026-01-01"),/on or after/);assert.throws(()=>checkRows(10001),/shorter date range/);checkRows(10000);});
test("business days start correctly even when clocks change at midnight",()=>{
  for(const [timezone,day,hours] of [["America/Havana","2026-03-08",23],["America/Santiago","2026-09-06",23],["Africa/Cairo","2026-04-24",23],["America/New_York","2026-11-01",25],["America/New_York","2026-12-22",24]] as const){const range=dayRange(day,timezone);assert.equal((range.lt.getTime()-range.gte.getTime())/3600000,hours,timezone);}
  assert.equal(daysBetween("2026-03-07","2026-03-09"),3);assert.throws(()=>dayRange("2026-02-30","America/New_York"));
});
test("only owners and managers can close days, return cash or export",()=>{for(const role of accessRoles)for(const permission of ["closeout.manage","reports.export","payments.refund"] as const)assert.equal(hasPermission(role,permission),role==="OWNER"||role==="MANAGER",`${role} ${permission}`);});
test("every new route is guarded by the approved permission",async()=>{
  const expected={"closeout":"closeout.manage","closeout/movements":"closeout.manage","payments/cash-refunds":"payments.refund","reports/export":"reports.export","reports/attendance":"reports.export","reports/memberships":"reports.export","reports":"payments.write"};
  for(route of Object.keys(expected))await import(`../src/app/api/${route}/route`);
  assert.deepEqual(guards,expected);
});
const line=(key:string,amountCents:number,extra:object={})=>({key,what:"Payment",label:"Family",amountCents,method:"Cash",at:"2026-12-22T15:00:00.000Z",detail:"PAID",...extra});
test("closed-day comparison finds swaps, edits and removals that leave totals unchanged",()=>{
  const saved=[line("a",2000),line("b",500)];assert.deepEqual(compareLines(saved,[...saved].reverse()),[]);assert.equal(fingerprint(saved),fingerprint([...saved].reverse()));
  assert.deepEqual(compareLines(saved,[line("b",500),line("c",2000)]).map(c=>[c.type,c.key]),[["REMOVED","a"],["ADDED","c"]]);
  for(const extra of [{method:"Other"},{at:"2026-12-22T16:00:00.000Z"},{detail:"PAID · Retail 20.00"}])assert.deepEqual(compareLines(saved,[line("a",2000,extra),line("b",500)]).map(c=>c.type),["CHANGED"]);
  assert.deepEqual(compareLines(saved,[line("a",2000,{label:"Renamed Family"}),line("b",500)]),[]);
});
test("expected cash includes each drawer movement once",()=>{assert.equal(expectedCash(20000,{cashReceivedCents:10000,correctionCents:-1000,cashRefundCents:500,cashInCents:2000,cashOutCents:3000,movedInCents:700},400),27800);});
test("only the first cash payment after an earlier day's correction needs a question",()=>{
  const span={day:"2026-12-22",...dayRange("2026-12-22","America/New_York")},at=(value:string)=>new Date(value),entry=(id:string,when:string,extra:object={})=>({id,source:"counter" as const,target:"sale:1",label:"F",amountCents:100,cash:true,at:at(when),reversalOfId:null,originalAt:null,...extra});
  const undo=(original:string)=>entry("undo","2026-12-22T14:00:00Z",{amountCents:-100,reversalOfId:"old",originalAt:at(original)});
  assert.deepEqual(findReentries([undo("2026-12-21T15:00:00Z"),entry("new","2026-12-22T15:00:00Z"),entry("later","2026-12-22T16:00:00Z")],span,"America/New_York").map(r=>[r.id,r.originalDay]),[["new","2026-12-21"]]);
  assert.deepEqual(findReentries([undo("2026-12-22T13:00:00Z"),entry("new","2026-12-22T15:00:00Z")],span,"America/New_York"),[]);assert.deepEqual(findReentries([undo("2026-12-21T15:00:00Z"),entry("card","2026-12-22T15:00:00Z",{cash:false})],span,"America/New_York"),[]);
});
test("memberships report what is true today, not the saved label",()=>{const now=new Date("2026-12-22"),past=new Date("2026-12-01"),later=new Date("2027-01-01");assert.equal(membershipState({status:"ACTIVE",endsAt:past},5,now),"EXPIRED");assert.equal(membershipState({status:"ACTIVE",endsAt:later},0,now),"USED_UP");assert.equal(membershipState({status:"ACTIVE",endsAt:null},null,now),"ACTIVE");assert.equal(membershipState({status:"PAUSED",endsAt:past},null,now),"PAUSED");assert.equal(shortName("Ava","Rivera"),"Ava R.");assert.equal(shortName("",null),"Not recorded");});
test("receipts and printed closeouts show returned cash and escape text",()=>{
  const receipt:any={id:"s",status:"PAID",totalCents:5000,createdAt:"2026-12-22T15:00:00Z",businessSnapshot:{name:"Venue",timezone:"America/New_York"},quoteSnapshot:{lines:[],fees:[],subtotalCents:5000,taxCents:0,totalCents:5000},payments:[{id:"p",amountCents:5000,methodLabel:"Cash",collectedAt:"2026-12-22T15:00:00Z",staffName:"S",cashRefunds:[{id:"r",amountCents:2000,refundedAt:"2026-12-22T16:00:00Z"}]}]},html=receiptHTML(receipt);
  assert.match(html,/Cash returned: \$20\.00/);assert.match(html,/does not reopen this bill/);assert.match(html,/Remaining due<\/td><td>\$0\.00/);assert.equal(html.split("Cash returned").length,2);
  const drawer={cashReceivedCents:0,correctionCents:0,cashRefundCents:0,cashInCents:0,cashOutCents:0,movedInCents:0,earlierCents:0},printed=closeoutHTML("<b>Venue</b>",{businessDay:"2026-12-22",revision:1,createdAt:new Date(),timezone:"America/New_York",staffName:"<i>S",note:"<script>",summary:summarize([]),drawer,outstanding:{counter:{cents:0},party:{cents:0}},openingCents:0,expectedCents:0,countedCents:0,differenceCents:0,removedCents:0} as any);
  for(const tag of ["<b>","<i>","<script>"])assert.ok(!printed.includes(tag));
});
test("report screens and exports never call collections revenue or earnings",()=>{
  const files=[...readdirSync("src/components/reports").map(f=>`src/components/reports/${f}`),"src/app/reports/page.tsx","src/lib/closeout/print.ts","src/lib/reports/exports.ts","src/lib/reports/sale-types.ts","src/lib/reports/labels.ts"];
  for(const file of files)assert.doesNotMatch(readFileSync(file,"utf8"),/\brevenue\b|\bearnings\b/i,file);
});

const refundValues=(expectedRemainingCents:number,amountCents=2000)=>({kind:"counter" as const,paymentId:"p",amountCents,expectedRemainingCents,reason:"Left early",acknowledged:true as const});
const answer=(status:number,body:unknown)=>async()=>({status,body});
test("an uncertain refund keeps its original request even after the remaining amount refreshes",async()=>{
  let n=0;const id=()=>`request-${++n}`,first=beginAttempt(null,refundValues(5000),id);
  for(const lost of [async()=>{throw new TypeError("Failed to fetch");},answer(500,{error:"Unable to complete the staff request."}),answer(504,null),answer(200,null)]){
    const {result,pending}=await sendAttempt(first,lost);assert.equal(result.state,"uncertain");assert.deepEqual(beginAttempt(pending,refundValues(3000,1000),id).request,first.request);
  }
  assert.equal(n,1);
});
test("only a definite answer releases a refund attempt",async()=>{
  const attempt=beginAttempt(null,refundValues(5000),()=>"request-1"),uncertain={...attempt,uncertain:true};
  assert.deepEqual(await sendAttempt(uncertain,answer(200,{saved:true})),{result:{state:"saved"},pending:null});
  for(const status of [400,409])assert.equal((await sendAttempt(uncertain,answer(status,{error:"No"}))).pending,null);
  // Being signed out on a retry says nothing about the first try.
  for(const status of [401,403,404]){assert.equal((await sendAttempt(uncertain,answer(status,{error:"No"}))).result.state,"uncertain");assert.equal((await sendAttempt(attempt,answer(status,{error:"No"}))).result.state,"rejected");}
});
test("an unresolved refund survives closing the dialog, for that payment only",()=>{
  const items=new Map<string,string>(),store={getItem:(k:string)=>items.get(k)??null,setItem:(k:string,v:string)=>{items.set(k,v);},removeItem:(k:string)=>{items.delete(k);}},attempt=beginAttempt(null,refundValues(5000),()=>"request-1");
  saveAttempt("counter","p",attempt,store);assert.deepEqual(loadAttempt("counter","p",store),{...attempt,uncertain:true});assert.equal(loadAttempt("counter","other",store),null);assert.equal(loadAttempt("party","p",store),null);
  saveAttempt("counter","p",null,store);assert.equal(loadAttempt("counter","p",store),null);items.set("playflow:cash-refund:counter:p","{broken");assert.equal(loadAttempt("counter","p",store),null);
});
test("no report screen can build a payment file in the browser",()=>{
  for(const file of readdirSync("src/components",{recursive:true}).map(String).filter(f=>f.endsWith(".tsx")))assert.doesNotMatch(readFileSync(`src/components/${file}`,"utf8"),/toCsv/,file);
  assert.match(readFileSync("src/components/reports/DailySales.tsx","utf8"),/action=\{canExport\?/);assert.equal(hasPermission("FRONT_DESK","reports.export"),false);
});
