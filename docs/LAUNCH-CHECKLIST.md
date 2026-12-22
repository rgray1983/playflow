# PlayFlow launch checklist

Agreed with Richie on October 27, 2026. This is the ordered checklist for the first release. Palmetto Playhouse is the first business; PlayFlow remains a multi-business SaaS. Finish the operating workflows, give the app a premium design pass, verify it ourselves, then invite Richie's sister to trial it.

Only the current item is active. Record implementation, verification and remaining external activation separately. A passing automated test is not proof of hardware, inbox delivery or an unattended scheduler run.

## 1. Finish email automation — COMPLETE FOR PREVIEW TESTING

- [x] Verified shared sending domain and test delivery to extngraphics@gmail.com (owner-confirmed).
- [x] Branded hold, confirmation and reminder emails, plain-text fallback and separate private/shareable links.
- [x] Per-business wording editor, live preview, defaults and frozen message snapshots.
- [x] Test-recipient controls and retry/deduplication guards. Owner enabled automatic eligibility for saved contacts within each business on October 27; parent-by-parent inbox approval is not required.
- [x] Authenticated no-send scheduler configuration check and controlled processor failure response.
- [x] Choose and configure Vercel durable per-message jobs for the active preview, with scoped claims, durable wakeups and retries.
- [x] Observe the hosted one-minute timer check and an actual unattended reminder delivery (November 27 owner inbox acceptance and database/provider records).
- [x] Per-business reply-inbox verification, frozen Reply-To headers and live-delivery gate.
- [x] Signed provider event processing, duplicate/out-of-order protection, delivery states, suppression and staff alerts.
- [x] Scheduled processor success/failure timestamps and visible activation status.
- [x] Automated expiration, cancellation, changed-recipient, lost-response and immutable-retry checks.
- [x] Verify Palmetto’s chosen reply inbox (current database state confirmed).
- [x] Confirm that Reply on a newly received message targets the business inbox (owner-confirmed).
- [x] Confirm a sent reply actually arrives in the business inbox (owner sent and received the reply).
- [x] Register the Resend webhook and preview signing secret with the owner-approved project access key; verify signed callbacks, rejected bad signatures and staff authentication.
- [x] Observe real provider delivery outcomes from newly sent holds, confirmations and an unattended reminder.
- [x] Cancel a confirmed test booking before its reminder: owner observed no email; worker retired it as BOOKING_CHANGED with zero attempts/provider events.
- [x] Correct a hosting parent's contact email before a reminder: worker retired the old-address reminder as BOOKING_CHANGED with zero attempts/provider events.
- [x] Accept the corrected-address replacement reminder in the owner's alternate inbox after the contact-edit fix (owner receipt and DELIVERED, one attempt; original address remained cancelled with zero attempts).
- [x] Complete inbox acceptance for expired holds: owner saw Hold expired with no additional emails; database confirms no payment, no confirmation, and no confirmation/reminder messages.

Implementation validation: 463 automated tests, changed-source lint and the production build pass. Owner-created bookings and explicit short reminder tests supplied the real inbox acceptance; these observations are recorded separately from automated tests.

Done when booking notifications and reminders reach the approved inbox reliably without staff activity, replies go to the correct business, and delivery failures are visible. Change/cancellation message types are completed with item 2.

Scheduling choice: Vercel durable workflows are configured for the active preview. A worker sleeps until its message is due and rechecks booking state before each attempt; this avoids promoting the app simply to enable production-only native Cron. The hosted one-minute check passed, and an unattended reminder arrived about five seconds after its shortened test schedule. A one-minute no-email timer check and scheduling recovery controls are in Communications settings.

Provider activation: Richie explicitly approved a dedicated Vercel project access key in Resend’s private webhook URL. The active preview callback is enabled for sent/delivered/delayed/failed/bounced/suppressed/complained events; its signing secret is stored as a sensitive branch-preview variable. Runtime checks returned 200 for a valid signed connection packet, 403 for unsigned/tampered packets, and 401/SIGN_IN_REQUIRED for staff settings with only the outer access key. Actual provider delivery callbacks now match owner-received booking emails and the unattended reminder. The earlier unapproved key was revoked; the newly approved dedicated key remains active for this integration.

Contact correction found during acceptance: the old address was protected, but staff contact edits did not prepare a replacement reminder. Staff email corrections now retire unattempted reminders to the old address and prepare eligible future reminders for the corrected contact in the same audited transaction. No confirmation is resent. Normal reminder timing, deposit/agreement gates, test-recipient policy, verified reply requirements and suppression remain in effect. A reminder cancelled only because of a prior contact change can be reused when returning to that address only if it has zero attempts; sent/attempted/manual cancellations remain closed. The owner repeated the contact edit after deployment. A replacement for the corrected address was created automatically, then delivered once during a shortened unattended reminder test. Its signed sent/delivered callbacks match the owner's inbox receipt; the old-address reminder remains cancelled with zero attempts.

