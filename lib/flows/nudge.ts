/**
 * One reminder for whoever stops answering halfway.
 *
 * It goes out once per conversation, never at night and only while Instagram
 * still lets the account write: 24 hours from the person's last message.
 */
import type { FlowContact } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { leadReminder } from "@/lib/forms/reminder";
import { sendDirectMessage } from "@/lib/instagram/provider";
import { findStep, nudgeOf, parseSteps, renderFlowText } from "./definition";
import { connect, describe, lockPerson, nudgeId, sendOnce, WINDOW_MS } from "./run";

const MINUTE = 60_000;
/** Kept free at the end, so it never lands on a closed window. */
const MARGIN_MS = 30 * MINUTE;
/** Sooner than this it would feel like being chased. */
const LEAST_MS = 60 * MINUTE;

const hour = (at: number) =>
  Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: process.env.QUIET_HOURS_TIMEZONE || "Europe/Madrid" }).format(at));
export const isNight = (at: number) => hour(at) >= 22 || hour(at) < 9;

/** When it is due, or null when there is no good moment left. */
export function nudgeTime(askedAt: number, lastInboundAt: number, afterMinutes: number): number | null {
  // With a quarter of an hour to spare, so that some sweep finds it due and open.
  const last = lastInboundAt + WINDOW_MS - MARGIN_MS - 15 * MINUTE;
  const daytime = (at: number, step: number) => {
    let moment = at;
    while (isNight(moment)) moment += step;
    return moment;
  };
  const wanted = daytime(askedAt + afterMinutes * MINUTE, 15 * MINUTE);
  if (wanted <= last) return wanted;
  // The night would eat up what is left: better the evening before.
  const sooner = daytime(last, -15 * MINUTE);
  return sooner >= askedAt + LEAST_MS ? sooner : null;
}

/** Whether it goes out now, by what is known of the person at this moment. `from` is when the wait begins. */
function isDue(contact: FlowContact | null, askedAt: Date, from: Date, afterMinutes: number, now: number): boolean {
  if (!contact?.lastInboundAt || contact.optedOutAt || (contact.pausedUntil && contact.pausedUntil.getTime() > now)) return false;
  // They have said something since, even if it was only a photo.
  if (contact.lastInboundAt > askedAt) return false;
  const last = contact.lastInboundAt.getTime();
  const due = nudgeTime(from.getTime(), last, afterMinutes);
  return due !== null && now >= due && now < last + WINDOW_MS - MARGIN_MS;
}

/** Runs every few minutes in the worker. */
export async function sweepNudges(now = Date.now()) {
  if (isNight(now)) return 0;
  const runs = await prisma.flowRun.findMany({
    where: {
      status: "WAITING",
      nudgedAt: null,
      flow: { isActive: true },
      updatedAt: { gt: new Date(now - WINDOW_MS), lt: new Date(now - LEAST_MS) },
    },
    include: {
      instagramAccount: true,
      sends: { where: { status: { in: ["SENT", "UNCONFIRMED"] } }, orderBy: { createdAt: "desc" }, take: 1 },
      aiTurns: { orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  let sent = 0;
  for (const run of runs) {
    try {
      const steps = parseSteps(run.steps) ?? [];
      const step = findStep(steps, run.stepId);
      const nudge = step && nudgeOf(step);
      const asked = run.sends.at(0);
      if (!nudge || !asked) continue;
      // With the AI, only when it is the person who has to say something.
      const turn = run.aiTurns.at(0);
      if (step.type === "ai" && (turn?.status !== "SENT" || turn.action !== "reply")) continue;
      const who = { instagramAccountId: run.instagramAccountId, contactId: run.contactId };
      const find = { where: { instagramAccountId_contactId: who } };
      // Whoever is filling in a form, or already has their plan, is somewhere else.
      const lead = await leadReminder({ steps, step, since: run.createdAt, ...who }, { text: nudge.text, from: asked.createdAt });
      if (!lead || !isDue(await prisma.flowContact.findUnique(find), asked.createdAt, lead.from, nudge.after, now)) continue;
      const { context, name } = await connect(run);
      // Looked at again with nobody else deciding: they may have written meanwhile.
      const taken = await prisma.$transaction(async (tx) => {
        await lockPerson(tx, run.instagramAccountId, run.contactId);
        if (!isDue(await tx.flowContact.findUnique(find), asked.createdAt, lead.from, nudge.after, now)) return false;
        // Written down first: if anything fails after this, they get none, not two.
        const claimed = await tx.flowRun.updateMany({
          where: { id: run.id, status: "WAITING", nudgedAt: null, position: run.position, lastInputId: run.lastInputId, flow: { isActive: true } },
          data: { nudgedAt: new Date(now) },
        });
        return claimed.count === 1;
      });
      if (!taken) continue;
      const text = renderFlowText(lead.text, name);
      await sendOnce(run, context, text, (to) => sendDirectMessage({ ...to, message: text }), nudgeId(run.id));
      sent += 1;
    } catch (error) {
      console.error(`[Flows] Reminder of conversation ${run.id} failed:`, describe(error));
    }
  }
  return sent;
}
