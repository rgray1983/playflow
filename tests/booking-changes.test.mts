import assert from 'node:assert/strict';
import {beforeEach,mock,test} from 'node:test';
let party:any,records:any[]=[],notices:any[]=[],retired:any[]=[],timeline:any[]=[],closures:any[]=[],otherParties:any[]=[],pending=false,checkedIn=0,agreement=true,failPrepare=false;
const staff={tenantId:'tenant',employeeId:'staff',name:'Manager',accessRole:'MANAGER'};
mock.module('../src/lib/communications/service.ts',{namedExports:{preparePartyMessages:async(...args:any[])=>{if(failPrepare)throw Error("outbox unavailable");notices.push(args);}}});
const {changeBooking,cancelParentHold,rescheduleBlockedReason}=await import('../src/lib/booking/changes');
const tx:any={
 $queryRaw:async(q:any)=>q.text.includes('FROM "ProviderCheckout"')&&pending?[{id:'pending-payment-or-refund'}]:[],
 tenant:{findUniqueOrThrow:async()=>({id:'tenant',timezone:'America/New_York',bookingSettings:{startTimes:['12:00','15:00'],daysOfWeek:[1,2,3,4,5,6,7],setupMinutes:30}})},
 family:{findFirst:async()=>({id:'family'})},eventPayment:{findFirst:async()=>null},waiver:{findFirst:async()=>agreement?{id:'signed-original',version:'original-v1'}:null},
 party:{findFirst:async({where}:any)=>where.id===party.id&&where.tenantId===party.tenantId?structuredClone(party):null,findMany:async()=>otherParties,update:async({where,data}:any)=>{assert.equal(where.tenantId,party.tenantId);const update={...data,bookingRevision:party.bookingRevision+data.bookingRevision.increment};Object.assign(party,update,{updatedAt:new Date(party.updatedAt.getTime()+1000)});return structuredClone(party);}},
 bookingClosure:{findMany:async()=>closures},partyGuest:{count:async()=>checkedIn},
 bookingMessage:{updateMany:async(q:any)=>{retired.push(q);return {count:1};}},
 bookingChange:{findUnique:async({where}:any)=>records.find(r=>r.tenantId===where.tenantId_requestId.tenantId&&r.requestId===where.tenantId_requestId.requestId),create:async({data}:any)=>{const row={id:`change-${records.length}`,...data};records.push(row);return row;}},
 eventTimelineItem:{create:async({data}:any)=>{timeline.push(data);return data;}},
};
const body=(extra:any={})=>({action:'reschedule',acknowledged:true,date:'2030-01-12',time:'12:00',reason:'Host requested a new date',requestId:'booking-change-123456',updatedAt:party.updatedAt.toISOString(),...extra});
beforeEach(()=>{records=[];notices=[];retired=[];timeline=[];closures=[];otherParties=[];pending=false;checkedIn=0;agreement=true;failPrepare=false;party={id:'party',tenantId:'tenant',familyId:'family',primaryParentId:'parent',title:'Party',status:'CONFIRMED',workflowStep:'CONFIRMED',bookingRevision:0,updatedAt:new Date('2026-01-01'),eventDate:new Date('2030-01-10'),startTime:new Date('2030-01-10T17:00Z'),endTime:new Date('2030-01-10T19:30Z'),setupStartsAt:new Date('2030-01-10T16:30Z'),confirmationExpiresAt:null,confirmedAt:new Date('2026-01-01'),depositStatus:'CARD_COLLECTED',depositAmount:100,balanceDue:250,pricingSnapshot:{total:350,addOn:'extra-time'},hostToken:'private-host',inviteToken:'guest-invite'};});
test('rescheduling retains original duration, pricing, deposit, balance and links with an immutable before/after audit',async()=>{
 const original=structuredClone(party);await changeBooking(tx,staff,'party',body());assert.equal(party.startTime.toISOString(),'2030-01-12T17:00:00.000Z');assert.equal(party.endTime.toISOString(),'2030-01-12T19:30:00.000Z');assert.equal(party.setupStartsAt.toISOString(),'2030-01-12T16:30:00.000Z');
 for(const key of ['pricingSnapshot','depositStatus','depositAmount','balanceDue','hostToken','inviteToken','confirmedAt'])assert.deepEqual(party[key],original[key]);
 assert.equal(records[0].fromSnapshot.startTime,original.startTime.toISOString());assert.equal(records[0].toSnapshot.startTime,party.startTime.toISOString());assert.equal(records[0].reason,'Host requested a new date');assert.equal(records[0].staffId,'staff');assert.equal(party.bookingRevision,1);
 assert.equal(notices.length,1);assert.equal(notices[0][3].change.kind,'RESCHEDULED');assert.equal(notices[0][3].change.revision,1);assert.ok(!JSON.stringify(notices[0][3]).includes('Host requested'));
 assert.equal(retired[0].where.tenantId,'tenant');assert.equal(retired[0].where.attemptedAt,null);assert.equal(retired[0].data.automationKey,null);assert.equal(timeline.length,1);
});
test('identical request replay cannot duplicate a booking change or notification',async()=>{
 const input=body();await changeBooking(tx,staff,'party',input);assert.equal((await changeBooking(tx,staff,'party',input)).replayed,true);assert.equal(records.length,1);assert.equal(notices.length,1);
 await assert.rejects(changeBooking(tx,staff,'party',{...input,reason:'Changed reason'}),(e:any)=>e.status===409);
});
test('stale details, foreign parties, unsupported money fields and unauthorized staff are rejected',async()=>{
 await assert.rejects(changeBooking(tx,staff,'party',body({updatedAt:'old'})),(e:any)=>e.status===409);
 await assert.rejects(changeBooking(tx,{...staff,tenantId:'other'},'party',body()),(e:any)=>e.status===404);
 await assert.rejects(changeBooking(tx,{...staff,accessRole:'PARTY_HOST'},'party',body()),(e:any)=>e.status===403);
 await assert.rejects(changeBooking(tx,staff,'party',body({balanceDue:0})),(e:any)=>e.status===400);assert.equal(records.length,0);
});
test('availability is rechecked on save against both new closures and other bookings',async()=>{
 closures=[{startTime:new Date('2030-01-12T16:45Z'),endTime:new Date('2030-01-12T17:00Z')}];await assert.rejects(changeBooking(tx,staff,'party',body()),(e:any)=>e.status===409);
 closures=[];otherParties=[{status:'CONFIRMED',confirmationExpiresAt:null,startTime:new Date('2030-01-12T17:00Z'),endTime:new Date('2030-01-12T19:00Z')}];await assert.rejects(changeBooking(tx,staff,'party',body()),(e:any)=>e.status===409);assert.equal(records.length,0);
});
test('live parties, expired holds, checked-in guests, pending payments/refunds and missing agreements block rescheduling',async()=>{
 for(const status of ['IN_PROGRESS','CLEANING_UP','COMPLETED','CANCELLED']){party.status=status;await assert.rejects(changeBooking(tx,staff,'party',body()),(e:any)=>e.status===409);}
 party.status='PENDING';party.workflowStep='AWAITING_DEPOSIT';party.confirmationExpiresAt=new Date('2020-01-01');await assert.rejects(changeBooking(tx,staff,'party',body()),(e:any)=>e.status===409&&/hold has expired/.test(e.message));
 party.status='CONFIRMED';party.workflowStep='CONFIRMED';party.confirmationExpiresAt=null;checkedIn=1;await assert.rejects(changeBooking(tx,staff,'party',body()),(e:any)=>e.status===409);checkedIn=0;pending=true;await assert.rejects(changeBooking(tx,staff,'party',body()),(e:any)=>e.status===409);pending=false;agreement=false;await assert.rejects(changeBooking(tx,staff,'party',body()),(e:any)=>e.status===409);assert.equal(records.length,0);
});
test('cancellation releases the booking without altering price or paid history or issuing a refund',async()=>{
 const input=body({action:'cancel'});delete input.date;delete input.time;await changeBooking(tx,staff,'party',input);
 assert.equal(party.status,'CANCELLED');assert.equal(party.depositAmount,100);assert.equal(party.balanceDue,250);assert.equal(records[0].kind,'CANCELLATION');assert.equal(notices[0][3].change.kind,'CANCELLATION');assert.match(timeline[0].body,/no refund or credit issued/i);
});
test('a parent can cancel only their own unpaid hold and the change is attributed to the parent',async()=>{
 party.status='PENDING';party.depositStatus='PENDING';const parent={id:'parent',familyId:'family',firstName:'Test',lastName:'Parent'};
 await assert.rejects(cancelParentHold(tx,'other',party,parent),(e:any)=>e.status===409);await assert.rejects(cancelParentHold(tx,'tenant',party,{...parent,id:'other'}),(e:any)=>e.status===409);
 await cancelParentHold(tx,'tenant',structuredClone(party),parent);assert.equal(records[0].actorKind,'PARENT');assert.equal(records[0].fromSnapshot.status,'PENDING');assert.equal(records[0].toSnapshot.status,'CANCELLED');assert.equal(notices[0][3].change.kind,'CANCELLATION');
});
test('an unpaid reschedule preserves its original hold expiry and remains unconfirmed',async()=>{
 party.status='PENDING';party.workflowStep='AWAITING_DEPOSIT';party.depositStatus='PENDING';party.confirmedAt=null;party.confirmationExpiresAt=new Date('2030-01-01');const expires=party.confirmationExpiresAt;
 await changeBooking(tx,staff,'party',body());assert.equal(party.status,'PENDING');assert.equal(party.confirmedAt,null);assert.deepEqual(party.confirmationExpiresAt,expires);assert.equal(records[0].wasConfirmed,false);
});
test('serialized competing edits cannot both move the same reviewed booking',async()=>{
 const input=body(),first=await changeBooking(tx,staff,'party',input);
 await assert.rejects(changeBooking(tx,staff,'party',{...input,requestId:'second-change-123456',date:'2030-01-13'}),(e:any)=>e.status===409);
 assert.equal(first.saved,true);assert.equal(records.length,1);assert.equal(notices.length,1);
});
test('notification-preparation failures propagate so the booking transaction can roll back all writes',async()=>{
 const before=structuredClone(party);failPrepare=true;
 // Emulate the route's transaction boundary and assert the core never swallows a persistence failure.
 try{await assert.rejects((async()=>{try{await changeBooking(tx,staff,'party',body());}catch(e){party=before;records=[];retired=[];timeline=[];throw e;}})(),/outbox unavailable/);assert.equal(party.startTime.toISOString(),'2030-01-10T17:00:00.000Z');assert.equal(records.length,0);assert.equal(notices.length,0);}finally{failPrepare=false;}
});
test('missing staff acknowledgment and paid parent holds cannot bypass cancellation review',async()=>{
 await assert.rejects(changeBooking(tx,staff,'party',body({acknowledged:false})),(e:any)=>e.status===400);
 party.status='PENDING';party.depositStatus='PENDING';const original=tx.eventPayment.findFirst;tx.eventPayment.findFirst=async()=>({id:'partial-deposit'});
 try{await assert.rejects(cancelParentHold(tx,'tenant',party,{id:'parent',familyId:'family',firstName:'Test',lastName:'Parent'}),(e:any)=>e.status===409);assert.equal(records.length,0);}finally{tx.eventPayment.findFirst=original;}
});

