/**
 * One reminder for whoever stops answering halfway.
 *
 * It goes out once per conversation, never at night and only while Instagram
 * still lets the account write: 24 hours from the person's last message.
 */
import { prisma } from "@/lib/db/client";
import { sendDirectMessage } from "@/lib/instagram/provider";
import { findStep, nudgeOf, parseSteps, renderFlowText } from "./definition";
import { connect, describe, sendOnce, WINDOW_MS } from "./run";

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
      const step = findStep(parseSteps(run.steps) ?? [], run.stepId);
      const nudge = step && nudgeOf(step);
      const asked = run.sends.at(0);
      if (!nudge || !asked) continue;
      // With the AI, only when it is the person who has to say something.
      const turn = run.aiTurns.at(0);
      if (step.type === "ai" && (turn?.status !== "SENT" || turn.action !== "reply")) continue;
      const contact = await prisma.flowContact.findUnique({
        where: { instagramAccountId_contactId: { instagramAccountId: run.instagramAccountId, contactId: run.contactId } },
      });
      if (!contact?.lastInboundAt || contact.optedOutAt || (contact.pausedUntil && contact.pausedUntil.getTime() > now)) continue;
      const due = nudgeTime(asked.createdAt.getTime(), contact.lastInboundAt.getTime(), nudge.after);
      if (due === null || now < due || now >= contact.lastInboundAt.getTime() + WINDOW_MS - MARGIN_MS) continue;
      // Written down first: if anything fails after this, they get none, not two.
      const taken = await prisma.flowRun.updateMany({
        where: { id: run.id, status: "WAITING", nudgedAt: null, updatedAt: run.updatedAt },
        data: { nudgedAt: new Date(now) },
      });
      if (taken.count === 0) continue;
      const { context, name } = await connect(run);
      const text = renderFlowText(nudge.text, name);
      await sendOnce(run, context, text, (to) => sendDirectMessage({ ...to, message: text }), `${run.id}:nudge`);
      sent += 1;
    } catch (error) {
      console.error(`[Flows] Reminder of conversation ${run.id} failed:`, describe(error));
    }
  }
  return sent;
}
