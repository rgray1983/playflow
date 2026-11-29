import {assertBookingReady} from "@/lib/booking/confirmation";
import {assertNoPendingPayment} from "@/lib/payments/pending";
import {preparePartyMessages} from "@/lib/communications/service";
import {FormError} from "@/lib/waivers/signing";
import { lockReservation, assertReservation } from "@/lib/booking/service";
import { BookingError } from "@/lib/booking/rules";
import { withStaff, getStaffContext } from "@/lib/auth/staff";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

type Params = { params: Promise<{ eventId: string }> };

function jsonError(error: unknown, fallbackMessage: string, status = 500) {
  console.error(fallbackMessage, error);
  return NextResponse.json({ error: error instanceof Error ? error.message : fallbackMessage }, { status });
}

async function handlePOST(_request: Request, { params }: Params) {
  try {
    const { eventId } = await params;
    const party = await prisma.party.findUnique({ where: { id: eventId, tenantId: getStaffContext().tenantId } });
    if (!party) return NextResponse.json({ error: "Party or event was not found." }, { status: 404 });
    if (party.status !== "CANCELLED") return NextResponse.json({ event: party });


    const updatedParty = await prisma.$transaction(async (tx) => {
      const current = await lockReservation(tx, party.tenantId, party.id);
      if (current.status !== "CANCELLED") return current;
      await assertNoPendingPayment(tx,party.tenantId,[`party:${party.id}`]);
      await assertReservation(tx, current);
      const restoredStatus=current.confirmedAt?"CONFIRMED":"PENDING",restoredStep=current.confirmedAt?"CONFIRMED":"AWAITING_DEPOSIT";
      if(current.confirmedAt)await assertBookingReady(tx,current);
      const event = await tx.party.update({
        where: { id: eventId, tenantId: getStaffContext().tenantId },
        data: { status: restoredStatus, workflowStep: restoredStep },
      });
      await tx.eventTimelineItem.create({
        data: {
          tenantId: party.tenantId,
          partyId: party.id,
          icon: "↺",
          title: "Party Restored",
          body: `${party.eventNumber || party.title} was restored by staff.`,
          metadata: { source: "party-control-center", action: "uncancel-party", restoredStatus, restoredStep },
        },
      });
      await preparePartyMessages(tx,party.tenantId,party.id,{remindersOnly:true});
      return event;
    });

    return NextResponse.json({ event: updatedParty });
  } catch (error) {
    if (error instanceof BookingError||error instanceof FormError) return NextResponse.json({ error: error.message }, { status: error.status });
    return jsonError(error, "Unable to restore party.");
  }
}

export const POST = withStaff("parties.write", handlePOST);
