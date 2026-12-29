/**
 * The AI's answers inside a conversation.
 *
 * Each one goes through the same steps: some time passes, Claude decides, the
 * decision is checked, someone approves it (or not, once it answers alone) and
 * it goes out. Whenever anything is missing or fails, the conversation is left
 * to a person: nobody stays waiting for a machine that will not answer.
 */
import { Prisma, type AiTurn } from "@/app/generated/prisma/client";
import { connectionOf } from "@/lib/ai/claude";
import { decideNext } from "@/lib/ai/decide";
import { readerKeyOf } from "@/lib/ai/openrouter";
import { sameQuestion } from "@/lib/ai/questions";
import { overBudget, recordReading, recordSpend, spentToday, defaults, introduce, type ModelId } from "@/lib/ai/settings";
import { NoAnswer, type Decision, type Line } from "@/lib/ai/think";
import { prisma } from "@/lib/db/client";
import { sendDirectMessage } from "@/lib/instagram/provider";
import { avisarPropuestas } from "@/lib/vigilancia/conversaciones";
import { readNotes, tellApart } from "@/lib/voice/notes";
import { queueTurn, readSaid } from "./ai-queue";
import { farewell, findStep, openingLine, parseSteps, type AiStep } from "./definition";
import { whatTheyTold } from "./known";
import { knownTags } from "./tags";
import {
  advanceOrFail,
  AI_MEMORY_MS,
  connect,
  decide,
  handOver,
  readAnswers,
  sendOnce,
  tagContact,
  WINDOW_MS,
  type FlowAnswer,
} from "./run";

/** A turn still "thinking" after this lost its worker. */
const STUCK_MS = 10 * 60_000;
/** Why it stops when the owner prefers to answer. */
export const OWNER_ANSWERS = "Has elegido contestar tú";

const withRun = { run: { include: { flow: true, instagramAccount: true } } } as const;
type Turn = Prisma.AiTurnGetPayload<{ include: typeof withRun }>;

const learnedOf = (turn: AiTurn) =>
  Array.isArray(turn.learned) ? (turn.learned as unknown as Decision["learned"]) : [];

/** Everything said lately with this person, in order. */
export async function readConversation(instagramAccountId: string, contactId: string): Promise<Line[]> {
  const runs = await prisma.flowRun.findMany({
    where: { instagramAccountId, contactId, updatedAt: { gt: new Date(Date.now() - AI_MEMORY_MS) } },
    include: {
      flow: { select: { trigger: true, keywords: true } },
      sends: { where: { status: { in: ["SENT", "UNCONFIRMED"] } } },
      aiTurns: true,
    },
  });
  const notes = await readNotes(instagramAccountId, contactId);
  // An audio says so: a word may have been misheard.
  const words = (id: string, text: string) => tellApart(notes, id, text).marked;
  const lines: Array<Line & { at: number }> = [];
  for (const run of runs) {
    const steps = parseSteps(run.steps) ?? [];
    lines.push({
      from: "person",
      at: run.createdAt.getTime(),
      text: openingLine(run.flow.trigger, run.opening && words(run.startedBy, run.opening), run.flow.keywords),
    });
    for (const send of run.sends)
      if (send.text) lines.push({ from: "account", at: send.createdAt.getTime(), text: send.text });
    for (const answer of readAnswers(run.answers))
      if (findStep(steps, answer.stepId)?.type === "question")
        lines.push({ from: "person", at: Date.parse(answer.at), text: words(answer.inputId, answer.value) });
    for (const turn of run.aiTurns)
      for (const said of readSaid(turn.said))
        lines.push({ from: "person", at: Date.parse(said.at), text: words(said.id, said.text) });
  }
  return lines.sort((a, b) => a.at - b.at).map(({ from, text }) => ({ from, text }));
}

