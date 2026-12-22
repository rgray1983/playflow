"use client";

import {useEffect, useState} from "react";
import SigningDialog from "@/components/forms/SigningDialog";
import {useStaffIdentity} from "@/components/StaffIdentity";
import {dollars} from "@/lib/counter/receipt";
import CashRefundDialog from "./CashRefundDialog";
import ManualCorrectionDialog from "./ManualCorrectionDialog";
import RefundDialog from "./RefundDialog";
import PaymentRecoveryPanel from "./PaymentRecoveryPanel";

type Payment = {
  cashRefunds: {id: string; amountCents: number; reason: string; staffName: string; refundedAt: string; voidedAt: string | null; voidReason: string | null}[];
  id: string;
  kind: "counter" | "party";
  amountCents: number;
  method: string;
  cash: boolean;
  providerMode: string | null;
  providerCheckoutId: string | null;
  reversalOfId: string | null;
  note?: string | null;
  collectedAt: string;
  staffName: string | null;
};
type Checkout = {
  id: string;
  mode: string;
  status: string;
  amountCents: number;
  createdAt: string;
  receiptUrl: string | null;
  refunds: {id: string; status: string; amountCents: number}[];
};
type Data = {manual: Payment[]; square: Checkout[]; hasMore: boolean};
type Props = {familyId?: string; partyId?: string; refreshKey?: string | number; onChanged: () => void};
const action = "rounded-lg border border-[#B7D4FF] bg-[#EEF5FF] px-4 py-3 text-sm font-semibold text-[#0B55C6] disabled:opacity-40";
const statusLabels: Record<string, string> = {
  PAID: "Payment received", PENDING: "In progress", REVIEW: "Needs review", REFUNDED: "Returned", FAILED: "Failed", COMPLETED: "Completed", REJECTED: "Not issued",
};

