import {Temporal} from "@js-temporal/polyfill";
import {addDays,parseDay} from "./dates";

/** First instant of a business day. Some zones change clocks at midnight, so a day can start at 01:00. */
export function dayStart(day:string,timezone:string){
  parseDay(day);
  return new Date(Temporal.PlainDate.from(day).toZonedDateTime(timezone).epochMilliseconds);
}
export function dayRange(from:string,timezone:string,through=from){
  return {gte:dayStart(from,timezone),lt:dayStart(addDays(through,1),timezone)};
}
export function daysBetween(from:string,through:string){
  return Math.round((parseDay(through).getTime()-parseDay(from).getTime())/86400000)+1;
}
