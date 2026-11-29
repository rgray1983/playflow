# Payment corrections and recovery

Launch item 3 is implemented for preview acceptance. The owner confirmed the first connected-Sandbox refund works. Remaining partial/full, receipt/report, correction and device acceptance are still pending; automated provider fixtures are not evidence that Square returned money.

## Owner decisions

Refunds return money while keeping the original bill settled. They do not reopen a balance, cancel a party, remove attendance or change membership access. A correction reverses a payment recorded by mistake, restoring its previously applied amount due. Neither action deletes the original payment. The owner explicitly selected this distinction.

Financial refunds use Commerce refund rules, including enabled/full/partial and the optional/required financial reason setting. Current refund/correction/recovery permissions remain owner/manager only. Booking-operation notes remain optional as accepted in item 2. A refund or entry correction requires an acknowledgment of its money effect. Store credit is unavailable and its control is disabled.

## Where to work

- **Reports → Sales & payments:** choose the collection date and Live/manual or Sandbox. Review Square receipts/refunds, correct a manual payment entry, or use Payment recovery. Recovery cases span dates in the selected environment.
- **Party manager → Payments & refunds:** the existing Payments tab now contains the shared payment cards directly. Each Square payment has a Refund / Check refund / Refund details button, its returned amount and a receipt link. Header and balance-area actions open the same tab; there is no separate history popup to discover.
- **Family details header / Family sales → Payments & refunds:** the same payment cards and review dialogs for family counter bills. Staff Square history also has a direct refund action instead of sending the user to Reports. Counter history is limited to 100 entries, 100 checkouts and the first 1,000 family bills; Reports can be used by date for older records.
- Counter printable receipts and parent party-payment history include saved refund status/amount and distinguish entry corrections from money returned. A grouped Square checkout can cover several family bills; its refund is labelled as a whole-checkout amount, not attributed in full to each bill.

## Discoverability refinement after owner testing

On November 29 the owner confirmed the initial Sandbox refund works, but needed instructions to find it. Refunds and manual corrections are now available beside payments in the Party's existing Payments & refunds tab, from the Family header and from Family sales. Square cards lead with amount/date, Sandbox/Live label, refunded/in-progress amount and a direct Refund action. The refund dialog has a full-remaining amount shortcut, an amount-specific confirmation button, plain-language status, and separate optional provider-history tools. Unfinished-payment recovery remains available under a clearly labelled disclosure. Financial services, permissions and schema are unchanged in this refinement. The interface update still needs owner acceptance; no browser/device visual acceptance is claimed by automated checks.

## Square refunds

New requests reserve their amount under the business lock, bind the original environment and require owner/manager authorization. Only one refund can be pending/review for a checkout at a time. Completed and uncertain refunds reserve money against the original amount. Commerce rules apply to new requests; checking an already submitted request remains possible when new refunds are disabled.

The original Square payment is retrieved and verified against the server checkout, seller authorization, original location, USD amount, card source and reference. Each POST uses the durable refund ID as its Square idempotency key. A timeout retains that request and its original amount/reason; retry never substitutes a new key. A known provider refund ID is retrieved instead of posted again. The app distinguishes PENDING, COMPLETED, FAILED, REJECTED and identity REVIEW. A failed Square refund blocks another provider refund for that payment; alternate reimbursement must be reviewed with Square and recorded through the venue's external accounting process rather than claimed as money returned in PlayFlow.

Only a request created by this version, with no submission attempt and no provider refund ID, may be cancelled locally. Older requests default to protocol version 0 and are treated as potentially submitted. A response lost under the previous implementation cannot be cleared as an unsubmitted request.

**Reconcile Square refund history** retrieves the original payment and its refund IDs. Verified refunds made directly in Square import once, with their source and importing actor recorded; this action does not move money. An original uncertain refund must be retried before unmatched external refunds are imported, preventing duplicate local allocation of its provider refund. Signed refund.created/refund.updated notifications use the same retrieval/verification. Provider webhook setup/delivery remains a launch check; authenticated status checks work independently.

Refunds leave original collection amounts/bill status intact. Verified legacy payments may receive an exact checkout-reference link for receipt visibility: tenant, environment, original request ID, allocation amount and target must all match. This enriches metadata, not money, dates or pricing.

## Incorrect manual payment entries

