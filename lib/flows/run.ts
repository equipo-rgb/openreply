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
  sendDirectMessageAudio,
  sendDirectMessageWithLinkButton,
  sendDirectMessageWithReplyButtons,
  type InstagramContext,
} from "@/lib/instagram/provider";
import { matchKeywords } from "@/lib/utils/keyword-matcher";
import { openTurn, queueTurn, type OpenTurn } from "./ai-queue";
import { audioUrl, sweepAudios } from "./audios";
import {
  audioOf,
  audioText,
  buildPayload,
  findStep,
  isExactKeyword,
  isOptOut,
  MAX_STEPS,
  normalize,
  optionIndex,
  parsePayload,
  parseSteps,
  renderFlowText,
  resolveText,
  type FlowStep,
  type Resolved,
} from "./definition";
import { HUMAN_PAUSE_MS, noteAutomaticAudio } from "./human-reply";
import { trackButtons } from "./links";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Instagram only lets an account write for 24 h after the person's last message. */
export const WINDOW_MS = 24 * HOUR;
/** The same person repeating the word, or tapping twice, within this is one go. */
const REPEAT_MS = 60_000;
/** A conversation nobody asked for by its word does not come back before this. */
export const UNASKED_MS = 30 * 24 * HOUR;
/** Someone talking to the AI can take days to come back, and it picks up the thread. */
export const AI_MEMORY_MS = 7 * 24 * HOUR;
/** A run still marked as sending after this lost its worker: retries are long over. */
const ORPHAN_MS = HOUR;
/** When to look again whether someone who wrote has started following. */
export const FOLLOW_CHECKS_MS = [10 * MINUTE, HOUR, 3 * HOUR, 8 * HOUR, 20 * HOUR];

const LOST_SEND = "The worker stopped while sending; not sent again to avoid a duplicate";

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
  | { kind: "turn"; turn: OpenTurn }
  | { kind: "run"; runId: string };

export const IGNORE: Decision = { kind: "ignore" };
const HANDLED: Decision = { kind: "handled" };

export function describe(error: unknown) {
  return error instanceof Error
    ? `${error.name}${"code" in error ? ` ${String(error.code)}` : ""}: ${error.message}`
    : "Unknown error";
}

