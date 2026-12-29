/**
 * Runs conversation flows: decides what an incoming message or tap means, and
 * sends the steps that follow.
 *
 * Two rules hold everything together:
 *
 * - Deciding happens under a lock per person, so two messages arriving at once
 *   cannot both start a conversation or both answer the same question.
 * - Every send is written down before it leaves, under a name made of the run
 *   and its position. A retry finds that name and never sends the same step
 *   twice; a send whose outcome is unknown counts as sent.
 */
import { z } from "zod";
import { Prisma, type Flow, type FlowRun } from "@/app/generated/prisma/client";
import {
  releaseWorkspaceDMReservation,
  reserveWorkspaceDMSend,
} from "@/lib/billing/usage";
import { prisma } from "@/lib/db/client";
import { classifySendError, isDeliveryUnconfirmed } from "@/lib/instagram/delivery-errors";
import {
  createInstagramContext,
  getUserFollowStatus,
  hasInstagramCredentials,
  resolveRecipientName,
  sendDirectMessage,
  sendDirectMessageWithLinkButton,
  sendDirectMessageWithReplyButtons,
  type InstagramContext,
} from "@/lib/instagram/provider";
import { matchKeywords } from "@/lib/utils/keyword-matcher";
import {
  buildPayload,
  findStep,
  isExactKeyword,
  isOptOut,
  MAX_STEPS,
  optionIndex,
  parsePayload,
  parseSteps,
  renderFlowText,
  resolveText,
  type FlowStep,
  type Resolved,
} from "./definition";
import { HUMAN_PAUSE_MS } from "./human-reply";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Instagram only lets an account write for 24 h after the person's last message. */
export const WINDOW_MS = 24 * HOUR;
/** The same person repeating the word, or tapping twice, within this is one go. */
const REPEAT_MS = 60_000;
/** When to look again whether someone who wrote has started following. */
export const FOLLOW_CHECKS_MS = [10 * MINUTE, HOUR, 3 * HOUR, 8 * HOUR, 20 * HOUR];

const answerSchema = z.object({
  stepId: z.string(),
  saveAs: z.string(),
  value: z.string(),
  option: z.number().nullable(),
  inputId: z.string(),
  at: z.string(),
});
export type FlowAnswer = z.infer<typeof answerSchema>;

export function readAnswers(value: unknown): FlowAnswer[] {
  const parsed = z.array(answerSchema).safeParse(value);
  return parsed.success ? parsed.data : [];
}

type Tx = Prisma.TransactionClient;
type Decision =
  | { kind: "ignore" }
  | { kind: "handled" }
  | { kind: "busy" }
  | { kind: "run"; runId: string };

const IGNORE: Decision = { kind: "ignore" };
const HANDLED: Decision = { kind: "handled" };

function describe(error: unknown) {
  return error instanceof Error
    ? `${error.name}${"code" in error ? ` ${String(error.code)}` : ""}: ${error.message}`
    : "Unknown error";
}

/** One decision at a time per person, retried while another one is sending. */
async function decide(
  accountId: string,
  contactId: string,
  choose: (tx: Tx) => Promise<Decision>
): Promise<Decision> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const decision = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${accountId}:${contactId}`}, 0))`;
      return choose(tx);
    });
    if (decision.kind !== "busy") return decision;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("The previous step of this conversation is still being sent");
}

/** The flows that are on for an account. Everything else is skipped without them. */
function activeFlows(instagramId: string, connectionId?: string) {
  return prisma.flow.findMany({
    where: {
      isActive: true,
      ...(connectionId ? { instagramAccountId: connectionId } : {}),
      instagramAccount: { instagramId },
    },
    orderBy: { createdAt: "asc" },
  });
}

function openRun(tx: Tx, accountId: string, contactId: string, now: Date) {
  return tx.flowRun.findFirst({
    where: {
      instagramAccountId: accountId,
      contactId,
      status: { in: ["ACTIVE", "WAITING"] },
      updatedAt: { gt: new Date(now.getTime() - WINDOW_MS) },
      flow: { isActive: true },
    },
    orderBy: { createdAt: "desc" },
  });
}