Email acceptance completed November 27: the owner sent a real reply and received it in the business inbox. A fresh signed booking was left unpaid and its test hold deadline shortened. After that deadline, the parent portal showed Hold expired with no deposit checkout; the database retained an unconfirmed unpaid booking with one delivered hold and zero confirmation/reminder messages. No additional email reached the owner. Item 1 is complete for the current preview; production activation, permanent URLs and live-recipient launch controls remain item 11.

## 2. Finish booking changes and cancellation rules — COMPLETE FOR PREVIEW TESTING

- [x] Manager-owned full-day/timed closures with timezone/DST handling, overlap rejection and retained reopening history.
- [x] Rescheduling with current availability/setup/turnaround checks, stale-request protection, automatic before/after audit and retained price/payments/documents/links.
- [x] Cancellation review releases time, preserves history, labels old balances historical and never automatically refunds or credits money.
- [x] Editable reschedule/cancellation notices, revision/state guards and retirement of obsolete unattempted messages.
- [x] Automated closeout guards for balances, checked-in guests and pending payments/refunds.
- [x] Owner confirmed closures, rescheduling and cancellation controls work in the preview.
- [x] Owner confirmed receipt of both new email types. The reschedule email was found in Spam; provider delivery and actual receipt are confirmed.
- [x] Written staff notes are optional for closure creation/reopening, rescheduling and cancellation. Automatic actor/time/change history and cancellation acknowledgment remain required.

Owner preview acceptance recorded November 28. Database evidence matched the confirmed-party reschedule, the retired old reminder, its replacement at the new time, and cancellation of the old unpaid hold. No manual live-money/refund/hardware or closeout acceptance is claimed here; those remain in items 3, 4 and 11. Inbox placement remains part of launch email review.

Validation: 504 automated tests, changed-source lint and production build pass. The additive migration is applied to the original development database. No customer booking/payment was modified or actual email sent by the agent. See [BOOKING-CHANGES.md](BOOKING-CHANGES.md).

## 3. Finish payment corrections and recovery — MERGED DECEMBER 22, 2026

The owner merged PR #4 on December 22. The unticked owner checks below were not individually reported when it was merged, so they stay open for the release checks in item 8.

- [x] Implement shared Square partial/full refund review with durable reservation/idempotency, original source verification and Commerce rules.
- [x] Implement owner/manager correction of incorrectly recorded manual payments using retained original records and linked reversals.
- [x] Implement audited rechecking of pending/review payments, lost online reader-reference verification and full return of unallocated received funds.
- [x] Expose explicit effects on booking balances, counter receipts, reports and membership access/term history.
- [x] Safeguard old uncertain refunds; import verified Square refund history without duplicate allocation or another money movement.
- [x] Owner confirmed the first connected-Sandbox refund works; surfaced direct actions in the Party Payments & refunds tab and Family records after discoverability feedback.
- [ ] Owner acceptance of the refined interface, remaining/full refund and receipt/report reconciliation.
- [ ] Owner manual correction, repayment and membership suspension/term-preservation acceptance.
- [ ] Owner unresolved-payment review/permission acceptance. Physical reader, offline/cancellation and Live checks stay in items 8/11.

The owner selected: refunds keep original bills settled; reversing an entry recorded by mistake restores its amount due. Booking-operation notes remain optional; financial actions use their own policy/acknowledgment. Automated validation: 553 tests and changed-source lint pass. The additive payment-recovery migration is applied to the original database. Production build passes. Use the configured test-branch preview for the remaining owner Sandbox acceptance. See [PAYMENT-RECOVERY.md](PAYMENT-RECOVERY.md).

Done when a cashier's mistake, a cancellation or a lost provider response has a clear, safe recovery path. Item 3 is not complete until owner preview acceptance; direct external reimbursements after a failed Square refund and physical offline-reader proof require the documented external/provider process.

## 4. Finish daily closeout and useful reports — IN PROGRESS / DRAFT PR REVIEW

- [x] Implement cash reconciliation/closeout, linked cash refunds and payment-method totals.
- [x] Implement one shared calculation for collections, refunds and outstanding balances.
- [x] Implement attendance/membership reports and exports with clear limits.
- [x] Reconcile mixed admissions, snacks, memberships and party payments with synthetic data, without counting deposits twice.
- [x] Apply the additive migration to the original development database (owner approved; applied once on December 22, 2026, with existing payment, sale, party and membership records verified unchanged).
- [ ] Owner acceptance on the configured testing preview, including a closeout on the front-desk iPad.