/** Held until the transaction ends. */
export const lockPerson = (tx: Tx, accountId: string, contactId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${accountId}:${contactId}`}, 0))`;

/** One decision at a time per person, retried while another one is sending. */
export async function decide(
  accountId: string,
  contactId: string,
  choose: (tx: Tx) => Promise<Decision>
): Promise<Decision> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const decision = await prisma.$transaction(async (tx) => {
      await lockPerson(tx, accountId, contactId);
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

export function openRun(tx: Tx, accountId: string, contactId: string, now: Date) {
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

/** The one reminder a conversation may send (lib/flows/nudge.ts). */
export const nudgeId = (runId: string) => `${runId}:nudge`;

/** Left waiting in an AI box for more than a day, but not for good. */
function isAsleep(run: FlowRun & { flow: { isActive: boolean } }, now: Date) {
  if ((run.status !== "WAITING" && run.status !== "EXPIRED") || !run.flow.isActive) return false;
  if (now.getTime() - run.updatedAt.getTime() >= AI_MEMORY_MS) return false;
  return findStep(parseSteps(run.steps) ?? [], run.stepId)?.type === "ai";
}

const latestRun = (tx: Tx, instagramAccountId: string, contactId: string) =>
  tx.flowRun.findFirst({
    where: { instagramAccountId, contactId },
    orderBy: { createdAt: "desc" },
    include: { flow: { select: { isActive: true } } },
  });

export async function start(
  tx: Tx,
  flow: Flow,
  contactId: string,
  inputId: string,
  { opening = null, contactName = null }: { opening?: string | null; contactName?: string | null } = {}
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
      contactName,
      opening: opening?.trim().slice(0, 500) || null,
      steps: steps as unknown as Prisma.InputJsonValue,
      stepId: steps[0].id,
      startedBy: inputId,
      lastInputId: inputId,
    },
  });
  return { kind: "run", runId: run.id };
}

export async function hadRecently(tx: Tx, flowId: string, contactId: string, within: number) {
  const createdAt = { gt: new Date(Date.now() - within) };
  return (await tx.flowRun.count({ where: { flowId, contactId, createdAt } })) > 0;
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
export async function handleFlowMessage(
  input: FlowInput & {
    text: string;
    /** When Instagram delivered it. A retry can come long after that. */
    receivedAt: Date;
    /** Written as an answer to a story. */
    toStory?: boolean;
    /** A photo or the like: `text` only says what it was. */
    media?: boolean;
  }
): Promise<boolean> {
  const flows = await activeFlows(input.instagramAccountId, input.accountConnectionId);
  if (flows.length === 0) return false;
  const accountId = flows[0].instagramAccountId;
  const { contactId, inputId, text, receivedAt } = input;
  const forStories = input.toStory ? flows.filter((flow) => flow.trigger === "STORY") : [];
  // Answering a story, the conversations made for that go first.
  const byKeyword = [
    ...forStories.filter((flow) => !flow.matchAll),
    ...flows.filter((flow) => flow.trigger === "KEYWORD"),
  ];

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
    const latest = await latestRun(tx, accountId, contactId);
    if (latest && readAnswers(latest.answers).some((given) => given.inputId === inputId))
      return HANDLED;

    const contact = await tx.flowContact.upsert({
      where: { instagramAccountId_contactId: { instagramAccountId: accountId, contactId } },
      create: { instagramAccountId: accountId, contactId, lastInboundAt: now },
      update: { lastInboundAt: now },
    });
    const awake = await openRun(tx, accountId, contactId, now);
    const open = awake ?? (latest && isAsleep(latest, now) ? latest : null);
    const waiting = open?.status !== "ACTIVE" ? open : null;
    const steps = waiting ? parseSteps(waiting.steps) : null;
    const step = steps ? findStep(steps, waiting?.stepId) : undefined;
    // Written before the question went out, so it cannot be its answer. Happens
    // when a message is retried, or when several arrive in a row.
    const asked =
      waiting && step?.type === "question"
        ? await tx.flowSend.findUnique({
            where: { id: `${waiting.id}:${waiting.position}` },
            select: { createdAt: true },
          })
        : null;
    const stale = asked !== null && receivedAt < asked.createdAt;
    const question = step?.type === "question" && !stale ? step : undefined;
    const paused = contact.pausedUntil !== null && contact.pausedUntil > now;
    const onScreen = question !== undefined && optionIndex(question, text) >= 0;
    const exact = byKeyword.find((flow) => isExactKeyword(text, flow.keywords));
    const byMessage = () =>
      tx.automation.findMany({
        where: { instagramAccountId: accountId, isActive: true, dmTriggerEnabled: true },
        select: { keywords: true, wholeWordMatch: true, matchAnyWord: true },
      });
    const forCampaign = async () =>
      (await byMessage()).some((campaign) => isExactKeyword(text, campaign.keywords));
    // Days after the talk went quiet, a word of ours in what they write is a new request.
    const asksForSomethingElse = async () =>
      [...byKeyword.filter((flow) => flow.id !== waiting?.flowId), ...(await byMessage())].some((one) => matchKeywords(text, one.keywords, one.wholeWordMatch).matched);
    const resume = () =>
      tx.flowContact.update({
        where: { id: contact.id },
        data: { pausedUntil: null, optedOutAt: null },
      });

    // A photo only means something to the AI, which is told that there is one.
    if (input.media && open?.status !== "ACTIVE" && (paused || step?.type !== "ai")) return IGNORE;
    // 1. "Baja" counts at any moment, also while a step is being sent.
    if (!onScreen && !exact && isOptOut(text) && !(await forCampaign())) {
      await tx.flowContact.update({
        where: { id: contact.id },
        data: { optedOutAt: now, followCheckAt: null },
      });
      if (waiting)
        await tx.flowRun.update({ where: { id: waiting.id }, data: { status: "DONE" } });
      return open ? HANDLED : IGNORE;
    }
    if (open?.status === "ACTIVE") return { kind: "busy" };
    // 2. The text of a button on screen, typed instead of tapped.
    if (waiting && question && onScreen && !paused) {
      await resume();
      return answer(tx, waiting, question, resolveText(question, text), inputId, now);
    }
    // 3. The word on its own always works, even after a person stepped in:
    //    nobody writes it alone by accident.
    if (exact) {
      // An audio takes a while: they may have written the word meanwhile.
      const served = { flowId: exact.id, contactId, status: { not: "FAILED" as const }, createdAt: { gt: receivedAt } };
      if ((await tx.flowRun.count({ where: served })) > 0) return HANDLED;
      const again = await tx.flowRun.findFirst({
        where: {
          flowId: exact.id,
          contactId,
          status: { not: "FAILED" },
          createdAt: { gt: new Date(now.getTime() - REPEAT_MS) },
        },
        orderBy: { createdAt: "desc" },
      });
      if (again && !contact.optedOutAt && readAnswers(again.answers).length === 0) return HANDLED;
      await resume();
      return start(tx, exact, contactId, inputId, { opening: text });
    }
    // 4. A person is answering this conversation, or the message is an old one.
    if (paused || stale) return IGNORE;
    // 5. Talking to the AI: it answers in a while, to everything said by then.
    if (waiting && step?.type === "ai" && (awake || input.media || !(await asksForSomethingElse()))) {
      if (await forCampaign()) return IGNORE;
      const turn = await openTurn(tx, waiting, step.id, { id: inputId, text: text.trim().slice(0, 2000), at: now.toISOString() });
      if (!turn) return HANDLED;
      await tx.flowRun.update({ where: { id: waiting.id }, data: { status: "WAITING", lastInputId: inputId } });
      return { kind: "turn", turn };
    }
    // 6. The answer to a question.
    if (waiting && question) {
      if (await forCampaign()) return IGNORE;
      return answer(tx, waiting, question, resolveText(question, text), inputId, now);
    }
    // 7. The word inside a longer message, unless they were just through it.
    if (contact.optedOutAt) return IGNORE;
    const mentioned = byKeyword.find(
      (flow) => matchKeywords(text, flow.keywords, flow.wholeWordMatch).matched
    );
    if (mentioned)
      return (await hadRecently(tx, mentioned.id, contactId, WINDOW_MS))
        ? IGNORE
        : start(tx, mentioned, contactId, inputId, { opening: text });
    // 8. Any answer to a story. Not a lone emoji, nor what a campaign answers.
    const story = forStories.find((flow) => flow.matchAll);
    if (!story || normalize(text) === "") return IGNORE;
    const answered = (await byMessage()).some(
      (campaign) => campaign.matchAnyWord || matchKeywords(text, campaign.keywords, campaign.wholeWordMatch).matched
    );
    return answered || (await hadRecently(tx, story.id, contactId, UNASKED_MS))
      ? IGNORE
      : start(tx, story, contactId, inputId, { opening: text });
  });

  if (decision.kind === "run") await advanceOrFail(decision.runId, input.lastAttempt);
  if (decision.kind === "turn") await queueTurn(decision.turn);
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
      where: { id: tap.runId, instagramAccountId: accountId, contactId },
      include: { flow: { select: { isActive: true } } },
    });
    if (!run) return HANDLED;
    // Also when switched off meanwhile: `advance` is what closes it then.
    if (run.lastInputId === inputId) return { kind: "run", runId: run.id };
    if (!run.flow.isActive) return HANDLED;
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
    if (step?.type !== "question" || !option || option.url) return HANDLED;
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

