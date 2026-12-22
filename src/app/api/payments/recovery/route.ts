import {NextResponse} from "next/server";
import {prisma} from "@/lib/prisma";
import {getStaffContext,withStaff} from "@/lib/auth/staff";
import {reverseManualPayment,manualPaymentReview} from "@/lib/payments/corrections";
import {recoverCheckout} from "@/lib/payments/recovery";
import {publicCheckout} from "@/lib/payments/square/checkout";
import {checkoutFailure} from "@/lib/payments/square/response";
async function get(request:Request){
 const actor=getStaffContext(),q=new URL(request.url).searchParams,mode=q.get("mode");
 if(q.has("paymentId")){try{return NextResponse.json(await manualPaymentReview(prisma,actor.tenantId,q.get("kind")??"",q.get("paymentId")??""));}catch(e){return checkoutFailure(e);}}
 if(mode!=="sandbox"&&mode!=="live")return NextResponse.json({error:"Choose Sandbox or Live."},{status:400});
 const partyId=q.get("partyId"),familyId=q.get("familyId"),where={tenantId:actor.tenantId,mode,...(partyId?{targetKeys:{has:`party:${partyId}`}}:familyId?{payload:{path:["familyId"],equals:familyId}}:{})};
 const items=await prisma.providerCheckout.findMany({where:{...where,status:{in:["PENDING","REVIEW","REFUNDED"]}},orderBy:{createdAt:"desc"},take:51,select:{id:true,status:true,channel:true,mode:true,amountCents:true,providerPaymentId:true,receiptUrl:true,failureCode:true,paymentReceivedAt:true,createdAt:true,targetKeys:true,refunds:{orderBy:{createdAt:"desc"},select:{id:true,status:true,amountCents:true,failureCode:true,attemptedAt:true,source:true}},recoveryEvents:{orderBy:{createdAt:"desc"},take:5,select:{staffName:true,action:true,afterStatus:true,note:true,createdAt:true}}}});
 return NextResponse.json({items:items.slice(0,50),hasMore:items.length>50});
}
async function post(request:Request){
 try{const body=await request.json();if(!body||typeof body!=="object"||Array.isArray(body))return NextResponse.json({error:"Invalid recovery request."},{status:400});const actor=getStaffContext();
  if(body.action==="reverse-entry"){const {action:_,...input}=body;void _;return NextResponse.json(await prisma.$transaction(tx=>reverseManualPayment(tx,actor,input),{timeout:20000}));}
  if(body.action!=="recover")return NextResponse.json({error:"Choose a recovery action."},{status:400});const {action:_,...input}=body;void _;return NextResponse.json(publicCheckout(await recoverCheckout(actor,input)));
 }catch(e){return checkoutFailure(e);}
}
export const GET = withStaff("payments.refund",get);
export const POST = withStaff("payments.refund",post);
