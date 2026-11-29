import assert from 'node:assert/strict';
import {beforeEach,test} from 'node:test';
import {closureInterval,changeClosure} from '../src/lib/booking/closures';
import {reservationSlots,assertReservation} from '../src/lib/booking/service';
const staff={tenantId:'tenant',employeeId:'owner',name:'Owner',accessRole:'OWNER'},timezone='America/New_York';
let closures:any[]=[],conflict=false,queries:any[]=[];
const tenant={id:'tenant',timezone,bookingSettings:{startTimes:['09:00','12:00'],daysOfWeek:[1,2,3,4,5,6,7],setupMinutes:30,bufferMinutes:0}};
const tx:any={$queryRaw:async(q:any)=>{queries.push(q);return[];},tenant:{findUniqueOrThrow:async()=>tenant},party:{findFirst:async(q:any)=>{queries.push(q);return conflict?{id:'existing'}:null;},findMany:async()=>[]},bookingClosure:{
 findUnique:async({where}:any)=>closures.find(c=>c.tenantId===where.tenantId_requestId.tenantId&&c.requestId===where.tenantId_requestId.requestId),
 findFirst:async({where}:any)=>closures.find(c=>c.tenantId===where.tenantId&&(where.id?c.id===where.id:!c.removedAt&&c.startTime<where.startTime.lt&&c.endTime>where.endTime.gt)),
 findMany:async({where}:any)=>{queries.push(where);return closures.filter(c=>c.tenantId===where.tenantId&&!c.removedAt&&c.startTime<where.startTime.lt&&c.endTime>where.endTime.gt);},
 create:async({data}:any)=>{const c={id:`closure-${closures.length}`,removedAt:null,...data};closures.push(c);return c;},
 update:async({where,data}:any)=>Object.assign(closures.find(c=>c.id===where.id&&c.tenantId===where.tenantId),data),
}};
const body=(extra:any={})=>({action:'create',title:'Holiday',reason:'Venue maintenance',startDate:'2030-01-12',endDate:'2030-01-12',allDay:true,requestId:'closure-request-123456',...extra});
beforeEach(()=>{closures=[];queries=[];conflict=false;tenant.bookingSettings.bufferMinutes=0;});
test('full-day closures use local midnights across both daylight saving changes',()=>{
 const spring=closureInterval(body({startDate:'2027-03-14',endDate:'2027-03-14'}),timezone),fall=closureInterval(body({startDate:'2027-11-07',endDate:'2027-11-07'}),timezone);
 assert.equal((spring.endTime.getTime()-spring.startTime.getTime())/3600000,23);assert.equal((fall.endTime.getTime()-fall.startTime.getTime())/3600000,25);
 assert.equal(spring.startTime.toISOString(),'2027-03-14T05:00:00.000Z');
});
test('invalid or reversed dates, DST gaps and unbounded ranges cannot create closures',()=>{
 for(const extra of [{startDate:'bad'},{endDate:'2030-01-11'},{endDate:'2032-01-12'},{allDay:false,startDate:'2027-03-14',endDate:'2027-03-14',startTime:'02:30',endTime:'04:00'}])assert.throws(()=>closureInterval(body(extra),timezone));
});
test('manager creation is locked, scoped, replayable and cannot change a saved request',async()=>{
 const saved=await changeClosure(tx,staff,body());assert.equal(closures.length,1);assert.equal(closures[0].tenantId,'tenant');assert.match(queries[0].text,/FOR UPDATE/);
 assert.equal((await changeClosure(tx,staff,body())).replayed,true);await assert.rejects(changeClosure(tx,staff,body({title:'Different'})),(e:any)=>e.status===409);assert.equal(saved.id,closures[0].id);
 await assert.rejects(changeClosure(tx,{...staff,accessRole:'FRONT_DESK'},body({requestId:'other-request-123456'})),(e:any)=>e.status===403);
});
test('existing bookings prevent a closure without silently cancelling the booking',async()=>{
 conflict=true;await assert.rejects(changeClosure(tx,staff,body()),(e:any)=>e.status===409);assert.equal(closures.length,0);
 const query=queries.find(q=>q.where);assert.equal(query.where.tenantId,'tenant');assert.deepEqual(query.where.status.notIn,['CANCELLED','COMPLETED']);assert.ok(query.where.OR.some((v:any)=>v.confirmationExpiresAt?.gt instanceof Date));
});
test('closures block setup and turnaround, and adjacent boundaries remain bookable',async()=>{
 closures=[{tenantId:'tenant',startTime:new Date('2030-01-12T16:45Z'),endTime:new Date('2030-01-12T17:00Z')}];
 assert.equal((await reservationSlots(tx,tenant,'2030-01-12',120)).find(s=>s.time==='12:00')!.available,false);
 closures[0].endTime=new Date('2030-01-12T16:30Z');assert.equal((await reservationSlots(tx,tenant,'2030-01-12',120)).find(s=>s.time==='12:00')!.available,true);
 tenant.bookingSettings.bufferMinutes=15;assert.equal((await reservationSlots(tx,tenant,'2030-01-12',120)).find(s=>s.time==='12:00')!.available,false);
 closures[0].tenantId='foreign';assert.equal((await reservationSlots(tx,tenant,'2030-01-12',120)).find(s=>s.time==='12:00')!.available,true);
});
test('reopening preserves the audit record and cannot target another business',async()=>{
 await changeClosure(tx,staff,body());await assert.rejects(changeClosure(tx,{...staff,tenantId:'foreign'},{action:'remove',id:closures[0].id,reason:'Open again'}),(e:any)=>e.status===404);
 await changeClosure(tx,staff,{action:'remove',id:closures[0].id,reason:'Maintenance completed'});assert.equal(closures.length,1);assert.ok(closures[0].removedAt);assert.equal(closures[0].removalReason,'Maintenance completed');
 assert.equal((await reservationSlots(tx,tenant,'2030-01-12',120))[0].available,true);
});
test('confirmation or restoration cannot bypass a later closure',async()=>{
 closures=[{tenantId:'tenant',startTime:new Date('2030-01-12T16:00Z'),endTime:new Date('2030-01-12T20:00Z')}];
 await assert.rejects(assertReservation(tx,{id:'party',tenantId:'tenant',confirmedAt:new Date(),confirmationExpiresAt:null,startTime:new Date('2030-01-12T17:00Z'),endTime:new Date('2030-01-12T19:00Z'),setupStartsAt:new Date('2030-01-12T16:30Z')}),(e:any)=>e.status===409);
});

test('closure and reopening notes are optional while staff audit and title remain required',async()=>{
 const input=body();delete input.reason;await changeClosure(tx,staff,input);
 assert.equal(closures[0].reason,'');assert.equal(closures[0].staffId,staff.employeeId);assert.equal(closures[0].title,'Holiday');
 await changeClosure(tx,staff,{action:'remove',id:closures[0].id});assert.ok(closures[0].removedAt);assert.equal(closures[0].removedBy,staff.name);assert.equal(closures[0].removalReason,'');
 await assert.rejects(changeClosure(tx,staff,body({title:'',reason:'',requestId:'empty-title-123456'})),(e:any)=>e.status===400);
});
test('optional closure notes still reject invalid types and excessive length',async()=>{
 for(const reason of [123,{},[], 'x'.repeat(1001)])await assert.rejects(changeClosure(tx,staff,body({reason})),(e:any)=>e.status===400);
 assert.equal(closures.length,0);
});
