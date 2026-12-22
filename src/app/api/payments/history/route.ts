import {NextResponse} from "next/server";
import {getStaffContext,withStaff} from "@/lib/auth/staff";
import {prisma} from "@/lib/prisma";
async function get(request:Request){
 const tenantId=getStaffContext().tenantId,q=new URL(request.url).searchParams,partyId=q.get("partyId"),familyId=q.get("familyId");
 if((!partyId&&!familyId)||partyId&&familyId||(partyId?.length??0)>100||(familyId?.length??0)>100)return NextResponse.json({error:"Choose a party or family."},{status:400});
 const manual=partyId?await prisma.eventPayment.findMany({where:{tenantId,partyId},orderBy:{collectedAt:"desc"},take:101,select:{id:true,amount:true,method:true,providerMode:true,providerCheckoutId:true,reversalOfId:true,cashRefunds:{orderBy:{refundedAt:"desc"},select:{id:true,amountCents:true,reason:true,staffName:true,refundedAt:true,voidedAt:true,voidReason:true}},notes:true,collectedAt:true,staffName:true}}):await prisma.counterPayment.findMany({where:{tenantId,sale:{tenantId,familyId:familyId!}},orderBy:{collectedAt:"desc"},take:101,select:{id:true,amountCents:true,method:true,methodLabel:true,providerMode:true,providerCheckoutId:true,reversalOfId:true,cashRefunds:{orderBy:{refundedAt:"desc"},select:{id:true,amountCents:true,reason:true,staffName:true,refundedAt:true,voidedAt:true,voidReason:true}},notes:true,collectedAt:true,staffName:true}});
 const sales=familyId?await prisma.counterSale.findMany({where:{tenantId,familyId},select:{id:true},take:1000}):[];
 const keys=partyId?[`party:${partyId}`]:sales.map(s=>`sale:${s.id}`);
 const square=keys.length?await prisma.providerCheckout.findMany({where:{tenantId,targetKeys:{hasSome:keys}},orderBy:{createdAt:"desc"},take:101,select:{id:true,status:true,mode:true,amountCents:true,channel:true,receiptUrl:true,createdAt:true,refunds:{select:{id:true,status:true,amountCents:true}}}}):[];
 return NextResponse.json({manual:manual.slice(0,100).map(p=>({id:p.id,kind:partyId?"party":"counter",amountCents:"amount"in p?Math.round(Number(p.amount)*100):p.amountCents,method:"methodLabel"in p?p.methodLabel:p.method,cash:p.method.toLowerCase()==="cash",providerMode:p.providerMode,providerCheckoutId:p.providerCheckoutId,reversalOfId:p.reversalOfId,note:p.reversalOfId?p.notes:null,cashRefunds:p.cashRefunds,collectedAt:p.collectedAt,staffName:p.staffName})),square:square.slice(0,100),hasMore:manual.length>100||square.length>100||sales.length===1000});
}
export const GET = withStaff("payments.write",get);