async function start(
  tx: Tx,
  flow: Flow,
  contactId: string,
  inputId: string,
  contactName?: string | null
): Promise<Decision> {
  const steps = parseSteps(flow.steps);
  if (!steps) {
    console.error(`[Flows] Flow ${flow.id} has steps that cannot be read`);
    return IGNORE;
  }
  // Whatever was open ends here: a person follows one conversation at a time.
  await tx.flowRun.updateMany({
    where: { instagramAccountId: flow.instagramAccountId, contactId, status: "WAITING" },
    data: { status: "DONE" },
  });
  const run = await tx.flowRun.create({
    data: {
      flowId: flow.id,
      instagramAccountId: flow.instagramAccountId,
      contactId,
      contactName: contactName ?? null,
      steps: steps as unknown as Prisma.InputJsonValue,
      stepId: steps[0].id,
      startedBy: inputId,
      lastInputId: inputId,
    },
  });
  return { kind: "run", runId: run.id };
}

async function answer(
  tx: Tx,
  run: FlowRun,
  step: Extract<FlowStep, { type: "question" }>,
  resolved: Resolved,
  inputId: string,
  now: Date
): Promise<Decision> {
  const answers: FlowAnswer[] = [
    ...readAnswers(run.answers),
    {
      stepId: step.id,
      saveAs: step.saveAs,
      value: resolved.value,
      option: resolved.option,
      inputId,
      at: now.toISOString(),
    },
  ];
  await tx.flowRun.update({
    where: { id: run.id },
    data: {
      status: "ACTIVE",
      stepId: resolved.next,
      position: { increment: 1 },
      lastInputId: inputId,
      handedOffAt: null,
      alertedAt: null,
      answers: answers as unknown as Prisma.InputJsonValue,
    },
  });
  return { kind: "run", runId: run.id };
}

export interface FlowInput {
  instagramAccountId: string;
  accountConnectionId?: string;
  contactId: string;
  /** Instagram's id for the message or tap. */
  inputId: string;
  /** The queue will not try again: record the failure instead of waiting. */
  lastAttempt: boolean;
}

/** Returns true when a flow took the message, so campaigns leave it alone. */
export async function handleFlowMessage(input: FlowInput & { text: string }): Promise<boolean> {
  const flows = await activeFlows(input.instagramAccountId, input.accountConnectionId);
  if (flows.length === 0) return false;
  const accountId = flows[0].instagramAccountId;
  const { contactId, inputId, text } = input;
  const byKeyword = flows.filter((flow) => flow.trigger === "KEYWORD");

  const decision = await decide(accountId, contactId, async (tx) => {
    const now = new Date();
    // The same message again (a retry): carry on where it was left.
    const known = await tx.flowRun.findFirst({
      where: {
        instagramAccountId: accountId,
        contactId,
        OR: [{ startedBy: inputId }, { lastInputId: inputId }],
      },
      select: { id: true },
    });
    if (known) return { kind: "run", runId: known.id };

    const contact = await tx.flowContact.upsert({
      where: { instagramAccountId_contactId: { instagramAccountId: accountId, contactId } },
      create: { instagramAccountId: accountId, contactId, lastInboundAt: now },
      update: { lastInboundAt: now },
    });
    const open = await openRun(tx, accountId, contactId, now);
    if (open?.status === "ACTIVE") return { kind: "busy" };
    const steps = open ? parseSteps(open.steps) : null;
    const step = steps ? findStep(steps, open?.stepId) : undefined;
    const question = step?.type === "question" ? step : undefined;
    const resume = () =>
      tx.flowContact.update({
        where: { id: contact.id },
        data: { pausedUntil: null, optedOutAt: null },
      });

    // 1. The text of a button on screen, typed instead of tapped.
    if (open && question && optionIndex(question, text) >= 0) {
      await resume();
      return answer(tx, open, question, resolveText(question, text), inputId, now);
    }
    // 2. The word on its own always works, even after a person stepped in:
    //    nobody writes it alone by accident.
    const exact = byKeyword.find((flow) => isExactKeyword(text, flow.keywords));
    if (exact) {
      const repeated =
        open?.flowId === exact.id &&
        readAnswers(open.answers).length === 0 &&
        now.getTime() - open.createdAt.getTime() < REPEAT_MS;
      if (repeated) return HANDLED;
      await resume();
      return start(tx, exact, contactId, inputId);
    }
    // 3. A person is answering this conversation.
    if (contact.pausedUntil && contact.pausedUntil > now) return IGNORE;
    // 4. The answer to a question.
    if (open && question) {
      if (isOptOut(text)) {
        await tx.flowRun.update({ where: { id: open.id }, data: { status: "DONE" } });
        await tx.flowContact.update({ where: { id: contact.id }, data: { optedOutAt: now } });
        return HANDLED;
      }
      const campaigns = await tx.automation.findMany({
        where: { instagramAccountId: accountId, isActive: true, dmTriggerEnabled: true },
        select: { keywords: true },
      });
      if (campaigns.some((campaign) => isExactKeyword(text, campaign.keywords))) return IGNORE;
      return answer(tx, open, question, resolveText(question, text), inputId, now);
    }
    // 5. The word inside a longer message, unless they were just through it.
    if (contact.optedOutAt) return IGNORE;
    const mentioned = byKeyword.find(
      (flow) => matchKeywords(text, flow.keywords, flow.wholeWordMatch).matched
    );
    if (!mentioned) return IGNORE;
    const recent = await tx.flowRun.count({
      where: {
        flowId: mentioned.id,
        contactId,
        createdAt: { gt: new Date(now.getTime() - WINDOW_MS) },
      },
    });
    return recent > 0 ? IGNORE : start(tx, mentioned, contactId, inputId);
  });

  if (decision.kind === "run") await advanceOrFail(decision.runId, input.lastAttempt);
  await watchForFollow(flows, contactId);
  return decision.kind !== "ignore";
}