/** Leaves the conversation to a person, and the bot out of it. */
export async function handOver(tx: Tx, run: FlowRun, extra: Prisma.FlowRunUpdateManyMutationInput = {}) {
  const now = new Date();
  const moved = await tx.flowRun.updateMany({
    where: { id: run.id, status: "ACTIVE", position: run.position },
    data: { alertedAt: null, ...extra, status: "HUMAN", handedOffAt: now },
  });
  if (moved.count === 0) return false;
  await tx.flowContact.updateMany({
    where: { instagramAccountId: run.instagramAccountId, contactId: run.contactId },
    data: { pausedUntil: new Date(now.getTime() + HUMAN_PAUSE_MS) },
  });
  return true;
}

/**
 * An audio that could not be understood. True when a conversation was open:
 * whoever sent it is waiting, so a person takes it from there.
 */
export async function handleUnheard({
  instagramAccountId,
  contactId,
  inputId,
  receivedAt,
}: {
  instagramAccountId: string;
  contactId: string;
  inputId: string;
  receivedAt: Date;
}): Promise<boolean> {
  const decision = await decide(instagramAccountId, contactId, async (tx) => {
    const now = new Date();
    const latest = await latestRun(tx, instagramAccountId, contactId);
    const run = (await openRun(tx, instagramAccountId, contactId, now)) ?? (latest && isAsleep(latest, now) ? latest : null);
    if (!run) return IGNORE;
    if (run.status === "ACTIVE") return { kind: "busy" };
    const contact = await tx.flowContact.findUnique({
      where: { instagramAccountId_contactId: { instagramAccountId, contactId } },
    });
    if (contact?.optedOutAt || (contact?.pausedUntil && contact.pausedUntil > now)) return IGNORE;
    // Listening takes a while: if the conversation has gone on since, nobody waits for this.
    // The reminder does not count: it is precisely for those who seem to have gone.
    const later = { runId: run.id, createdAt: { gt: receivedAt }, id: { not: nudgeId(run.id) } };
    if (run.createdAt > receivedAt || (await tx.flowSend.count({ where: later })) > 0) return IGNORE;
    const reason: FlowAnswer = {
      stepId: run.stepId ?? "",
      saveAs: "Motivo",
      value: "Ha mandado un audio que no se entiende",
      option: null,
      inputId,
      at: now.toISOString(),
    };
    await tx.flowRun.update({ where: { id: run.id }, data: { status: "ACTIVE" } });
    await handOver(tx, run, { answers: [...readAnswers(run.answers), reason] as unknown as Prisma.InputJsonValue });
    await tx.aiTurn.updateMany({
      where: { runId: run.id, status: { in: ["WAITING", "THINKING", "REVIEW"] } },
      data: { status: "DISCARDED" },
    });
    return HANDLED;
  });
  return decision.kind === "handled";
}