See [DAILY-CLOSEOUT.md](DAILY-CLOSEOUT.md).

## 5. Finish the everyday staff and parent workflows — QUEUED

- [ ] Full family/guardian assistance, membership management and party operations review.
- [ ] Parent booking, rental agreement, guest RSVP/waiver and saved-document/history review.
- [ ] Verify sign-in, email verification, password recovery and staff permissions.
- [ ] Refine dashboard priorities and action links from realistic front-desk scenarios.
- [ ] Remove misleading/dead controls and resolve workflow inconsistencies.

## 6. Prepare the Wix migration and switch-over — QUEUED

- [ ] Inspect actual exports and map families, children, forms, bookings and history.
- [ ] Build an idempotent importer with original source IDs, duplicate review and reconciliation.
- [ ] Preserve original signature/text/timestamp evidence rather than manufacturing new consent.
- [ ] Dry-run on reviewed data and prepare the Wix-to-PlayFlow booking/portal links.

Do not import real records or redirect real customers until the pilot and reconciliation are accepted. Final import happens with item 11. Replacing the entire Wix website remains a separate later decision.

## 7. Give PlayFlow its premium facelift — QUEUED

This happens BEFORE the sister's trial.

- [ ] Cohesive typography, colors, spacing, navigation and component states.
- [ ] Clear hierarchy, fewer competing controls and obvious primary actions.
- [ ] Polished dashboard, families, calendar, party management and Company Settings.
- [ ] Polished parent portal, booking, RSVP, waivers and checkout.
- [ ] Comfortable iPad touch targets, responsive scrolling and loading/empty/error/success states.
- [ ] Preserve the approved POS keypad, multi-child selection and immediately accessible payment controls.

Done when the full app feels like one premium, straightforward product, rather than separately built screens.

## 8. Complete our release checks — QUEUED

- [ ] Complete representative business-day walkthrough on desktop and the actual iPad.
- [ ] Intake/waiver → multiple children + snacks → payment → receipt → checkout → parent history.
- [ ] Parent party booking → agreement/deposit → confirmation → invitations/RSVP/waivers → attendance → final payment → closeout.
- [ ] Membership purchase, redemption, renewal, correction and ending access.
- [ ] Failure/retry/double-click/expired-hold/cancellation and role-isolation checks.
- [ ] iPad layout and Reader handoff/cancel-return checks in the available testing mode. Final physical Live sale/refund acceptance is item 11.
- [ ] Automated tests, changed-source lint, TypeScript, production build and security/backup readiness review.

## 9. Sister's guided trial — QUEUED

- [ ] Provide the polished build, test families/bookings and a short scenario checklist.
- [ ] Observe actual front-desk/party tasks and collect specific friction/defects.
- [ ] Keep test money and recipients separate from real customers until launch.

## 10. Fix trial feedback and sign off — QUEUED

- [ ] Resolve pilot defects/usability issues.
- [ ] Recheck changed workflows on the target device.
- [ ] Confirm business pricing, published forms and operating policies with the owners.

## 11. Production setup and Palmetto go-live — QUEUED

- [ ] Permanent production app address, parent links, OAuth callbacks and publicly reachable signed webhooks with appropriate authentication preserved.
- [ ] Square Live platform setup, Palmetto seller/location authorization and physical payment acceptance.
- [ ] Scheduled email activation and an observed unattended reminder run; verified business reply inbox/provider event delivery.
- [ ] Monitoring/alerts, secure credential recovery, backup and restore check.
- [ ] Resolve test/pending records deliberately, reconcile the final Wix import, then switch incoming booking/portal links.
- [ ] Remove test-only delivery restrictions only after explicit real-customer launch authorization.

## 12. Commercial SaaS onboarding and billing — QUEUED AFTER THE OPERATING APP

- [ ] Guided owner setup on top of the existing workspace foundation.
- [ ] Approved PlayFlow plans/prices/trials and subscription/payment-method management.
- [ ] Renewal, cancellation, past-due/grace/access rules and invoices.
- [ ] Fresh second-business owner/staff/parent acceptance and isolation checks.
- [ ] Platform support, business data export/offboarding and release documentation.

## Parked for later

Gift cards, permanent family deletion, custom sending domains, inventory, camps/classes, kitchen cafe workflows and general rentals are outside this first-release checklist unless the owner deliberately changes scope. Archiving remains the current family-removal workflow. Recurring venue membership billing and parent membership purchases remain later work.