export async function handleAiTurn({ turnId, lastAttempt }: { turnId: string; lastAttempt: boolean }): Promise<void> {
  const turn = await prisma.aiTurn.findUnique({ where: { id: turnId }, include: withRun });
  if (!turn) return;
  if (turn.status === "APPROVED") return carryOut(turn, lastAttempt);
  // Its answer went out but the box after it failed: this is that job again.
  if (turn.status === "SENT" && turn.action === "exit" && turn.run.status === "ACTIVE")
    return advanceOrFail(turn.runId, lastAttempt);
  if (turn.status !== "WAITING") return;
  // More was written meanwhile: its own job comes later.
  if (turn.dueAt.getTime() > Date.now() + 1000) return queueTurn(turn);
  const claimed = await prisma.aiTurn.updateMany({
    where: { id: turn.id, status: "WAITING", dueAt: turn.dueAt },
    data: { status: "THINKING" },
  });
  if (claimed.count === 0) return;

  const step = findStep(parseSteps(turn.run.steps) ?? [], turn.stepId);
  if (step?.type !== "ai" || !(await stillOpen(turn))) {
    await prisma.aiTurn.updateMany({ where: { id: turn.id, status: "THINKING" }, data: { status: "DISCARDED" } });
    return;
  }

  let decision: Decision;
  let autoSend = false;
  try {
    ({ decision, autoSend } = await consider(turn, step));
  } catch (error) {
    if (!(error instanceof NoAnswer) || (!error.final && !lastAttempt)) {
      await prisma.aiTurn.updateMany({ where: { id: turn.id, status: "THINKING" }, data: { status: "WAITING" } });
      if (!lastAttempt) throw error;
    }
    const reason = error instanceof NoAnswer ? error.message : "Ha fallado algo al contestar";
    decision = giveUp(turn, step, reason);
    autoSend = true;
  }

  // Saying nothing needs nobody's approval, and leaving it to a person already
  // reaches them as a notice: then the goodbye is the one they wrote, if any.
  // On the way to another box its words are only a courtesy: that box has its own.
  let review = !autoSend || decision.warning !== null;
  if (decision.action === "silence") review = false;
  if (decision.action === "exit" && autoSend && review) {
    decision = { ...decision, message: "", warning: null };
    review = false;
  }
  if (decision.action === "person" && review) {
    const goodbye = autoSend ? farewell(parseSteps(turn.run.steps) ?? [], turn.run.contactName) : "";
    decision = { ...decision, message: goodbye, warning: null };
    review = false;
  }
  const saved = await prisma.aiTurn.updateMany({
    where: { id: turn.id, status: { in: ["THINKING", "WAITING"] } },
    data: {
      status: review ? "REVIEW" : "APPROVED",
      action: decision.action,
      exit: decision.exit,
      reply: decision.message || null,
      learned: decision.learned as unknown as Prisma.InputJsonValue,
      tags: decision.tags,
      reason: decision.reason,
      warning: decision.warning,
    },
  });
  if (saved.count === 0) return;
  await noteDown(turn, decision);
  if (review) return avisarPropuestas();
  const fresh = await prisma.aiTurn.findUniqueOrThrow({ where: { id: turn.id }, include: withRun });
  await carryOut(fresh, lastAttempt);
}

/** What the owner gets out of it, whether the answer itself goes out or not. */
async function noteDown({ instagramAccountId, contactId, run }: Turn, { interest, unknown }: Decision) {
  try {
    if (interest)
      await prisma.flowContact.updateMany({
        where: { instagramAccountId, contactId },
        data: { aiInterest: interest.level, aiInterestWhy: interest.why || null, aiInterestAt: new Date() },
      });
    if (!unknown) return;
    // Compared here: what strangers ask must not reach anyone else's conversation.
    const noted = await prisma.openQuestion.findMany({
      where: { instagramAccountId },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { text: true },
    });
    const text = noted.find((other) => sameQuestion(other.text, unknown))?.text ?? unknown;
    // Not again once the owner has dealt with it, nor twice for the same person.
    const same = { instagramAccountId, text };
    const known = await prisma.openQuestion.count({ where: { ...same, OR: [{ contactId, closedAt: null }, { closedAt: { not: null } }] } });
    if (known === 0) await prisma.openQuestion.create({ data: { ...same, contactId, contactName: run.contactName } });
  } catch (error) {
    // The person is waiting for the answer, not for these notes.
    console.warn("[AI] Could not note down what it found out:", String(error));
  }
}

/** False once the person left the box, stopped it or someone took over. */
async function stillOpen(turn: Turn) {
  const { run } = turn;
  if (run.status !== "WAITING" || run.stepId !== turn.stepId || !run.flow.isActive) return false;
  const contact = await prisma.flowContact.findUnique({
    where: { instagramAccountId_contactId: { instagramAccountId: run.instagramAccountId, contactId: run.contactId } },
  });
  return (
    contact?.lastInboundAt != null &&
    Date.now() - contact.lastInboundAt.getTime() < WINDOW_MS &&
    !contact.optedOutAt &&
    !(contact.pausedUntil && contact.pausedUntil.getTime() > Date.now())
  );
}

