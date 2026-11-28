import assert from 'node:assert/strict';
import {beforeEach,mock,test} from 'node:test';
let prepared:any[]=[],updates:any[]=[],partyQuery:any,parties:any[]=[];
mock.module('../src/lib/communications/service.ts',{namedExports:{preparePartyMessages:async(...args:any[])=>{prepared.push(args);}}});
const {refreshParentReminders}=await import('../src/lib/communications/contact-reminders');
const tx:any={party:{findMany:async(q:any)=>{partyQuery=q;return parties;}},bookingMessage:{updateMany:async(q:any)=>{updates.push(q);return {count:1};}}};
beforeEach(()=>{prepared=[];updates=[];partyQuery=null;parties=[{id:'party-a'},{id:'party-b'}];});
test('contact corrections replace reminders only for the current business and hosting parent',async()=>{
 await refreshParentReminders(tx,'tenant','parent',' NEW@example.invalid ');
 assert.equal(partyQuery.where.tenantId,'tenant');assert.equal(partyQuery.where.primaryParentId,'parent');assert.ok(partyQuery.where.startTime.gt instanceof Date);assert.deepEqual(partyQuery.where.status.notIn,['CANCELLED','COMPLETED']);
 assert.equal(updates.length,2);assert.deepEqual(updates[0].where,{tenantId:'tenant',partyId:'party-a',kind:'REMINDER',status:{in:['DRAFT','QUEUED']},attemptedAt:null,attemptCount:0,recipient:{not:'new@example.invalid'}});
 assert.deepEqual(updates[0].data,{status:'CANCELLED',failureCode:'BOOKING_CHANGED',automationKey:null});
 assert.deepEqual(prepared.map(args=>args.slice(1)),[['tenant','party-a',{remindersOnly:true}],['tenant','party-b',{remindersOnly:true}]]);
});
test('removing an email retires old reminders without preparing undeliverable replacements',async()=>{
 await refreshParentReminders(tx,'tenant','parent',null);assert.equal(updates.length,2);assert.equal(updates[0].where.recipient.not,'');assert.equal(prepared.length,0);
});
test('a parent with no upcoming hosted parties does not change any messages',async()=>{
 parties=[];await refreshParentReminders(tx,'tenant','parent','new@example.invalid');assert.equal(updates.length,0);assert.equal(prepared.length,0);
});
