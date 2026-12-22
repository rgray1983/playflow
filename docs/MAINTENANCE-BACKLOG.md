# Maintenance backlog

Found during the Milestone 4 analysis (December 22, 2026). None of this is fixed in that milestone.

## Node and npm

- 7 of the 553 tests that existed then fail on Node 22.24 and pass on Node 24.24. Two report duplicate copies of an error class in the test loader; the others look similar but were not traced.
- `npm ci` with npm 10.9 rejects `package-lock.json` as out of sync. npm 11 installs it.
- No Node or npm version is pinned, and there is no automated test workflow on GitHub.

## Migration history

Committed migrations cannot create a new database. No migration creates `EventPayment`, `EventTimelineItem`, `AdmissionType`, `EventType`, `Package` or `StaffRole`, or the enums `EventPaymentMethod` and `EventDepositStatus`. Columns are also missing from `Tenant`, `Party`, `PartyGuest`, `Visit` and `Employee`. `EventIncidentReport` exists in migrations but not in the Prisma schema. The original database has no `_prisma_migrations` table. A baseline needs its own reviewed change; do not replay old migrations.

## Other findings

- Full-repo lint reports several hundred older errors, mostly `any` types in tests.
- Calendar, booking availability and closures still use a midnight helper that fails in time zones where clocks change at midnight. Reports and the dashboard no longer use it. US time zones are not affected.
- Marking a checked-in party guest as a no-show keeps the old check-in time, and checking in again replaces it.
- Cash recorded while testing has no Sandbox marker and counts as live. Clear it deliberately before launch.
