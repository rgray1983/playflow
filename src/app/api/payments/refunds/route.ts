import {NextResponse} from "next/server";
import {getStaffContext,withStaff} from "@/lib/auth/staff";
import {prepareRefund,processRefund,cancelUnsubmittedRefund,syncSquareRefunds} from "@/lib/payments/refunds";
import {checkoutFailure} from "@/lib/payments/square/response";
import {prisma} from "@/lib/prisma";
import {normalizeCommerceSettings} from "@/lib/commerce-settings";
async function get(request:Request){
 const actor=getStaffContext(),id=new URL(request.url).searchParams.get("checkoutId");if(!id||id.length>100)return NextResponse.json({error:"Choose a checkout."},{status:400});
 const checkout=await prisma.providerCheckout.findFirst({where:{id,tenantId:actor.tenantId},select:{id:true,status:true,mode:true,channel:true,amountCents:true,createdAt:true,receiptUrl:true,refunds:{orderBy:{createdAt:"desc"},select:{id:true,requestId:true,protocolVersion:true,providerRefundId:true,status:true,amountCents:true,reason:true,staffName:true,source:true,failureCode:true,attemptedAt:true,createdAt:true,completedAt:true}}}});
 if(!checkout)return NextResponse.json({error:"Checkout not found."},{status:404});
 const rules=normalizeCommerceSettings(await prisma.commerceSettings.findUnique({where:{tenantId:actor.tenantId}})??{}).refundRules;
 return NextResponse.json({checkout:{...checkout,refunds:checkout.refunds.map(({protocolVersion,providerRefundId,...r})=>({...r,canCancel:protocolVersion===1&&!providerRefundId&&!r.attemptedAt}))},rules});
}
async function post(request:Request){try{
 const actor=getStaffContext(),b=await request.json();if(!b||typeof b!=="object"||Array.isArray(b))return NextResponse.json({error:"Invalid refund request."},{status:400});
 if(b.action==="sync"){if(typeof b.checkoutId!=="string"||!b.checkoutId||b.checkoutId.length>100)return NextResponse.json({error:"Choose a checkout."},{status:400});return NextResponse.json(await syncSquareRefunds(actor.tenantId,b.checkoutId,actor));}
 const id=b.action==="status"||b.action==="cancel-unsent"?b.id:(await prepareRefund(actor,b)).id;
 if(typeof id!=="string"||!id||id.length>100)return NextResponse.json({error:"Choose a refund."},{status:400});
 const r=b.action==="cancel-unsent"?await cancelUnsubmittedRefund(actor,id):await processRefund(actor,id);
 return NextResponse.json({id:r.id,status:r.status,amountCents:r.amountCents,mode:r.mode,failureCode:r.failureCode});
}catch(e){return checkoutFailure(e);}}
export const POST = withStaff("payments.refund",post);
export const GET = withStaff("payments.refund",get);
