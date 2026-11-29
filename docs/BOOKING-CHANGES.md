# Booking closures, rescheduling and cancellation

Launch checklist item 2 is accepted for preview testing. On November 28 the owner confirmed closures, rescheduling/cancellation controls and receipt of both new email types. The reschedule email was found in Spam; provider delivery and actual receipt are confirmed, while inbox placement remains a launch review item. Live-money/hardware and full closeout acceptance remain on the later launch checklist.

## Party booking closures

Open **Calendar → Booking closures** or **Company Settings → Booking Schedule → Party booking closures**. Owners/managers can add a full-day range or specific start/end times, with a required title and optional staff notes. Other staff can view the closures.

Dates and times use the business timezone. The last date of a full-day range is included; the stored end is the following local midnight. Daylight saving transitions use local calendar dates, including 23/25-hour days.

Closures reserve the whole venue against party bookings, including setup and turnaround. They affect parent/staff availability, new reservations, rescheduling, confirmation and restoration. They do not change open-play admissions hours. Existing active bookings cannot be silently overwritten: move or cancel an overlapping booking before saving a closure. Expired unpaid holds do not reserve time.

Reopening removes the block from availability while retaining who created/removed it, timestamps and staff reasons. The list shows up to 100 closures in the next 12 months from the selected date; choose a later date to inspect later entries. Calendar closure blocks open the same management dialog. Reasons are staff-only and are not exposed in parent availability or copied into booking emails.

## Reschedule an existing party

Choose **Reschedule** on a Party Control Center card or inside the Individual Party Manager. Both open the same booking-change form. Review current booking/payment information, choose an available date/time, add optional staff notes and acknowledge the change before saving.

- Only unstarted, active bookings may move; an unpaid hold must not have expired. Expired unpaid holds are labelled **Hold expired** on cards and in the party manager, with no Reschedule action. A reschedule popup opened for a blocked booking shows the exact restriction and a new-booking link instead of unusable date/time controls. The booking API returns the same reason and still rejects expired holds under the reservation lock.
- Availability is rechecked under the shared business reservation lock at save time. Closures, other parties, setup and turnaround apply. Stale open dialogs are rejected.
- Original party duration, saved price, deposit, recorded payments, balance, guests and invitation links stay with the party. The new setup interval follows the current booking schedule. Packages/add-ons are not repriced.
- An unpaid hold retains its original expiration and stays unpaid/unconfirmed.
- The original rental agreement, signer evidence, version and event snapshot remain unchanged. Staff record the new schedule separately; a date change does not manufacture a new parent signature.
- A parent-addressed reschedule notice and any future reminder are prepared atomically. It does not send another confirmation for an already-confirmed reschedule. Existing invitation links read the current date/time. An invitation left open before a change must be refreshed before a guest can submit attendance or a waiver; stale submissions cannot create family, signature or attendance records. The host is asked to reconfirm attendance with guests; PlayFlow does not email the entire guest list.

The before/after schedule and financial snapshots, staff identity, optional notes, request ID and revision are recorded in BookingChange and the party timeline. Internal reasons are not included in parent messages. Replaying the same request does not move the party or send twice.

## Cancel and retain history

Use **Cancel** on a Party Control Center card or **Cancel Party** in the party manager. Both open the same current-booking review form with optional staff notes and a required acknowledgment. Review recorded payments and the original signed agreement before confirming. Errors stay inside the dialog; the card list refreshes after a successful cancellation.

Cancellation releases the reserved time and excludes the cancelled balance from active booking collections. It does not issue a refund/credit, charge a card, delete transactions or erase signed forms. The saved balance is labelled historical in staff and parent views. Refund decisions remain governed by the signed agreement and the separate payment workflow (launch item 3); no universal refundable/non-refundable rule is invented by this action.

An explicit cancellation prepares a parent-addressed cancellation notice with the existing branded design and business Reply-To. It contains no private host or guest links and does not promise a refund. Parents can still cancel only their own unpaid holds; confirmed or paid booking cancellations require staff. Their action is audited as PARENT.

Live/completed parties, checked-in guests and pending/review Square payments or refunds block changes. Completion continues to require a settled balance, no checked-in guests and no pending money review. Restoring a cancellation rechecks family/slot/closure/payment/agreement requirements, returns to a usable confirmed/awaiting-deposit workflow, and restores only eligible unattempted reminders. It does not send a separate restoration notice.

Expired holds remain a distinct case: they release availability and do not trigger new confirmation/reminder/cancellation emails merely because time passed. The owner accepted this behavior in item 1.

## Message history and delivery

New RESCHEDULED and CANCELLATION wording can be edited in Communications settings alongside the existing email designs. Message presentation/transport snapshots and provider idempotency keys remain immutable after an attempt.

Each change has a booking revision. Old queued messages are retired; workers recheck current date, recipient, state and change revision. A later move/cancellation/restore invalidates an earlier change notice. A pending reschedule update is suppressed if the deposit confirms the booking before that update sends, preventing an outdated “on hold” message. Already-sent messages remain in history; an email already in transit cannot be recalled.

## Validation and deployment

504 tests, changed-source lint and production build pass. Coverage includes timezone/DST boundaries, setup/turnaround, ownership and role checks, stale/replayed changes and guest invitations, legal/payment prerequisites, cancellation history, restoration, atomic outbox failures and obsolete notices. A read-only PostgreSQL fixture verified that pending refunds block changes even when their checkout is PAID, while completed/other-business refunds do not.

The additive migration `202611280001_booking_changes` was applied once to the original development database: BookingClosure, BookingChange, Party.bookingRevision and message revision/status snapshots. The existing database has no `_prisma_migrations` registry; do not blindly replay the complete historical migration directory. No business bookings/payments were changed and no actual emails were sent by the agent.

## Regression checklist

1. Add a test closure on a free future day; verify parent and staff booking slots are unavailable. Include a timed closure that overlaps only party setup. Try a closure across an existing booking and confirm rejection.
2. Reopen the block and confirm booking availability returns.
3. Create a confirmed booking in an owned test inbox, record its price/deposit/balance and rental version, then reschedule it using the card action. Also verify the same form is available inside the party. Check calendar, Parent Portal, existing invite/host links and the received update. Verify financial values and the original signed agreement stayed intact. Leave a guest invitation open before moving the party; submitting it afterward should ask for a refresh.
4. Cancel that booking from the Party Control Center card, leaving notes empty or entering optional notes in the shared form. Check the cancellation email, historical money labels, retained payments and stopped reminders. No refund/credit should appear merely from cancellation.
5. Cancel an unpaid hold from its parent's portal and check the parent-attributed history and cancellation notice. An expired hold alone should send nothing further.
6. Review closeout with a nonzero balance or checked-in guests and confirm completion is blocked until resolved. Money-provider hardware/refund acceptance stays on the later payment checklist.

Use the existing configured testing preview. Automatic master/production deployment remains paused. The owner accepted the core controls and received both emails. The checklist above remains useful regression coverage; not every device or money-provider scenario was manually witnessed. Passing automated tests alone is not proof of those observations.
