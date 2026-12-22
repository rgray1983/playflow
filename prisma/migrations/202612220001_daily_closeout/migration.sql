-- Additive: four new tables. No existing table or row is changed.
CREATE TABLE "DailyCloseout" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "tenantId" TEXT NOT NULL REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "businessDay" TEXT NOT NULL, "revision" INTEGER NOT NULL, "timezone" TEXT NOT NULL,
 "rangeStart" TIMESTAMP(3) NOT NULL, "rangeEnd" TIMESTAMP(3) NOT NULL,
 "openingCents" INTEGER NOT NULL, "expectedCents" INTEGER NOT NULL, "countedCents" INTEGER NOT NULL, "removedCents" INTEGER NOT NULL DEFAULT 0,
 "note" TEXT, "snapshot" JSONB NOT NULL, "fingerprint" TEXT NOT NULL,
 "staffId" TEXT NOT NULL, "staffName" TEXT NOT NULL, "requestId" TEXT NOT NULL, "requestHash" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "DailyCloseout_valid_day" CHECK ("businessDay" ~ '^\d{4}-\d{2}-\d{2}$' AND "revision">0 AND "rangeEnd">"rangeStart"),
 CONSTRAINT "DailyCloseout_valid_cash" CHECK ("openingCents">=0 AND "countedCents">=0 AND "removedCents">=0 AND "removedCents"<="countedCents" AND ("countedCents"="expectedCents" OR length(btrim(COALESCE("note",'')))>0))
);
CREATE UNIQUE INDEX "DailyCloseout_tenantId_businessDay_revision_key" ON "DailyCloseout"("tenantId","businessDay","revision");
CREATE UNIQUE INDEX "DailyCloseout_tenantId_requestId_key" ON "DailyCloseout"("tenantId","requestId");
CREATE TABLE "DailyCloseoutEvent" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "tenantId" TEXT NOT NULL REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "closeoutId" TEXT NOT NULL REFERENCES "DailyCloseout"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "businessDay" TEXT NOT NULL, "action" TEXT NOT NULL CHECK ("action" IN ('CLOSED','RECLOSED','REOPENED')), "reason" TEXT,
 "staffId" TEXT NOT NULL, "staffName" TEXT NOT NULL, "requestId" TEXT NOT NULL, "requestHash" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "DailyCloseoutEvent_tenantId_requestId_key" ON "DailyCloseoutEvent"("tenantId","requestId");
CREATE INDEX "DailyCloseoutEvent_tenantId_businessDay_createdAt_idx" ON "DailyCloseoutEvent"("tenantId","businessDay","createdAt");
CREATE TABLE "CashMovement" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "tenantId" TEXT NOT NULL REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "businessDay" TEXT NOT NULL CHECK ("businessDay" ~ '^\d{4}-\d{2}-\d{2}$'),
 "kind" TEXT NOT NULL CHECK ("kind" IN ('CASH_IN','CASH_OUT','BANK_DROP')),
 "amountCents" INTEGER NOT NULL CHECK ("amountCents">0 AND "amountCents"<=100000000), "reason" TEXT NOT NULL,
 "staffId" TEXT NOT NULL, "staffName" TEXT NOT NULL, "requestId" TEXT NOT NULL, "requestHash" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "voidedAt" TIMESTAMP(3), "voidedBy" TEXT, "voidReason" TEXT
);
CREATE UNIQUE INDEX "CashMovement_tenantId_requestId_key" ON "CashMovement"("tenantId","requestId");
CREATE INDEX "CashMovement_tenantId_businessDay_idx" ON "CashMovement"("tenantId","businessDay");
CREATE TABLE "CashRefund" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "tenantId" TEXT NOT NULL REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "counterPaymentId" TEXT REFERENCES "CounterPayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "eventPaymentId" TEXT REFERENCES "EventPayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "amountCents" INTEGER NOT NULL CHECK ("amountCents">0 AND "amountCents"<=100000000), "reason" TEXT NOT NULL,
 "staffId" TEXT NOT NULL, "staffName" TEXT NOT NULL, "requestId" TEXT NOT NULL, "requestHash" TEXT NOT NULL,
 "refundedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "voidedAt" TIMESTAMP(3), "voidedBy" TEXT, "voidReason" TEXT,
 CONSTRAINT "CashRefund_one_payment" CHECK (("counterPaymentId" IS NULL)<>("eventPaymentId" IS NULL))
);
CREATE UNIQUE INDEX "CashRefund_tenantId_requestId_key" ON "CashRefund"("tenantId","requestId");
CREATE INDEX "CashRefund_tenantId_refundedAt_idx" ON "CashRefund"("tenantId","refundedAt");
CREATE INDEX "CashRefund_counterPaymentId_idx" ON "CashRefund"("counterPaymentId");
CREATE INDEX "CashRefund_eventPaymentId_idx" ON "CashRefund"("eventPaymentId");
-- Closed days are evidence. Corrections add a revision instead of editing one.
CREATE FUNCTION "playflow_refuse_closeout_change"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Closed-day records cannot be edited or deleted'; END $$;
CREATE TRIGGER "DailyCloseout_immutable" BEFORE UPDATE OR DELETE ON "DailyCloseout" FOR EACH ROW EXECUTE FUNCTION "playflow_refuse_closeout_change"();
CREATE TRIGGER "DailyCloseoutEvent_immutable" BEFORE UPDATE OR DELETE ON "DailyCloseoutEvent" FOR EACH ROW EXECUTE FUNCTION "playflow_refuse_closeout_change"();
CREATE TRIGGER "DailyCloseout_no_truncate" BEFORE TRUNCATE ON "DailyCloseout" FOR EACH STATEMENT EXECUTE FUNCTION "playflow_refuse_closeout_change"();
CREATE TRIGGER "DailyCloseoutEvent_no_truncate" BEFORE TRUNCATE ON "DailyCloseoutEvent" FOR EACH STATEMENT EXECUTE FUNCTION "playflow_refuse_closeout_change"();