/** Returns true when the tap was on a flow's button. */
export async function handleFlowTap(input: FlowInput & { payload: string }): Promise<boolean> {
  const tap = parsePayload(input.payload);
  const flows = await activeFlows(input.instagramAccountId, input.accountConnectionId);
  if (flows.length === 0) return tap !== null;
  const accountId = flows[0].instagramAccountId;
  const { contactId, inputId } = input;
  if (!tap) {
    // A campaign's button: not ours to answer, but it is contact all the same.
    const now = new Date();
    await prisma.flowContact.upsert({
      where: { instagramAccountId_contactId: { instagramAccountId: accountId, contactId } },
      create: { instagramAccountId: accountId, contactId, lastInboundAt: now },
      update: { lastInboundAt: now },
    });
    await watchForFollow(flows, contactId);
    return false;
  }

  const decision = await decide(accountId, contactId, async (tx) => {
    const now = new Date();
    const run = await tx.flowRun.findFirst({
      where: { id: tap.runId, instagramAccountId: accountId, contactId, flow: { isActive: true } },
    });
    if (!run) return HANDLED;
    if (run.lastInputId === inputId) return { kind: "run", runId: run.id };
    if (run.status === "ACTIVE") return { kind: "busy" };
    const answers = readAnswers(run.answers);
    if (answers.some((given) => given.inputId === inputId)) return HANDLED;
    const last = answers.at(-1);
    if (
      last?.stepId === tap.stepId &&
      last.option === tap.option &&
      now.getTime() - Date.parse(last.at) < REPEAT_MS
    )
      return HANDLED;
    const steps = parseSteps(run.steps);
    const step = steps ? findStep(steps, tap.stepId) : undefined;
    const option = step?.type === "question" ? step.options[tap.option] : undefined;
    if (step?.type !== "question" || !option) return HANDLED;
    // Any button still on screen works, also one from an earlier question or
    // after the conversation ended: the tap itself reopens the 24 h.
    await tx.flowContact.upsert({
      where: { instagramAccountId_contactId: { instagramAccountId: accountId, contactId } },
      create: { instagramAccountId: accountId, contactId, lastInboundAt: now },
      update: { lastInboundAt: now, pausedUntil: null, optedOutAt: null },
    });
    await tx.flowRun.updateMany({
      where: { instagramAccountId: accountId, contactId, status: "WAITING", id: { not: run.id } },
      data: { status: "DONE" },
    });
    return answer(
      tx,
      run,
      step,
      { value: option.title, option: tap.option, next: option.next },
      inputId,
      now
    );
  });

  if (decision.kind === "run") await advanceOrFail(decision.runId, input.lastAttempt);
  await watchForFollow(flows, contactId);
  return true;
}

async function advanceOrFail(runId: string, lastAttempt: boolean) {
  try {
    await advance(runId);
  } catch (error) {
    if (lastAttempt)
      await prisma.flowRun.updateMany({
        where: { id: runId, status: "ACTIVE" },
        data: { status: "FAILED", errorMessage: describe(error) },
      });
    throw error;
  }
}

