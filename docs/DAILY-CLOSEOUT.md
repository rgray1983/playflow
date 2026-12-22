# Daily closeout and reports

Launch item 4. Reports has four tabs: Daily sales, Closeout, Attendance and Memberships. Closeout, cash refunds, attendance, memberships and server exports need an owner or manager. Front Desk keeps Daily sales.

## Closing a day

1. Open Reports → Closeout. Expected cash is already calculated.
2. Count everything in the drawer and enter it.
3. Review "Balanced" or the amount over or short. A difference needs a note.
4. Enter any cash removed for deposit. The rest becomes the next opening cash.
5. Choose Close day.

Opening cash is typed only for a business's first closeout. If a payment is saved while someone is counting, the close is refused, the typed count is kept, and the screen offers the new expected cash.

Expected cash = opening cash + cash payments − corrections of that day's cash − cash refunds + cash added − cash taken out. A correction made on a later day belongs to the drawer that recorded the mistake. If a replacement payment is entered on a later day, the screen asks which drawer held the cash, whichever days the correction and replacement fall on. A replacement split over several payments is asked about until the corrected amount is used up, and one payment can be divided between the two days. A payment that replaces entries from two different earlier days is attributed to the first of them.

## Changes after closing

A closed day is never edited. Database triggers refuse updates and deletions. Payments, refunds and recovered Square payments are still accepted, and the day is flagged by comparing every saved entry, so a swap that leaves the total unchanged is found. A manager reopens the day with a reason and closes it again as a new version. Counted cash, cash removed for deposit, a changed opening amount and earlier drawer answers are kept from the last version. Changing the counted, removed or opening amount needs a note. All versions stay viewable.

## Returning cash

Use Return cash beside the original cash payment in Daily sales, a party's Payments tab or a family's payments. Refunds cannot exceed the original payment, and the bill, deposit, booking, attendance and membership stay as they were. Commerce refund rules apply, including the cash method's Allow Refunds setting. Use Correct entry only when money was recorded by mistake. A payment cannot have both.

If the connection drops while a refund is being saved, the form locks to that refund and offers Check original refund. This resends the original request unchanged, so it is saved at most once. The lock survives closing the dialog or reloading the page in the same browser tab.

## What the figures mean

- **Collections:** payments received minus entry corrections. This is not income earned or a bank settlement report.
- **Refunds:** completed Square and cash refunds on the day the money was returned.
- **Net collections:** collections minus refunds.
- **Still owed:** open bills and party balances right now. Never part of collections. Unpaid deposits and unbilled visits are shown separately.
- **Taxes and fees:** the share of collected money that paid saved tax and fee amounts. Party payments without a saved split are labelled.
- **Unallocated Square funds:** received, but not yet matched to a bill.

Sale types come only from details saved with the sale. Snack and retail sales made before this release show as "Unclassified product sales (legacy)". Editing a product never changes a past report. A part payment is split in proportion to the bill, so an individual line can differ by a cent; the total never does.

Tax-included bills save one tax total. If such a bill mixes taxable and untaxed items, the tax is taken from the items in proportion to price. The tax total is exact.

## Exports

Owners and managers only, including payment exports. CSV, up to 366 days and 10,000 rows. Larger requests are refused, not shortened. Attendance counts have no names. The visit list has a child's first name and last initial. Exports leave out birth dates, contact details, medical notes, waiver content and staff notes.

## Database

`202612220001_daily_closeout` adds `DailyCloseout`, `DailyCloseoutEvent`, `CashMovement` and `CashRefund`, plus the triggers. It changes no existing table or row. It was applied to the original development database on December 22, 2026; do not replay it there. Any other database needs it before deploying this code, because Reports, the dashboard, receipts and payment history read `CashRefund`.

## Tests

`npm test` runs without a database. `npm run test:database` checks real totals, locks, triggers and business separation. It needs `TEST_DATABASE_URL` for a throwaway database on localhost and refuses any other host. The migration history cannot build a new database by itself (see MAINTENANCE-BACKLOG.md), so create the earlier tables from the schema first, then apply this migration.

## Not included

Square fees, payouts and bank matching; accounting exports; tax filing; multiple drawers or shifts.