function PaymentHistoryContent({familyId, partyId, refreshKey, onChanged}: Props) {
  const identity = useStaffIdentity();
  const canManage = identity?.staff.permissions.includes("payments.refund");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [refund, setRefund] = useState("");
  const [correction, setCorrection] = useState<{kind: "counter" | "party"; paymentId: string} | null>(null);
  const [cashRefund, setCashRefund] = useState<{kind: "counter" | "party"; paymentId: string} | null>(null);
  const [mode, setMode] = useState("sandbox");
  useEffect(() => {
    const c = new AbortController();
    fetch(`/api/payments/history?${new URLSearchParams({...familyId ? {familyId} : {}, ...partyId ? {partyId} : {}})}`, {cache: "no-store", signal: c.signal})
      .then(async r => {const d = await r.json(); if (!r.ok) throw Error(d.error || "Unable to load payments."); if (!c.signal.aborted) {setData(d); setError("");}})
      .catch(e => {if (!c.signal.aborted) setError(e.message);});
    return () => c.abort();
  }, [familyId, partyId, refreshKey, revision]);
  function changed() {setRevision(n => n + 1); onChanged();}
  const date = (value: string) => new Date(value).toLocaleString("en-US", {timeZone: identity?.business.timezone ?? "America/New_York", dateStyle: "medium", timeStyle: "short"});
  const manual = data?.manual.filter(p => !p.providerMode && !p.providerCheckoutId) ?? [];
  const reversed = new Set(manual.map(p => p.reversalOfId).filter(Boolean));

  return <div className="space-y-5">
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error} <button className="underline" onClick={() => setRevision(n => n + 1)}>Try again</button></p>}
    {!data ? <p role="status">Loading payments…</p> : <>
      <section className="space-y-3" aria-label="Square payments">
        <div><h4 className="font-semibold">Square payments</h4><p className="mt-1 text-sm text-gray-600">Choose a payment to return money to its original card. The bill stays settled.</p></div>
        {familyId && !!data.square.length && <p className="text-sm text-gray-600">A Square payment can cover several family bills. Its refund applies to that whole payment.</p>}
        {data.square.map(c => {
          const completed = c.refunds.filter(r => r.status === "COMPLETED").reduce((sum, r) => sum + r.amountCents, 0);
          const held = c.refunds.filter(r => ["PENDING", "REVIEW"].includes(r.status)).reduce((sum, r) => sum + r.amountCents, 0);
          const refundLabel = held ? "Check refund" : completed >= c.amountCents ? "Refund details" : "Refund";
          return <article key={c.id} className="space-y-3 rounded-xl border bg-white p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><p className="text-lg font-semibold">{dollars(c.amountCents)} <span className="text-sm font-normal">· Square card</span></p><p className="mt-1 text-sm text-gray-600">{date(c.createdAt)}</p></div>
              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${c.mode === "sandbox" ? "bg-amber-100 text-amber-900" : "bg-gray-100 text-gray-700"}`}>{c.mode === "sandbox" ? "SANDBOX test" : "Live payment"}</span>
            </div>
            <p className="text-sm">{statusLabels[c.status] ?? c.status}{completed > 0 ? ` · ${dollars(completed)} refunded` : ""}{held > 0 ? ` · ${dollars(held)} refund in progress` : ""}</p>
            {c.refunds.some(r => ["FAILED", "REJECTED"].includes(r.status)) && <p className="text-sm text-amber-900">A previous refund was not completed. Open the refund details before returning more money.</p>}
            <div className="flex flex-wrap items-center gap-3">
              {canManage && ["PAID", "REVIEW", "REFUNDED"].includes(c.status) && <button className={action} onClick={() => setRefund(c.id)}>{refundLabel}</button>}
              {c.receiptUrl && <a href={c.receiptUrl} target="_blank" rel="noopener noreferrer" className="rounded-lg border px-4 py-3 text-sm font-semibold">View receipt</a>}
              {["PENDING", "REVIEW"].includes(c.status) && <span className="text-sm text-amber-900">Use “Resolve an unfinished payment” below before collecting again.</span>}
            </div>
          </article>;
        })}
        {!data.square.length && <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-600">No Square payments yet.</p>}
      </section>
      {!!manual.length && <section className="space-y-3" aria-label="Manually recorded payments">
        <div><h4 className="font-semibold">Other recorded payments</h4><p className="mt-1 text-sm text-gray-600">Return cash when you hand money back; the bill stays settled. Correct an entry only if it was recorded by mistake; that restores the amount due.</p></div>
        {manual.map(p => <article key={p.id} className="space-y-2 rounded-xl border bg-white p-4">
          <p className="font-semibold">{dollars(p.amountCents)} · {p.method}{p.reversalOfId ? " · entry correction" : reversed.has(p.id) ? " · corrected" : ""}</p>
          {p.note && <p className="text-sm">{p.note}</p>}
          <p className="text-sm text-gray-600">{p.staffName ?? "Venue"} · {date(p.collectedAt)}</p>
          {p.cashRefunds.map(r => <p key={r.id} className="text-sm">{r.voidedAt ? <span className="line-through">Cash returned: {dollars(r.amountCents)}</span> : <strong>Cash returned: {dollars(r.amountCents)}</strong>} · {date(r.refundedAt)} · {r.staffName}{r.reason ? ` · ${r.reason}` : ""}{r.voidedAt ? ` · Voided: ${r.voidReason}` : ""}</p>)}
          {canManage && p.amountCents > 0 && !p.reversalOfId && !reversed.has(p.id) && <div className="flex flex-wrap gap-3">
            {p.cash && <button className={action} onClick={() => setCashRefund({kind: p.kind, paymentId: p.id})}>{p.cashRefunds.some(r => !r.voidedAt) ? "Cash refunds" : "Return cash"}</button>}
            {!p.cashRefunds.some(r => !r.voidedAt) && <button className={action} onClick={() => setCorrection({kind: p.kind, paymentId: p.id})}>Correct entry</button>}
          </div>}
        </article>)}
      </section>}
      {!!data.manual.some(p => p.providerMode || p.providerCheckoutId) && <details className="rounded-xl border bg-white p-4"><summary className="cursor-pointer font-semibold">Square payment entry details</summary><p className="mt-3 text-sm text-gray-600">These are the original bill entries behind the Square payments above. They are not additional collections.</p><div className="mt-3 space-y-3">{data.manual.filter(p => p.providerMode || p.providerCheckoutId).map(p => <article key={p.id} className="border-t pt-3 text-sm"><p className="font-semibold">{dollars(p.amountCents)} · {p.method}{p.providerMode === "sandbox" ? " · SANDBOX test" : ""}</p><p>{p.staffName ?? "Venue"} · {date(p.collectedAt)}</p></article>)}</div></details>}
      {data.hasMore && <p className="text-sm">First 100 payments shown. Reports supports lookup by payment date; this view may omit older family bills.</p>}
    </>}
    {canManage && <details className="rounded-xl border bg-white p-4"><summary className="cursor-pointer py-1 font-semibold">Resolve an unfinished payment</summary><div className="mt-4 space-y-3">
      <p className="text-sm text-gray-600">Use this when a card payment was interrupted, the reader did not return a result, or a payment needs review.</p>
      <label className="block text-sm">Payment environment<select value={mode} onChange={e => setMode(e.target.value)} className="ml-3 rounded-lg border p-3"><option value="sandbox">Sandbox tests</option><option value="live">Live</option></select></label>
      <PaymentRecoveryPanel refreshKey={revision} mode={mode} familyId={familyId} partyId={partyId} onChanged={changed}/>
    </div></details>}
    {correction && <ManualCorrectionDialog {...correction} onClose={() => setCorrection(null)} onChanged={changed}/>}
    {cashRefund && <CashRefundDialog {...cashRefund} onClose={() => setCashRefund(null)} onChanged={changed}/>}
    {refund && <RefundDialog checkoutId={refund} onClose={() => setRefund("")} onChanged={changed}/>}
  </div>;
}

export function PaymentHistoryPanel(props: Props) {
  return <PaymentHistoryContent key={`${props.familyId ?? ""}:${props.partyId ?? ""}`} {...props}/>;
}

export default function PaymentHistoryDialog({onClose, ...props}: Props & {onClose: () => void}) {
  return <SigningDialog title="Payments & refunds" busy={false} onClose={onClose}><PaymentHistoryPanel {...props}/></SigningDialog>;
}