/** Sends steps until the flow waits for an answer, hands over or ends. */
async function advance(runId: string) {
  let context: InstagramContext | null = null;
  for (let sent = 0; sent <= MAX_STEPS; sent += 1) {
    const run = await prisma.flowRun.findUnique({
      where: { id: runId },
      include: { instagramAccount: true },
    });
    if (!run || run.status !== "ACTIVE") return;
    const move = async (data: Prisma.FlowRunUpdateManyMutationInput) =>
      (
        await prisma.flowRun.updateMany({
          where: { id: run.id, status: "ACTIVE", position: run.position },
          data,
        })
      ).count === 1;

    if (run.stepId === null) {
      await move({ status: "DONE" });
      return;
    }
    const step = findStep(parseSteps(run.steps) ?? [], run.stepId);
    if (!step) {
      await move({ status: "FAILED", errorMessage: `Step ${run.stepId} is missing` });
      return;
    }

    if (step.text) {
      const contact = await prisma.flowContact.findUnique({
        where: {
          instagramAccountId_contactId: {
            instagramAccountId: run.instagramAccountId,
            contactId: run.contactId,
          },
        },
        select: { lastInboundAt: true },
      });
      if (!contact?.lastInboundAt || Date.now() - contact.lastInboundAt.getTime() >= WINDOW_MS) {
        await move({ status: "EXPIRED" });
        return;
      }
      if (!hasInstagramCredentials(run.instagramAccount))
        throw new Error("No Instagram access token available");
      context ??= await createInstagramContext(run.instagramAccount, `flow:${run.id}:${run.position}`);
      let name = run.contactName;
      if (!name) {
        name = await resolveRecipientName({
          context,
          workspaceId: run.instagramAccount.workspaceId,
          recipientId: run.contactId,
        });
        if (name)
          await prisma.flowRun.update({ where: { id: run.id }, data: { contactName: name } });
      }
      await deliver({ run, step, context, name });
    }

    if (step.type === "question") {
      await move({ status: "WAITING" });
      return;
    }
    if (step.type === "handoff") {
      if (await move({ status: "HUMAN", handedOffAt: new Date() }))
        await prisma.flowContact.updateMany({
          where: { instagramAccountId: run.instagramAccountId, contactId: run.contactId },
          data: { pausedUntil: new Date(Date.now() + HUMAN_PAUSE_MS) },
        });
      return;
    }
    if (!(await move({ stepId: step.next, position: { increment: 1 } }))) return;
  }
}

async function deliver({
  run,
  step,
  context,
  name,
}: {
  run: FlowRun & { instagramAccount: { instagramId: string; workspaceId: string } };
  step: FlowStep;
  context: InstagramContext;
  name: string | null;
}) {
  const id = `${run.id}:${run.position}`;
  try {
    await prisma.flowSend.create({ data: { id, runId: run.id } });
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002")
      throw error;
    // Only a send Instagram refused outright may go again.
    const retry = await prisma.flowSend.updateMany({
      where: { id, status: "FAILED" },
      data: { status: "PENDING", errorMessage: null },
    });
    if (retry.count === 0) {
      await prisma.flowSend.updateMany({
        where: { id, status: "PENDING" },
        data: {
          status: "UNCONFIRMED",
          errorMessage: "The worker stopped while sending; not sent again to avoid a duplicate",
        },
      });
      return;
    }
  }

  const usage = await reserveWorkspaceDMSend(run.instagramAccount.workspaceId);
  const to = {
    context,
    instagramAccountId: run.instagramAccount.instagramId,
    userId: run.contactId,
  };
  const text = renderFlowText(step.text, name);
  let messageId: string | undefined;
  try {
    const result =
      step.type === "message" && step.links.length > 0
        ? await sendDirectMessageWithLinkButton({ ...to, text, buttons: step.links })
        : step.type === "question" && step.options.length > 0
          ? await sendDirectMessageWithReplyButtons({
              ...to,
              text,
              buttons: step.options.map((option, index) => ({
                title: option.title,
                payload: buildPayload(run.id, step.id, index),
              })),
            })
          : await sendDirectMessage({ ...to, message: text });
    messageId = result.message_id;
  } catch (raw) {
    const error = classifySendError(raw);
    const unconfirmed = isDeliveryUnconfirmed(error);
    await releaseWorkspaceDMReservation(run.instagramAccount.workspaceId, usage.periodStart);
    await prisma.flowSend.update({
      where: { id },
      data: { status: unconfirmed ? "UNCONFIRMED" : "FAILED", errorMessage: describe(error) },
    });
    if (unconfirmed) return;
    throw error;
  }
  // Outside the try: a database hiccup here must not read as a refused send.
  await prisma.flowSend.update({ where: { id }, data: { status: "SENT", messageId } });
}

// ─── Welcome for someone who starts following ────────────────────────────────