async function consider(turn: Turn, step: AiStep): Promise<{ decision: Decision; autoSend: boolean }> {
  const { run } = turn;
  const { instagramAccountId, contactId } = turn;
  const settings = await prisma.aiSettings.findUnique({ where: { instagramAccountId } });
  const connection = connectionOf(settings);
  if (!settings || !connection) throw new NoAnswer("La IA no está conectada con Claude", true);

  const done = { status: { in: ["SENT" as const, "SILENT" as const] }, action: { not: null } };
  const inBox = await prisma.aiTurn.count({ where: { runId: run.id, stepId: step.id, ...done } });
  if (inBox >= step.maxMessages) throw new NoAnswer("Ha llegado al máximo de mensajes de esta caja", true);
  const recent = await prisma.aiTurn.findMany({
    where: { instagramAccountId, contactId, ...done, updatedAt: { gt: new Date(Date.now() - WINDOW_MS) } },
    select: { reply: true },
  });
  if (recent.length >= settings.maxPerPersonDay)
    throw new NoAnswer("Ha llegado al máximo de mensajes por persona de hoy", true);

  const earlier = await prisma.flowRun.findMany({
    where: { instagramAccountId, contactId },
    orderBy: { createdAt: "asc" },
    select: { answers: true },
  });
  const { decision, silent } = await decideNext({
    readerKey: readerKeyOf(settings),
    claudeCanAfford: !overBudget(settings, await spentToday(instagramAccountId)),
    onRead: (cost, settled) => recordReading(instagramAccountId, cost, settled),
    connection,
    username: run.instagramAccount.username,
    knowledge: { ...settings, model: settings.model as ModelId },
    step,
    tags: await knownTags(instagramAccountId),
    lines: await readConversation(instagramAccountId, contactId),
    resources: await resourcesOf(instagramAccountId, contactId),
    known: whatTheyTold(earlier.flatMap((other) => readAnswers(other.answers))).slice(-20),
    person: run.contactName,
    onCost: (cost) => recordSpend(instagramAccountId, cost),
  });
  // Nobody wrote anything for them: they are told goodbye with the owner's words.
  if (silent && decision.action === "person" && settings.autoSend)
    decision.message = farewell(parseSteps(run.steps) ?? [], run.contactName);
  // Once a day per person, and written by us so that it is never left out.
  if (decision.message && !silent && !recent.some((other) => other.reply))
    decision.message = introduce(settings.intro || defaults(run.instagramAccount.username).intro, decision.message);
  return { decision, autoSend: settings.autoSend };
}

/** Names of the campaigns that have already sent them something. */
async function resourcesOf(instagramAccountId: string, contactId: string) {
  const logs = await prisma.dmLog.findMany({
    where: { instagramAccountId, commenterId: contactId, status: "SENT" },
    distinct: ["automationId"],
    orderBy: { createdAt: "desc" },
    select: { automation: { select: { name: true } } },
    take: 15,
  });
  return logs.map((log) => log.automation.name);
}

/** The way out drawn for this in the box, or a person. */
function giveUp(turn: Turn, step: AiStep, reason: string): Decision {
  const target = findStep(parseSteps(turn.run.steps) ?? [], step.next);
  // Another AI box would stumble on the same thing.
  const drawn = target !== undefined && target.type !== "ai";
  return {
    action: drawn ? "exit" : "person",
    exit: null,
    message: "",
    learned: [],
    tags: [],
    reason,
    interest: null,
    unknown: null,
    warning: null,
  };
}

