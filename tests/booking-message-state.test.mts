import assert from 'node:assert/strict';
import {test} from 'node:test';
import {obsoleteBookingMessage} from '../src/lib/communications/booking-state';
import {buildBookingEmail} from '../src/lib/communications/templates';
const now=new Date('2027-01-01'),start=new Date('2027-01-10');
const message=(kind:string,extra:any={})=>({kind,recipient:'parent@example.invalid',dedupeKey:`party:${kind}:${start.toISOString()}:parent@example.invalid`,bookingRevision:2,bookingStatus:"CONFIRMED",party:{status:'CONFIRMED',startTime:start,bookingRevision:2,primaryParent:{email:'parent@example.invalid'},confirmationExpiresAt:null},...extra});
test('cancellation messages remain deliverable after cancellation while earlier confirmations and reminders are obsolete',()=>{
 for(const kind of ['CANCELLATION','CONFIRMATION','REMINDER']){const m=message(kind);m.party.status='CANCELLED';assert.equal(obsoleteBookingMessage(m,now),kind!=='CANCELLATION');}
 const cancelled=message('CANCELLATION');cancelled.party.status='CANCELLED';cancelled.party.startTime=new Date('2026-12-01');assert.equal(obsoleteBookingMessage(cancelled,now),false);
});
test('restoring a party or making a newer change invalidates an old cancellation notice',()=>{
 assert.equal(obsoleteBookingMessage(message('CANCELLATION'),now),true);
 const m=message('CANCELLATION');m.party.status='CANCELLED';m.party.bookingRevision=3;assert.equal(obsoleteBookingMessage(m,now),true);
});
test('rescheduled pending holds can send their update without becoming confirmed; expired holds cannot',()=>{
 const m=message('RESCHEDULED');m.party.status='PENDING';m.bookingStatus='PENDING';assert.equal(obsoleteBookingMessage(m,now),false);m.party.confirmationExpiresAt=new Date('2026-12-01') as any;assert.equal(obsoleteBookingMessage(m,now),true);
});
test('contact, date and revision changes invalidate old reschedule notices',()=>{
 for(const change of [(m:any)=>m.party.bookingRevision++,(m:any)=>m.party.primaryParent.email='new@example.invalid',(m:any)=>m.party.startTime=new Date('2027-01-11')]){const m=message('RESCHEDULED');change(m);assert.equal(obsoleteBookingMessage(m,now),true);}
});
test('cancellation and pending-update designs cannot expose private host or guest invitation links',()=>{
 for(const [kind,status] of [['CANCELLATION','CANCELLED'],['RESCHEDULED','PENDING']] as const){
  const e=buildBookingEmail({kind,bookingStatus:status,brand:{name:'Venue'},title:'Party',date:'January 10',time:'Noon',timezone:'EST',deposit:'Recorded deposit',portalUrl:'https://app.example.invalid/parent',hostUrl:'https://app.example.invalid/private-host-secret',guestUrl:'https://app.example.invalid/guest-secret'});
  assert.ok(!e.presentation.html.includes('private-host-secret'));assert.ok(!e.text.includes('guest-secret'));
  assert.match(e.text,kind==='CANCELLATION'?/does not confirm a refund or credit/:/not confirmed/);
 }
});

test('a pending reschedule notice cannot say on hold after the deposit confirms the booking',()=>{
 const m=message('RESCHEDULED');m.bookingStatus='PENDING';assert.equal(obsoleteBookingMessage(m,now),true);
 m.bookingStatus='CONFIRMED';assert.equal(obsoleteBookingMessage(m,now),false);
});
