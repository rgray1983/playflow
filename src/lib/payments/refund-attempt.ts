/**
 * Keeps one cash refund attempt intact until its outcome is known.
 * If the refund is saved but the response is lost, a refreshed remaining amount must not turn
 * the retry into a second refund. The original request is therefore resent unchanged.
 */
export type RefundRequest={kind:"counter"|"party";paymentId:string;amountCents:number;expectedRemainingCents:number;reason:string;acknowledged:true;requestId:string};
export type RefundAttempt={request:RefundRequest;uncertain:boolean};
export type RefundResult={state:"saved"}|{state:"rejected"|"uncertain";message:string};
type Response={status:number;body:unknown};

/** An unresolved attempt always wins over newly entered values. */
export function beginAttempt(pending:RefundAttempt|null,values:Omit<RefundRequest,"requestId">,newId:()=>string):RefundAttempt{
  return pending?.uncertain?pending:{request:{...values,requestId:newId()},uncertain:false};
}
export async function sendAttempt(attempt:RefundAttempt,post:(request:RefundRequest)=>Promise<Response>):Promise<{result:RefundResult;pending:RefundAttempt|null}>{
  const unknown=(message:string)=>({result:{state:"uncertain" as const,message},pending:{...attempt,uncertain:true}});
  let response:Response;
  try{response=await post(attempt.request);}
  catch{return unknown("The connection dropped before PlayFlow confirmed this refund. It may already be saved.");}
  const body=(response.body&&typeof response.body==="object"?response.body:{}) as {saved?:unknown;error?:unknown};
  if(response.status>=200&&response.status<300&&body.saved===true)return {result:{state:"saved"},pending:null};
  const message=typeof body.error==="string"?body.error:"PlayFlow could not confirm this refund. It may already be saved.";
  // The refund service looks for the original request before it answers 400 or 409, so these prove it was not saved.
  // Sign-in and permission errors prove that only for a first try: they say nothing about an earlier lost response.
  const refused=response.status===400||response.status===409||!attempt.uncertain&&[401,403,404].includes(response.status);
  return refused&&typeof body.error==="string"?{result:{state:"rejected",message},pending:null}:unknown(message);
}

type Store=Pick<Storage,"getItem"|"setItem"|"removeItem">;
const storageKey=(kind:string,paymentId:string)=>`playflow:cash-refund:${kind}:${paymentId}`;
const sessionStore=():Store|null=>{try{return typeof window==="undefined"?null:window.sessionStorage;}catch{return null;}};
/** Closing the dialog or reloading the page must not forget an unresolved refund. */
export function saveAttempt(kind:string,paymentId:string,attempt:RefundAttempt|null,store=sessionStore()){
  try{if(attempt)store?.setItem(storageKey(kind,paymentId),JSON.stringify(attempt));else store?.removeItem(storageKey(kind,paymentId));}catch{/* The open dialog still holds the attempt. */}
}
export function loadAttempt(kind:string,paymentId:string,store=sessionStore()):RefundAttempt|null{
  try{
    const saved=JSON.parse(store?.getItem(storageKey(kind,paymentId))??"null") as RefundAttempt|null,request=saved?.request;
    // Anything still stored was sent without a confirmed answer.
    return request&&request.kind===kind&&request.paymentId===paymentId&&typeof request.requestId==="string"&&Number.isSafeInteger(request.amountCents)?{request,uncertain:true}:null;
  }catch{return null;}
}
