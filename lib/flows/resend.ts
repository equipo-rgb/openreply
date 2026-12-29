/**
 * «Comenté y no me llega nada», or «me pasas la guía?»: finds the campaign and
 * sends it, again if they had it already.
 *
 * It waits a little, so that everything they write is read together. What goes
 * out is the campaign itself, through the same code that answers comments and
 * with its follow gate. Each campaign is sent again once: after that, or when
 * something does not add up, a person is told.
 */
import type { Resend } from "@/app/generated/prisma/client";
import { connectionOf } from "@/lib/ai/claude";
import { overBudget, recordSpend, spentToday } from "@/lib/ai/settings";
import { NoAnswer } from "@/lib/ai/think";
import { guess, questionFor, soundsLikeTrouble, wantsResource, whichResource, type Choice, type Resource } from "@/lib/ai/which-resource";
import { releaseWorkspaceDMReservation, reserveWorkspaceDMSend } from "@/lib/billing/usage";
import { prisma } from "@/lib/db/client";
import { createInstagramContext, resolveRecipientName, sendDirectMessage } from "@/lib/instagram/provider";
import { getDMQueue, MESSAGE_JOB_NAME } from "@/lib/queue/client";
import { avisarReenvios } from "@/lib/vigilancia/conversaciones";
import { firstDue, laterDue, readSaid } from "./ai-queue";
import { isExactKeyword, isOptOut, normalize } from "./definition";
import { HUMAN_PAUSE_MS } from "./human-reply";
import { describe, lockPerson, WINDOW_MS } from "./run";

const HOUR = 60 * 60_000;
/** Asking for the same one again within this means sending it did not help. */
const REPEATED_MS = 7 * 24 * HOUR;
/** How far back what they commented says something. */
const LOGS_MS = 30 * 24 * HOUR;

/** Beyond this, whatever else they write in one go is not read. */
const MAX_SAID = 10;

/** What to do, with the words to ask when it is not clear. */
export type Decision = Exclude<Choice, { kind: "ask" }> | { kind: "ask"; question: string };

interface Incoming {
  instagramAccountId: string;
  accountConnectionId?: string;
  contactId: string;
  inputId: string;
  text: string;
}

async function queueResend(
  { id, contactId, said }: Pick<Resend, "id" | "contactId" | "said">,
  account: { id: string; instagramId: string },
  dueAt: Date
) {
  const [first] = readSaid(said);
  if (!first) return;
  try {
    await getDMQueue().add(
      MESSAGE_JOB_NAME,
      {
        instagramAccountId: account.instagramId,
        accountConnectionId: account.id,
        messageId: first.id,
        messageText: first.text,
        senderId: contactId,
        resendId: id,
      },
      { delay: Math.max(0, dueAt.getTime() - Date.now()), jobId: `resend_${id}_${dueAt.getTime()}` }
    );
  } catch (error) {
    // The sweep of the worker finds it a few minutes later.
    console.warn("[Resend] Could not schedule an answer:", String(error));
  }
}

