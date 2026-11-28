ALTER TABLE "Party" ADD COLUMN "bookingRevision" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "BookingMessage" ADD COLUMN "bookingRevision" INTEGER;
ALTER TABLE "BookingMessage" ADD COLUMN "bookingStatus" TEXT;
CREATE TABLE "BookingClosure" (
 "id" TEXT NOT NULL PRIMARY KEY, "tenantId" TEXT NOT NULL,
 "title" TEXT NOT NULL, "reason" TEXT NOT NULL,
 "startTime" TIMESTAMP(3) NOT NULL, "endTime" TIMESTAMP(3) NOT NULL, "allDay" BOOLEAN NOT NULL,
 "staffId" TEXT NOT NULL, "staffName" TEXT NOT NULL, "requestId" TEXT NOT NULL, "requestHash" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "removedAt" TIMESTAMP(3), "removedBy" TEXT, "removalReason" TEXT,
 CONSTRAINT "BookingClosure_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "BookingClosure_valid_interval" CHECK ("endTime">"startTime")
);
CREATE UNIQUE INDEX "BookingClosure_tenantId_requestId_key" ON "BookingClosure"("tenantId","requestId");
CREATE INDEX "BookingClosure_tenantId_removedAt_startTime_endTime_idx" ON "BookingClosure"("tenantId","removedAt","startTime","endTime");
CREATE TABLE "BookingChange" (
 "actorKind" TEXT NOT NULL DEFAULT 'STAFF',
 "id" TEXT NOT NULL PRIMARY KEY, "tenantId" TEXT NOT NULL, "partyId" TEXT NOT NULL,
 "revision" INTEGER NOT NULL, "kind" TEXT NOT NULL, "wasConfirmed" BOOLEAN NOT NULL,
 "staffId" TEXT NOT NULL, "staffName" TEXT NOT NULL, "reason" TEXT NOT NULL,
 "fromSnapshot" JSONB NOT NULL, "toSnapshot" JSONB NOT NULL,
 "requestId" TEXT NOT NULL, "requestHash" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "BookingChange_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "BookingChange_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "Party"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "BookingChange_tenantId_requestId_key" ON "BookingChange"("tenantId","requestId");
CREATE UNIQUE INDEX "BookingChange_tenantId_partyId_revision_key" ON "BookingChange"("tenantId","partyId","revision");
CREATE INDEX "BookingChange_tenantId_partyId_createdAt_idx" ON "BookingChange"("tenantId","partyId","createdAt");
