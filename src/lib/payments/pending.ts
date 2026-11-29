import {Prisma} from "@/generated/prisma/client";
import {FormError} from "@/lib/waivers/signing";
export type PaymentExecution={validateOnly?:boolean;collectedAt?:Date;providerCheckoutId?:string;sourceLabel?:string;sourceMode?:"sandbox"|"live"};
export async function assertNoPendingPayment(tx:Prisma.TransactionClient,tenantId:string,keys:string[],except?:string){
 const rows=await tx.$queryRaw<{id:string}[]>(Prisma.sql`SELECT c.id FROM "ProviderCheckout" c WHERE c."tenantId"=${tenantId} AND (c.status IN ('PENDING','REVIEW') OR EXISTS (SELECT 1 FROM "PaymentRefund" r WHERE r."checkoutId"=c.id AND r."tenantId"=${tenantId} AND r.status IN ('PENDING','REVIEW'))) AND c."targetKeys" && ARRAY[${Prisma.join(keys)}]::text[] AND c.id <> ${except??""} LIMIT 1`);
 if(rows.length)throw new FormError("A Square payment or refund is pending or needs review for this booking or bill. Check its status before continuing.",409);
}