The manager reviews the current balance and original entry, provides a financial correction reason and acknowledges that no actual funds are being returned. The transaction creates a negative entry linked uniquely to the original, records the actor and before/after balance, and reopens the bill. Replaying the same request cannot reverse twice. Stale balances, another business's records, pending payments/refunds, provider-linked entries and reversing a reversal are rejected.

A counter membership whose paid entry is reversed is payment-suspended and PAUSED, after active visits are checked out. Repayment preserves its original term, expiry, visit usage and credit adjustments. It resumes only a payment-suspended membership; a cancelled, independently paused or expired term is not granted a new term. Existing visits remain recorded.

Party reversals use the original saved balance allocation; the party status, reserved time, legal documents and attendance stay intact. Affected deposit eligibility is recalculated without guessing away an unrelated paid deposit. Older deposits without a saved allocation require historical financial review instead of inferring today's deposit settings. Corrected completed-party balances remain visible in Reports; cancelled balances remain historical. Subsequent correct payments use the existing collection workflow.

## Pending and review Square payments

Cashiers can retry a pending card request using its original idempotency key. Managers can retrieve and verify the original online Square payment ID, including recovering a lost reader callback. Reader verification requires the exact server-generated note/state, original amount, location and CARD tender. A checkbox, arbitrary receipt, wrong seller or mismatched payment cannot mark a bill paid.

Matching completed money is allocated to its original bills once using the original collection date and original cashier; manager recovery is recorded separately. Changed/expired bookings retain verified funds as REVIEW. Managers can return those funds through the same refund dialog. A full completed return changes an unallocated case to REFUNDED without creating a paid bill; a partial return leaves it in review. Delayed payment notifications cannot reopen a fully returned case.

Unknown/offline reader attempts remain blocked until Square supplies verifiable online details; this release does not add a manual 'mark paid' or 'assume failed' bypass. Physical iPad/Reader, offline/cancellation behavior and Live account acceptance remain items 8/11. Token/seller/location/environment changes are blocked while payments or refunds are unresolved.

## Reporting and verification

Original collections, negative entry corrections, completed refunds and verified unallocated Square funds have separate meanings. Reversals reduce recorded collections on their correction date. Completed refunds are subtracted once, on their completion date. Received unallocated funds count as collections until they post to their original ledger or are returned, so an unallocated full return nets to zero. This is not a Square bank-deposit/fee settlement report; daily cash closeout remains item 4.

Validation: 553 tests pass, including exact provider identity/currency/amount/source, unknown responses, idempotent recovery, pending refund reservations, legacy uncertainty, correction permissions/ownership, immutable original amounts, membership term preservation and reporting without double-counting. Changed-source lint passes. Production build passes. Use the configured test-branch preview for connected-account acceptance; owner Sandbox testing remains pending.

Migration `202611290001_payment_recovery` is applied once to the original development database: 17 added columns, the recovery audit table, restrictive references, supporting indexes and atomic check-constraint replacements. Positive ordinary counter payments remain required; only a linked manual reversal can be negative. There is no `_prisma_migrations` registry in this existing database; do not replay historical migrations. No business payment/refund was initiated or original monetary amount changed by the agent.

## Owner acceptance before marking item 3 complete

1. On a development-only party with an existing Square Sandbox payment, open Payments & refunds → Refund on that payment. Return a small part (for example $1), verify its status against Square, then return the remaining amount. Check original paid/deposit values and booking balance stayed intact, and Reports/receipts show the refunds once.
2. Reload during a pending/uncertain refund and use Check / retry original refund. Confirm no second request is created. Resolve the same request rather than changing its amount or starting another.
3. Record a test cash payment on a test counter bill, reverse it as a manager, then record the correct entry. Check the original, linked negative correction and new payment remain visible, with the correct due amount. Front desk cannot reverse/refund.
4. Repeat on a development membership. Check access pauses while its corrected bill is unpaid, and repayment preserves its original dates/used visits.
5. Review recovery cases. A wrong Square payment ID must be rejected; an unresolved/expired booking must not become paid merely by acknowledgment. Real lost-reader/offline acceptance requires the later hardware checks.
6. Test a completed-party payment correction and its outstanding balance/report; review historical cancelled amounts separately. No actual Live charge or refund is part of this preview acceptance.