/** Returns true when the message was taken, so nothing else answers it. */
export async function openResend({ instagramAccountId, accountConnectionId, contactId, inputId, text }: Incoming): Promise<boolean> {
  const account = await prisma.instagramAccount.findFirst({
    where: {
      instagramId: instagramAccountId,
      ...(accountConnectionId ? { id: accountConnectionId } : {}),
      aiSettings: { resend: true },
    },
    select: { id: true, instagramId: true, aiSettings: { select: { minDelaySeconds: true, maxDelaySeconds: true } } },
  });
  if (!account) return false;
  const who = { instagramAccountId: account.id, contactId };

  const { taken, row } = await prisma.$transaction(async (tx): Promise<{ taken: boolean; row?: Resend }> => {
    await lockPerson(tx, account.id, contactId);
    const now = new Date();
    const rows = await tx.resend.findMany({ where: who, orderBy: { createdAt: "desc" }, take: 10 });
    // The same message again (a retry of the queue).
    const known = rows.find((other) => readSaid(other.said).some((line) => line.id === inputId));
    if (known) return { taken: true, row: known.status === "WAITING" ? known : undefined };

    const latest = rows.at(0);
    const fresh = latest !== undefined && now.getTime() - latest.updatedAt.getTime() < WINDOW_MS;
    const missing = wantsResource(text);
    const said = { id: inputId, text: text.trim().slice(0, 2000), at: now.toISOString() };
    // Someone has already been told about this person.
    if (missing && latest?.status === "PERSON" && fresh) return { taken: true };
    const contact = await tx.flowContact.findUnique({ where: { instagramAccountId_contactId: who } });
    if (contact?.pausedUntil && contact.pausedUntil > now) return { taken: false };
    const contacted = () => tx.flowContact.updateMany({ where: who, data: { lastInboundAt: now } });

    if (latest && fresh && (latest.status === "WAITING" || latest.status === "ASKED")) {
      if (!missing) {
        const flows = await tx.flow.findMany({
          where: { instagramAccountId: account.id, isActive: true },
          select: { keywords: true },
        });
        if (isOptOut(text)) {
          await tx.resend.update({ where: { id: latest.id }, data: { status: "CLOSED" } });
          return { taken: false };
        }
        if (flows.some((flow) => isExactKeyword(text, flow.keywords))) return { taken: false };
        // Mid-conversation, only what is about the resource belongs here.
        const talking = await tx.flowRun.count({ where: { ...who, status: { in: ["ACTIVE", "WAITING"] }, flow: { isActive: true } } });
        if (latest.status === "WAITING" && talking > 0) return { taken: false };
      }
      if (readSaid(latest.said).length >= MAX_SAID) return { taken: true };
      const dueAt = latest.status === "WAITING" ? laterDue(latest) : firstDue(account.aiSettings);
      await contacted();
      return {
        taken: true,
        row: await tx.resend.update({
          where: { id: latest.id },
          data: { status: "WAITING", dueAt, said: [...readSaid(latest.said), { ...said }] },
        }),
      };
    }
    if (!missing) return { taken: false };
    await contacted();
    return {
      taken: true,
      row: await tx.resend.create({ data: { ...who, said: [{ ...said }], dueAt: firstDue(account.aiSettings) } }),
    };
  });
  if (row) await queueResend(row, account, row.dueAt);
  return taken;
}

/** One entry per resource: the variants of a reel share word and message. */
export async function resourcesFor(instagramAccountId: string, contactId: string | null): Promise<Resource[]> {
  const [campaigns, logs] = await Promise.all([
    prisma.automation.findMany({
      where: { instagramAccountId, isActive: true },
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, keywords: true, dmMessage: true, postId: true, trackedLinks: { select: { destinationUrl: true } } },
    }),
    contactId
      ? prisma.dmLog.findMany({
          where: {
            instagramAccountId,
            commenterId: contactId,
            status: { not: "SKIPPED_NO_MATCH" },
            createdAt: { gt: new Date(Date.now() - LOGS_MS) },
          },
          orderBy: { createdAt: "desc" },
          select: { automationId: true, createdAt: true },
        })
      : [],
  ]);
  const groups = new Map<string, typeof campaigns>();
  for (const campaign of campaigns) {
    const words = [...new Set(campaign.keywords.map(normalize))].sort();
    const links = campaign.trackedLinks.map((link) => link.destinationUrl.split("?")[0]).sort();
    const key = JSON.stringify([words, campaign.dmMessage, links]);
    groups.set(key, [...(groups.get(key) ?? []), campaign]);
  }
  return [...groups.values()].map((group) => {
    const log = logs.find((entry) => group.some((campaign) => campaign.id === entry.automationId));
    const chosen =
      group.find((campaign) => campaign.id === log?.automationId) ?? group.find((campaign) => campaign.postId) ?? group[0];
    return {
      automationId: chosen.id,
      name: chosen.name,
      keywords: chosen.keywords,
      message: chosen.dmMessage,
      askedHoursAgo: log ? (Date.now() - log.createdAt.getTime()) / HOUR : null,
    };
  });
}

