import assert from 'node:assert/strict';
import {beforeEach,mock,test} from 'node:test';
let party:any,blocked=false,agreement=true,prepared=0;
const tx:any={$queryRaw:async(q:any)=>q.text.includes('FROM "ProviderCheckout"')&&blocked?[{id:'refund-review'}]:[],family:{findFirst:async()=>({id:'family'})},tenant:{findUniqueOrThrow:async()=>({bookingSettings:{}})},bookingClosure:{findFirst:async()=>null},waiver:{findFirst:async()=>agreement?{id:'signed'}:null},party:{findUnique:async()=>structuredClone(party),findUniqueOrThrow:async()=>structuredClone(party),findFirst:async()=>null,update:async({data}:any)=>{Object.assign(party,data);return structuredClone(party);}},eventTimelineItem:{create:async()=>({})}};
const db:any={...tx,$transaction:async(fn:any)=>fn(tx)};
mock.module('../src/lib/prisma.ts',{namedExports:{prisma:db}});
mock.module('../src/lib/auth/staff.ts',{namedExports:{withStaff:(_p:any,fn:any)=>fn,getStaffContext:()=>({tenantId:'tenant',employeeId:'staff',name:'Manager'})}});
mock.module('../src/lib/communications/service.ts',{namedExports:{preparePartyMessages:async()=>{prepared++;}}});
const {POST}=await import('../src/app/api/events/[eventId]/uncancel/route');
const post=()=>POST(new Request('https://app.example.invalid/api/restore',{method:'POST'}),{params:Promise.resolve({eventId:'party'})});
beforeEach(()=>{blocked=false;agreement=true;prepared=0;party={id:'party',tenantId:'tenant',familyId:'family',status:'CANCELLED',workflowStep:'CANCELLED',confirmedAt:new Date(),confirmationExpiresAt:null,depositAmount:100,depositStatus:'CARD_COLLECTED',startTime:new Date('2030-01-01'),endTime:new Date('2030-01-02')};});
test('restoring a confirmed party resets its cancelled workflow and schedules its future reminder',async()=>{
 assert.equal((await post()).status,200);assert.equal(party.status,'CONFIRMED');assert.equal(party.workflowStep,'CONFIRMED');assert.equal(prepared,1);
});
test('restoration rejects pending money review and missing deposit or rental evidence',async()=>{
 blocked=true;assert.equal((await post()).status,409);blocked=false;party.depositStatus='PENDING';assert.equal((await post()).status,409);party.depositStatus='CARD_COLLECTED';agreement=false;assert.equal((await post()).status,409);assert.equal(party.status,'CANCELLED');assert.equal(prepared,0);
});
test('restoring an unexpired unpaid hold returns it to awaiting-deposit status',async()=>{
 party.confirmedAt=null;party.confirmationExpiresAt=new Date('2030-01-01');assert.equal((await post()).status,200);assert.equal(party.status,'PENDING');assert.equal(party.workflowStep,'AWAITING_DEPOSIT');
});
