/**
 * What Cal.com tells us about the calls people book from their plan.
 *
 * Its notices are signed with a secret only the owner and Cal.com know. Each
 * brings back the reference we put in the link; without it, the email tells.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { tagContact } from "@/lib/flows/run";
import { decryptToken } from "@/lib/meta/oauth";
import { avisarLlamada } from "@/lib/vigilancia/formularios";
import { shareResponse } from "./share";
import { emailOf } from "./store";

export const CALL_TAG = "Llamada reservada";

export function isSigned(body: string, signature: string | null, secret: string): boolean {
  const wanted = createHmac("sha256", secret).update(body).digest();
  const given = Buffer.from(signature ?? "", "hex");
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

const noticeSchema = z.object({
  triggerEvent: z.enum(["BOOKING_CREATED", "BOOKING_RESCHEDULED", "BOOKING_CANCELLED"]),
  payload: z.object({
    uid: z.string().min(1),
    startTime: z.iso.datetime({ offset: true }),
    rescheduleUid: z.string().nullish(),
    metadata: z.record(z.string(), z.unknown()).nullish(),
    responses: z.record(z.string(), z.unknown()).nullish(),
    attendees: z.array(z.object({ email: z.string().nullish() })).nullish(),
  }),
});
export type Notice = z.infer<typeof noticeSchema>;

/** Null for whatever is not about a booking, like its trial notice. */
export function readNotice(body: string): Notice | null {
  try {
    const parsed = noticeSchema.safeParse(JSON.parse(body));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function refOf({ metadata, responses }: Notice["payload"]): string | null {
  const answer = responses?.ref;
  const found = metadata?.ref ?? (answer !== null && typeof answer === "object" && "value" in answer ? answer.value : answer);
  return typeof found === "string" && found ? found : null;
}

/** Moving a call makes another booking, which remembers the one before. */
const bookingsOf = ({ uid, rescheduleUid }: Notice["payload"]) => (rescheduleUid ? [uid, rescheduleUid] : [uid]);

async function findOwner(formId: string, { payload }: Notice) {
  const mine = { formId, status: "READY" as const };
  const ref = refOf(payload);
  const byRef = ref && (await prisma.leadResponse.findFirst({ where: { ...mine, id: ref } }));
  if (byRef) return byRef;
  const byBooking = await prisma.leadResponse.findFirst({ where: { ...mine, bookingId: { in: bookingsOf(payload) } } });
  if (byBooking) return byBooking;
  const emails = (payload.attendees ?? []).map(({ email }) => email?.toLowerCase()).filter(Boolean);
  if (emails.length === 0) return null;
  // Anyone can type any email when booking: it never moves a call that is already there.
  const recent = await prisma.leadResponse.findMany({ where: { ...mine, fits: true, bookedFor: null }, orderBy: { readyAt: "desc" }, take: 300 });
  return recent.find((response) => emails.includes(emailOf(response))) ?? null;
}

/** False when the form has no calendar connected or the notice is not from it. */
export async function takeNotice(formId: string, body: string, signature: string | null): Promise<boolean> {
  const form = await prisma.leadForm.findUnique({ where: { id: formId } });
  if (!form?.calendarSecret || !isSigned(body, signature, decryptToken(form.calendarSecret))) return false;
  const notice = readNotice(body);
  const response = notice && (await findOwner(formId, notice));
  if (!response) return true;
  const { uid, startTime } = notice.payload;
  if (notice.triggerEvent === "BOOKING_CANCELLED") {
    // Moving a call also cancels the old one: that is no longer theirs.
    const gone = await prisma.leadResponse.updateMany({ where: { id: response.id, bookingId: uid, bookedFor: { not: null } }, data: { bookedFor: null, cancelledAt: new Date() } });
    if (gone.count === 1) await settle(response.id, "anulada");
    return true;
  }
  const bookedFor = new Date(startTime);
  const booked = await prisma.leadResponse.updateMany({
    where: {
      id: response.id,
      AND: [
        // A plan gets passed around: whoever books from someone else's does not take their call away.
        { OR: [{ bookedFor: null }, { bookedFor: { lt: new Date() } }, { bookingId: { in: bookingsOf(notice.payload) } }] },
        // Told twice about the same call: nothing new. An empty one never counts as different by itself.
        { OR: [{ bookingId: null }, { bookingId: { not: uid } }, { bookedFor: null }, { bookedFor: { not: bookedFor } }] },
      ],
    },
    data: { bookingId: uid, bookedFor, cancelledAt: null },
  });
  if (booked.count === 0) return true;
  if (response.contactId) {
    const { instagramAccountId, contactId } = response;
    await prisma.$transaction((tx) => tagContact(tx, instagramAccountId, contactId, [CALL_TAG]));
  }
  await settle(response.id, response.bookedFor ? "cambiada" : "reservada");
  return true;
}

async function settle(id: string, what: "reservada" | "cambiada" | "anulada") {
  await Promise.all([avisarLlamada(id, what), shareResponse(id)]);
}