/** Decides without touching anything, so the page can try it out too. */
export async function chooseResource({
  instagramAccountId,
  contactId,
  said,
  asked,
}: {
  instagramAccountId: string;
  contactId: string | null;
  said: string[];
  asked: boolean;
}): Promise<Decision> {
  if (said.some(soundsLikeTrouble)) return { kind: "person" };
  const resources = await resourcesFor(instagramAccountId, contactId);
  const decide = (choice: Choice): Decision =>
    choice.kind === "ask" ? { kind: "ask", question: questionFor(said, resources) } : choice;
  const settings = await prisma.aiSettings.findUnique({ where: { instagramAccountId } });
  const connection = connectionOf(settings);
  // The same limit per person as in the conversations.
  const today = contactId
    ? await prisma.resend.count({ where: { instagramAccountId, contactId, createdAt: { gt: new Date(Date.now() - WINDOW_MS) } } })
    : 0;
  if (
    settings &&
    connection &&
    today <= settings.maxPerPersonDay &&
    !overBudget(settings, await spentToday(instagramAccountId))
  )
    try {
      return decide(
        await whichResource({
          connection,
          model: settings.model,
          said,
          resources,
          asked,
          onCost: (cost) => recordSpend(instagramAccountId, cost),
        })
      );
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
      console.warn("[Resend] Without the AI:", error.message);
    }
  return decide(guess(said, resources, asked));
}

export type Settled = { kind: "send"; automationId: string } | { kind: "pass"; text: string; receivedAt: Date } | null;

/** The wait is over. Safe to repeat: a retry gets the same answer. */
export async function settleResend(id: string): Promise<Settled> {
  const row = await prisma.resend.findUnique({
    where: { id },
    include: { instagramAccount: { include: { aiSettings: { select: { resend: true } } } } },
  });
  if (!row) return null;
  const account = row.instagramAccount;
  const said = readSaid(row.said).map((line) => line.text);
  const pass: Settled = { kind: "pass", text: said.join("\n"), receivedAt: row.createdAt };
  if (row.status === "SENT" && row.automationId) return { kind: "send", automationId: row.automationId };
  if (row.status === "PASSED") return pass;
  if (row.status !== "WAITING") return null;
  // More was written meanwhile: its own job comes later.
  if (row.dueAt.getTime() > Date.now() + 1000) {
    await queueResend(row, account, row.dueAt);
    return null;
  }

  const { contactId, instagramAccountId } = row;
  let automationId: string | null = null;
  let reason: string | null = null;
  let status: Resend["status"];
  // Switched off while it waited.
  const choice: Decision = account.aiSettings?.resend
    ? await chooseResource({ instagramAccountId, contactId, said, asked: row.asked })
    : { kind: "other" };
  if (choice.kind === "send") {
    automationId = choice.resource.automationId;
    const again = await sentLately(row, choice.resource);
    status = again ? "PERSON" : "SENT";
    if (again) reason = `ya le he reenviado «${choice.resource.name}» y dice que sigue sin llegarle`;
  } else if (choice.kind === "ask" && !row.asked && !(await askedLately(row))) status = "ASKED";
  else if (choice.kind === "other") status = row.asked ? "CLOSED" : "PASSED";
  else {
    status = "PERSON";
    reason = choice.kind === "ask" ? "no consigo saber qué recurso pide" : "está molesto o habla de un pago";
  }

  const saved = await prisma.resend.updateMany({
    // Not if something else was written, or someone answered, while deciding.
    where: { id, status: "WAITING", dueAt: row.dueAt },
    data: { status, automationId, reason, ...(status === "ASKED" ? { asked: true } : {}) },
  });
  if (saved.count === 0) return null;
  if (status === "SENT" && automationId) return { kind: "send", automationId };
  if (status === "PASSED") return pass;
  if (choice.kind === "ask" && status === "ASKED" && !(await ask(row, account, choice.question)))
    await leaveToPerson(row, account, "no he podido preguntarle cuál era");
  if (status === "PERSON") await leaveToPerson(row, account, reason ?? "");
  return null;
}