/**
 * Instagram does not tell apps like this one when someone follows. It does
 * answer whether a given person follows, as long as they have written or tapped
 * something. So whoever makes contact without following yet is looked at again
 * a few times before the 24 h run out.
 */
async function watchForFollow(flows: Flow[], contactId: string) {
  if (!flows.some((flow) => flow.trigger === "FOLLOW")) return;
  const accountId = flows[0].instagramAccountId;
  try {
    const contact = await prisma.flowContact.findUnique({
      where: { instagramAccountId_contactId: { instagramAccountId: accountId, contactId } },
      include: { instagramAccount: true },
    });
    if (!contact || contact.welcomedAt || contact.optedOutAt || contact.follows === true) return;
    let follows: boolean | null = contact.follows;
    if (follows === null) {
      const context = await createInstagramContext(contact.instagramAccount);
      follows = await getUserFollowStatus({ context, recipientId: contactId });
    }
    await prisma.flowContact.update({
      where: { id: contact.id },
      data: {
        follows,
        followChecks: 0,
        followCheckAt: follows === false ? new Date(Date.now() + FOLLOW_CHECKS_MS[0]) : null,
      },
    });
  } catch (error) {
    // Never worth failing the reply that was already sent.
    console.warn("[Flows] Could not check whether someone follows:", describe(error));
  }
}

/** Runs every few minutes in the worker. */
export async function sweepFlows() {
  const now = new Date();
  await prisma.flowRun.updateMany({
    where: { status: "WAITING", updatedAt: { lt: new Date(now.getTime() - WINDOW_MS) } },
    data: { status: "EXPIRED" },
  });
  const flows = await prisma.flow.findMany({
    where: { trigger: "FOLLOW", isActive: true },
    orderBy: { createdAt: "asc" },
  });
  const byAccount = new Map<string, Flow>();
  for (const flow of flows)
    if (!byAccount.has(flow.instagramAccountId)) byAccount.set(flow.instagramAccountId, flow);

  let welcomed = 0;
  for (const [accountId, flow] of byAccount) {
    const due = await prisma.flowContact.findMany({
      where: {
        instagramAccountId: accountId,
        follows: false,
        welcomedAt: null,
        followCheckAt: { lte: now },
      },
      include: { instagramAccount: true },
      orderBy: { followCheckAt: "asc" },
      take: 50,
    });
    if (due.length === 0) continue;
    const context = await createInstagramContext(due[0].instagramAccount);
    for (const contact of due) {
      try {
        if (await welcomeIfFollowing(flow, contact, context, now)) welcomed += 1;
      } catch (error) {
        console.error(`[Flows] Welcome failed for contact ${contact.id}:`, describe(error));
      }
    }
  }
  return welcomed;
}

async function welcomeIfFollowing(
  flow: Flow,
  contact: Prisma.FlowContactGetPayload<object>,
  context: InstagramContext,
  now: Date
): Promise<boolean> {
  const later = (at: Date | null, checks = contact.followChecks) =>
    prisma.flowContact.update({
      where: { id: contact.id },
      data: { followCheckAt: at, followChecks: checks },
    });
  // An hour of margin, so the welcome never lands on a closed window.
  const closes = (contact.lastInboundAt?.getTime() ?? 0) + WINDOW_MS - HOUR;
  if (now.getTime() >= closes || contact.optedOutAt) {
    await later(null);
    return false;
  }
  const paused = contact.pausedUntil !== null && contact.pausedUntil > now;
  const talking = await openRun(prisma, contact.instagramAccountId, contact.contactId, now);
  if (paused || talking) {
    await later(new Date(now.getTime() + HOUR));
    return false;
  }
  const follows = await getUserFollowStatus({ context, recipientId: contact.contactId });
  if (follows !== true) {
    const checks = contact.followChecks + 1;
    const wait = FOLLOW_CHECKS_MS[checks];
    await later(wait ? new Date((contact.lastInboundAt?.getTime() ?? 0) + wait) : null, checks);
    return false;
  }
  const claimed = await prisma.flowContact.updateMany({
    where: { id: contact.id, welcomedAt: null },
    data: { follows: true, welcomedAt: now, followCheckAt: null },
  });
  if (claimed.count === 0) return false;
  const decision = await decide(contact.instagramAccountId, contact.contactId, (tx) =>
    start(tx, flow, contact.contactId, `follow:${contact.contactId}`)
  );
  if (decision.kind !== "run") return false;
  await advanceOrFail(decision.runId, true);
  return true;
}