test('rescheduling explains an expired hold without blocking a confirmed party with an old hold deadline',()=>{
 const now=new Date('2029-01-01T12:00:00Z');party.status='PENDING';party.workflowStep='AWAITING_DEPOSIT';party.confirmationExpiresAt=new Date(now.getTime()+1);
 assert.equal(rescheduleBlockedReason(party,now),null);
 party.confirmationExpiresAt=new Date(now);assert.match(rescheduleBlockedReason(party,now)!,/hold has expired.*time has been released/);
 party.status='CONFIRMED';party.workflowStep='CONFIRMED';assert.equal(rescheduleBlockedReason(party,now),null);
 party.status='CANCELLED';assert.match(rescheduleBlockedReason(party,now)!,/unstarted pending or confirmed/);
});

test('rescheduling and cancellation accept optional notes while retaining automatic audit and acknowledgment',async()=>{
 const input=body();delete input.reason;await changeBooking(tx,staff,'party',input);
 assert.equal(records[0].reason,'');assert.equal(records[0].staffId,staff.employeeId);assert.ok(records[0].fromSnapshot.startTime);assert.equal(notices.length,1);
 const cancel=body({action:'cancel',reason:'   ',requestId:'cancel-without-notes-123456'});delete cancel.date;delete cancel.time;
 await changeBooking(tx,staff,'party',cancel);assert.equal(records[1].reason,'');assert.equal(party.status,'CANCELLED');assert.equal(party.balanceDue,250);assert.equal(notices[1][3].change.kind,'CANCELLATION');
 assert.ok(timeline.every(row=>!row.body.includes('. .')));
});
test('optional booking notes still reject invalid types and excessive length before any writes',async()=>{
 for(const reason of [123,{},[], 'x'.repeat(1001)])await assert.rejects(changeBooking(tx,staff,'party',body({reason})),(e:any)=>e.status===400);
 assert.equal(records.length,0);assert.equal(notices.length,0);assert.equal(party.bookingRevision,0);
});