export async function tagContact(tx: Tx, instagramAccountId: string, contactId: string, tags: string[]) {
  for (const tag of new Set(tags))
    await tx.flowContact.updateMany({
      where: { instagramAccountId, contactId, NOT: { tags: { has: tag } } },
      data: { tags: { push: tag } },
    });
}

export async function advanceOrFail(runId: string, lastAttempt: boolean) {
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
      include: { instagramAccount: true, flow: { select: { isActive: true } } },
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

    if (step.tag) await tagContact(prisma, run.instagramAccountId, run.contactId, [step.tag]);
    if (step.type === "ai") {
      // Opened together with the wait, so whatever they write next finds it.
      const turn = await prisma.$transaction(async (tx) => {
        const moved = await tx.flowRun.updateMany({
          where: { id: run.id, status: "ACTIVE", position: run.position },
          data: { status: "WAITING" },
        });
        return moved.count === 1 ? openTurn(tx, run, step.id, null) : null;
      });
      if (turn) await queueTurn(turn);
      return;
    }

    if (step.text || audioOf(step)) {
      const contact = await prisma.flowContact.findUnique({
        where: {
          instagramAccountId_contactId: {
            instagramAccountId: run.instagramAccountId,
            contactId: run.contactId,
          },
        },
        select: { lastInboundAt: true, pausedUntil: true, optedOutAt: true },
      });
      // Looked at before every send: between two steps, or before a retry,
      // someone may have answered by hand, asked to stop or switched this off.
      const paused = contact?.pausedUntil && contact.pausedUntil.getTime() > Date.now();
      if (!run.flow.isActive || paused || contact?.optedOutAt) {
        await move({ status: "DONE" });
        return;
      }
      if (!contact?.lastInboundAt || Date.now() - contact.lastInboundAt.getTime() >= WINDOW_MS) {
        await move({ status: "EXPIRED" });
        return;
      }
      const connection = await connect(run, context);
      context = connection.context;
      await deliver({ run, step, ...connection });
    }

    if (step.type === "question") {
      await move({ status: "WAITING" });
      return;
    }
    if (step.type === "handoff") {
      await prisma.$transaction((tx) => handOver(tx, run));
      return;
    }
    if (!(await move({ stepId: step.next, position: { increment: 1 } }))) return;
  }
}

export type RunWithAccount = Prisma.FlowRunGetPayload<{ include: { instagramAccount: true } }>;

export async function connect(run: RunWithAccount, open: InstagramContext | null = null) {
  if (!hasInstagramCredentials(run.instagramAccount))
    throw new Error("No Instagram access token available");
  const context =
    open ?? (await createInstagramContext(run.instagramAccount, `flow:${run.id}:${run.position}`));
  let name = run.contactName;
  if (!name) {
    name = await resolveRecipientName({
      context,
      workspaceId: run.instagramAccount.workspaceId,
      recipientId: run.contactId,
    });
    if (name) await prisma.flowRun.update({ where: { id: run.id }, data: { contactName: name } });
  }
  return { context, name };
}

/** Writes a send down before it leaves. False when it must not go again. */
async function claimSend(id: string, runId: string, text: string): Promise<boolean> {
  try {
    await prisma.flowSend.create({ data: { id, runId, text } });
    return true;
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002")
      throw error;
  }
  // Only a send Instagram refused outright may go again.
  const retry = await prisma.flowSend.updateMany({
    where: { id, status: "FAILED" },
    data: { status: "PENDING", errorMessage: null, text },
  });
  if (retry.count > 0) return true;
  await prisma.flowSend.updateMany({
    where: { id, status: "PENDING" },
    data: { status: "UNCONFIRMED", errorMessage: LOST_SEND },
  });
  return false;
}