/** Also in an earlier go: nobody is asked the same twice in a day. */
async function askedLately(row: Resend) {
  const { instagramAccountId, contactId, id } = row;
  const since = new Date(Date.now() - WINDOW_MS);
  return (await prisma.resend.count({ where: { instagramAccountId, contactId, asked: true, id: { not: id }, createdAt: { gt: since } } })) > 0;
}

async function sentLately(row: Resend, resource: Resource) {
  const before = await prisma.resend.findMany({
    where: {
      instagramAccountId: row.instagramAccountId,
      contactId: row.contactId,
      status: "SENT",
      createdAt: { gt: new Date(Date.now() - REPEATED_MS) },
    },
    select: { automation: { select: { id: true, dmMessage: true } } },
  });
  return before.some(
    ({ automation }) => automation && (automation.id === resource.automationId || automation.dmMessage === resource.message)
  );
}

type Account = Parameters<typeof createInstagramContext>[0] & { instagramId: string; workspaceId: string };

async function ask(row: Resend, account: Account, question: string): Promise<boolean> {
  const usage = await reserveWorkspaceDMSend(account.workspaceId);
  try {
    if (!usage.allowed) return false;
    const context = await createInstagramContext(account);
    await sendDirectMessage({ context, instagramAccountId: account.instagramId, userId: row.contactId, message: question });
    return true;
  } catch (error) {
    console.error(`[Resend] Could not ask in ${row.id}:`, describe(error));
    await releaseWorkspaceDMReservation(account.workspaceId, usage.periodStart);
    return false;
  }
}

/** Tells the owner, and keeps every conversation quiet meanwhile. */
async function leaveToPerson(row: Resend, account: Account, reason: string) {
  const who = { instagramAccountId: row.instagramAccountId, contactId: row.contactId };
  const pausedUntil = new Date(Date.now() + HUMAN_PAUSE_MS);
  await prisma.flowContact.upsert({
    where: { instagramAccountId_contactId: who },
    create: { ...who, pausedUntil },
    update: { pausedUntil },
  });
  let contactName: string | null = null;
  try {
    contactName = await resolveRecipientName({
      context: await createInstagramContext(account),
      workspaceId: account.workspaceId,
      recipientId: row.contactId,
    });
  } catch (error) {
    console.warn("[Resend] Could not find out a name:", describe(error));
  }
  await prisma.resend.update({ where: { id: row.id }, data: { status: "PERSON", reason, contactName } });
  await avisarReenvios();
}

/** We asked which one it was, and the answer is an audio nobody can make out. */
export async function unheardResend(instagramAccountId: string, contactId: string, receivedAt: Date) {
  const row = await prisma.resend.findFirst({
    where: { instagramAccountId, contactId, status: "ASKED", updatedAt: { gt: new Date(Date.now() - WINDOW_MS), lt: receivedAt } },
    orderBy: { createdAt: "desc" },
    include: { instagramAccount: true },
  });
  if (row) await leaveToPerson(row, row.instagramAccount, "le he preguntado cuál era y ha contestado con un audio que no se entiende");
}

/** Runs every few minutes: what a lost job left behind. */
export async function sweepResends() {
  const now = Date.now();
  const late = await prisma.resend.findMany({
    where: { status: "WAITING", dueAt: { lt: new Date(now - 60_000) } },
    include: { instagramAccount: { select: { id: true, instagramId: true } } },
    take: 100,
  });
  for (const row of late) await queueResend(row, row.instagramAccount, new Date(now));
}
