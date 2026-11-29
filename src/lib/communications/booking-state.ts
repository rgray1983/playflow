type PartyState={status:string;startTime:Date;confirmationExpiresAt?:Date|null;bookingRevision?:number;primaryParent?:{email:string|null}|null};
type MessageState={kind:string;recipient:string;dedupeKey:string;bookingRevision?:number|null;bookingStatus?:string|null;party:PartyState};
export function obsoleteBookingMessage(m:MessageState,now:Date){
 const p=m.party;
 if(p.primaryParent?.email?.trim().toLowerCase()!==m.recipient)return true;
 if(m.kind==="CANCELLATION")return p.status!=="CANCELLED"||m.bookingRevision!==(p.bookingRevision??0);
 if(["CANCELLED","COMPLETED"].includes(p.status)||p.startTime<=now||!m.dedupeKey.includes(p.startTime.toISOString()))return true;
 if(m.kind==="RESCHEDULED")return m.bookingRevision!==(p.bookingRevision??0)||!["PENDING","CONFIRMED"].includes(m.bookingStatus??"")||m.bookingStatus==="PENDING"&&p.status!=="PENDING"||(p.status==="PENDING"&&!!p.confirmationExpiresAt&&p.confirmationExpiresAt<=now);
 return m.kind==="HOLD"?(p.status!=="PENDING"||!!p.confirmationExpiresAt&&p.confirmationExpiresAt<=now):p.status==="PENDING";
}