/** Does what was decided. Safe to repeat: a retry never sends twice. */
async function carryOut(turn: Turn, lastAttempt: boolean) {
  const taken = await decide(turn.instagramAccountId, turn.contactId, async (tx) => {
    const run = await tx.flowRun.findUnique({ where: { id: turn.runId } });
    if (!run || run.stepId !== turn.stepId) return { kind: "ignore" };
    // Left halfway by an earlier attempt of this same turn.
    if (run.status === "ACTIVE") return run.position === turn.position ? { kind: "run", runId: run.id } : { kind: "busy" };
    if (!(await stillOpen({ ...turn, run: { ...turn.run, ...run } }))) return { kind: "ignore" };
    await tx.flowRun.update({ where: { id: run.id }, data: { status: "ACTIVE" } });
    await tx.aiTurn.update({ where: { id: turn.id }, data: { position: run.position } });
    return { kind: "run", runId: run.id };
  });
  if (taken.kind !== "run") {
    await prisma.aiTurn.updateMany({ where: { id: turn.id, status: "APPROVED" }, data: { status: "DISCARDED" } });
    return;
  }

  const run = await prisma.flowRun.findUniqueOrThrow({
    where: { id: turn.runId },
    include: { instagramAccount: true },
  });
  try {
    if (turn.reply) {
      const { context } = await connect(run);
      const { reply } = turn;
      await sendOnce(run, context, reply, (to) => sendDirectMessage({ ...to, message: reply }));
    }
  } catch (error) {
    if (lastAttempt)
      await prisma.$transaction(async (tx) => {
        await handOver(tx, run, { answers: note(run.answers, turn, "Motivo", "El mensaje de la IA no ha salido") });
        await tx.aiTurn.update({ where: { id: turn.id }, data: { status: "DISCARDED" } });
      });
    throw error;
  }

  const step = findStep(parseSteps(run.steps) ?? [], turn.stepId) as AiStep;
  const goesOn = await prisma.$transaction(async (tx) => {
    let answers = readAnswers(run.answers);
    for (const { name, value } of learnedOf(turn)) answers = put(answers, turn, name, value);
    await tagContact(tx, run.instagramAccountId, run.contactId, turn.tags);
    const save = () => answers as unknown as Prisma.InputJsonValue;
    await tx.aiTurn.update({ where: { id: turn.id }, data: { status: turn.reply || turn.action === "exit" || turn.action === "person" ? "SENT" : "SILENT" } });
    if (turn.action === "person") {
      if (turn.reason) answers = put(answers, turn, "Motivo", turn.reason);
      await handOver(tx, run, {
        answers: save(),
        // Whoever has just chosen this does not need telling.
        ...(turn.reason === OWNER_ANSWERS ? { alertedAt: new Date() } : {}),
      });
      return false;
    }
    const where = { id: run.id, status: "ACTIVE" as const, position: run.position };
    if (turn.action === "exit") {
      const exit = turn.exit === null ? null : step.options[turn.exit];
      answers = put(answers, turn, exit ? "Camino" : "Motivo", exit ? exit.title : (turn.reason ?? ""));
      const moved = await tx.flowRun.updateMany({
        where,
        data: { stepId: exit ? exit.next : step.next, position: { increment: 1 }, answers: save() },
      });
      return moved.count === 1;
    }
    await tx.flowRun.updateMany({
      where,
      data: { status: "WAITING", ...(turn.reply ? { position: { increment: 1 } } : {}), answers: save() },
    });
    return false;
  });
  if (goesOn) await advanceOrFail(run.id, lastAttempt);
}

/** Keeps the latest value under each name. */
function put(answers: FlowAnswer[], turn: AiTurn, saveAs: string, value: string): FlowAnswer[] {
  return [
    ...answers.filter((answer) => !(answer.stepId === turn.stepId && answer.saveAs === saveAs)),
    { stepId: turn.stepId, saveAs, value, option: null, inputId: turn.id, at: new Date().toISOString() },
  ];
}

function note(current: unknown, turn: AiTurn, saveAs: string, value: string) {
  return put(readAnswers(current), turn, saveAs, value) as unknown as Prisma.InputJsonValue;
}

/** Runs every few minutes: what a lost job or a stopped worker left behind. */
export async function sweepAiTurns() {
  const now = Date.now();
  await prisma.aiTurn.updateMany({
    where: { status: "THINKING", updatedAt: { lt: new Date(now - STUCK_MS) } },
    data: { status: "WAITING" },
  });
  await prisma.aiTurn.updateMany({
    where: { status: { in: ["WAITING", "REVIEW"] }, run: { status: { notIn: ["ACTIVE", "WAITING"] } } },
    data: { status: "DISCARDED" },
  });
  const late = await prisma.aiTurn.findMany({
    where: {
      OR: [
        { status: "WAITING", dueAt: { lt: new Date(now - 60_000) } },
        { status: "APPROVED", updatedAt: { lt: new Date(now - 3 * 60_000) } },
      ],
    },
    select: { id: true, dueAt: true },
    take: 100,
  });
  for (const turn of late) await queueTurn({ id: turn.id, dueAt: new Date(now) });
}