type Recipient = { context: InstagramContext; instagramAccountId: string; userId: string };

async function deliver({
  run,
  step,
  context,
  name,
}: {
  run: RunWithAccount;
  step: Exclude<FlowStep, { type: "ai" }>;
  context: InstagramContext;
  name: string | null;
}) {
  const text = renderFlowText(step.text, name);
  const audio = audioOf(step);
  if (audio) {
    // Looked for before the send is written down: without it nothing has gone out.
    const url = await audioUrl(audio.id, run.instagramAccount);
    return sendOnce(run, context, audioText(text), async (to) => {
      await noteAutomaticAudio(to.instagramAccountId, to.userId);
      return sendDirectMessageAudio({ ...to, url });
    });
  }
  const links = step.type === "message" ? await trackButtons(run, step.id, step.links) : [];
  const options = step.type === "question" ? await trackButtons(run, step.id, step.options) : [];
  return sendOnce(run, context, text, (to) =>
    links.length > 0
      ? sendDirectMessageWithLinkButton({ ...to, text, buttons: links })
      : options.length > 0
        ? sendDirectMessageWithReplyButtons({
            ...to,
            text,
            buttons: options.map((option, index) =>
              option.url
                ? { title: option.title, url: option.url }
                : { title: option.title, payload: buildPayload(run.id, step.id, index) }
            ),
          })
        : sendDirectMessage({ ...to, message: text })
  );
}

/** Sends one message for the run's current position, and never a second one. */
export async function sendOnce(
  run: RunWithAccount,
  context: InstagramContext,
  text: string,
  send: (to: Recipient) => Promise<{ message_id?: string }>,
  id = `${run.id}:${run.position}`
) {
  const { workspaceId } = run.instagramAccount;
  // Before writing the send down: if this fails, nothing says it went out.
  const usage = await reserveWorkspaceDMSend(workspaceId);
  const release = () => releaseWorkspaceDMReservation(workspaceId, usage.periodStart);
  try {
    if (!(await claimSend(id, run.id, text))) {
      await release();
      return;
    }
  } catch (error) {
    await release();
    throw error;
  }

  const to = {
    context,
    instagramAccountId: run.instagramAccount.instagramId,
    userId: run.contactId,
  };
  let messageId: string | undefined;
  try {
    const result = await send(to);
    messageId = result.message_id;
  } catch (raw) {
    const error = classifySendError(raw);
    const unconfirmed = isDeliveryUnconfirmed(error);
    await release();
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
  // A worker that stopped halfway leaves these behind, and while they look busy
  // nothing that person writes gets an answer.
  const orphaned = { lt: new Date(now.getTime() - ORPHAN_MS) };
  await prisma.flowSend.updateMany({
    where: { status: "PENDING", updatedAt: orphaned },
    data: { status: "UNCONFIRMED", errorMessage: LOST_SEND },
  });
  await prisma.flowRun.updateMany({
    where: { status: "ACTIVE", updatedAt: orphaned },
    data: { status: "FAILED", errorMessage: "The worker stopped before finishing this conversation" },
  });
  await sweepAudios();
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
    let context: InstagramContext;
    try {
      context = await createInstagramContext(due[0].instagramAccount);
    } catch (error) {
      // One account's expired access must not leave the others without theirs.
      console.error(`[Flows] Cannot check followers of account ${accountId}:`, describe(error));
      continue;
    }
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
  // Asking Instagram takes a while: look again under the lock before writing.
  const decision = await decide(contact.instagramAccountId, contact.contactId, async (tx) => {
    const fresh = await tx.flowContact.findUnique({ where: { id: contact.id } });
    const current = await tx.flow.findUnique({ where: { id: flow.id } });
    if (!fresh || fresh.welcomedAt || fresh.optedOutAt || !current?.isActive) return IGNORE;
    const busy =
      (fresh.pausedUntil !== null && fresh.pausedUntil > new Date()) ||
      (await openRun(tx, fresh.instagramAccountId, fresh.contactId, now));
    if (busy) {
      await tx.flowContact.update({
        where: { id: fresh.id },
        data: { followCheckAt: new Date(now.getTime() + HOUR) },
      });
      return IGNORE;
    }
    await tx.flowContact.update({
      where: { id: fresh.id },
      data: { follows: true, welcomedAt: now, followCheckAt: null },
    });
    return start(tx, current, fresh.contactId, `follow:${fresh.contactId}`);
  });
  if (decision.kind !== "run") return false;
  await advanceOrFail(decision.runId, true);
  return true;
}
