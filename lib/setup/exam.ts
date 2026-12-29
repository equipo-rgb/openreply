/**
 * Puts the AI through conversations like the ones people have, with the real
 * Claude and without sending anything, and checks what it does in each.
 */
import { connectionOf } from "@/lib/ai/claude";
import { decideNext } from "@/lib/ai/decide";
import { readerKeyOf } from "@/lib/ai/openrouter";
import { defaults, introduce, type ModelId } from "@/lib/ai/settings";
import { NoAnswer, type Decision } from "@/lib/ai/think";
import { farewell, normalize, openingLine, type FlowStep } from "@/lib/flows/definition";
import { createFlowSchema, firstProblem } from "@/lib/flows/store";
import { asConversation, simulate, type PreviewLine } from "@/lib/flows/simulate";
import { findAccount, PlanProblem, type ExamCase, type Plan } from "./plan";

export interface Result {
  name: string;
  lines: PreviewLine[];
  /** What it did not do as asked. */
  failures: string[];
  /** Not wrong, but worth a look. */
  remarks: string[];
}

type Decide = (step: Extract<FlowStep, { type: "ai" }>, lines: ReturnType<typeof asConversation>) => Promise<Decision>;

/** Goes through one conversation, asking `decide` whenever it is the AI's turn. */
export async function sit(steps: FlowStep[], opening: string, test: ExamCase, decide: Decide): Promise<Result> {
  const pending = [...test.says];
  const said: string[] = [];
  const decisions: Decision[] = [];
  /** The way out taken each time, by its name in the box that was talking. */
  const exits: string[] = [];
  let preview = simulate(steps, said, decisions, test.person);
  while (preview.thinking || (preview.waiting && pending.length > 0)) {
    if (preview.thinking) {
      const decision = await decide(preview.thinking, asConversation(opening, preview.lines));
      decisions.push(decision);
      if (decision.action === "exit") exits.push(preview.thinking.options[decision.exit ?? -1]?.title ?? "");
    } else said.push(pending.shift()!);
    preview = simulate(steps, said, decisions, test.person);
  }
  return { name: test.name, lines: preview.lines, ...mark(test, decisions, exits, preview.lines) };
}

function mark({ expect }: ExamCase, decisions: Decision[], exits: string[], lines: PreviewLine[]): Pick<Result, "failures" | "remarks"> {
  const failures: string[] = [];
  const last = decisions.at(-1);
  const ended = last?.action === "person" ? "person" : exits.at(-1);
  if (expect.ends !== undefined && (expect.ends === "person" ? ended !== "person" : !exits.some((title) => normalize(title) === normalize(expect.ends!))))
    failures.push(`Tenía que acabar en «${expect.ends}» y ${last ? `ha hecho ${last.action}${ended ? ` («${ended}»)` : ""}` : "no ha hablado"}`);
  const learned = new Map(decisions.flatMap((decision) => decision.learned.map(({ name, value }) => [normalize(name), value] as const)));
  for (const name of expect.learned) if (!learned.has(normalize(name))) failures.push(`No ha apuntado «${name}»`);
  const interest = decisions.findLast((decision) => decision.interest)?.interest?.level;
  if (expect.interest && (!interest || !expect.interest.includes(interest))) failures.push(`Interés ${interest ?? "sin saber"}, y tenía que ser ${expect.interest.join(" o ")}`);
  const unknown = decisions.some((decision) => decision.unknown);
  if (expect.unknown !== undefined && unknown !== expect.unknown) failures.push(expect.unknown ? "No ha apuntado la pregunta que no sabe" : "Ha apuntado como duda algo que sí sabe");
  if (expect.silence !== undefined && (last?.action === "silence") !== expect.silence) failures.push(expect.silence ? "Tenía que callarse" : "Se ha callado");
  const written = lines.filter((line) => line.from === "account").map((line) => line.text);
  for (const pattern of expect.never) if (written.some((text) => new RegExp(pattern, "iu").test(text))) failures.push(`Ha dicho algo que no debía: ${pattern}`);
  for (const pattern of expect.always) if (!written.some((text) => new RegExp(pattern, "iu").test(text))) failures.push(`No ha dicho lo que debía: ${pattern}`);

  const remarks = decisions.flatMap(({ action, message, warning }) => [
    ...(warning && action === "reply" ? [`Esperaría tu visto bueno (${warning}): ${message}`] : []),
    ...(/[¡¿]/.test(message) ? [`Lleva signos de apertura: ${message}`] : []),
    ...((message.match(/\?/g)?.length ?? 0) > 1 ? [`Hace más de una pregunta: ${message}`] : []),
    ...(message.length > 320 ? [`Es largo (${message.length} letras): ${message}`] : []),
  ]);
  return { failures, remarks };
}

/** How many talk to Claude at the same time. */
const AT_ONCE = 4;

/** What the first reader did, to know what it is worth. */
export interface Reads {
  read: number;
  settled: number;
  costMicros: number;
}

export async function takeExam(plan: Plan): Promise<{ results: Result[]; costMicros: number; reads: Reads }> {
  const account = await findAccount(plan.account);
  const connection = connectionOf(account.aiSettings);
  if (!connection) throw new PlanProblem(`La IA de @${account.username} todavía no está conectada con Claude`);
  const settings = { ...defaults(account.username), ...account.aiSettings, ...plan.ai };
  const conversations = plan.conversations.map(({ campaigns, ...conversation }) => {
    const parsed = createFlowSchema.safeParse({ keywords: [], wholeWordMatch: true, ...conversation, ...(campaigns && { campaignIds: campaigns.map((name) => name.slice(0, 40)) }), instagramAccountId: account.id });
    if (!parsed.success) throw new PlanProblem(`«${conversation.name}»: ${firstProblem(parsed.error)}`);
    return parsed.data;
  });
  let costMicros = 0;
  const reads: Reads = { read: 0, settled: 0, costMicros: 0 };
  const readerKey = readerKeyOf(account.aiSettings);
  const run = async (test: ExamCase): Promise<Result> => {
    const conversation = test.conversation ? conversations.find((one) => one.name === test.conversation) : conversations[0];
    if (!conversation) throw new PlanProblem(`El caso «${test.name}» no tiene conversación en el plan`);
    const { steps } = conversation;
    let spoken = false;
    try {
      return await sit(steps, openingLine(conversation.trigger, test.opening, conversation.keywords), test, async (step, lines) => {
        const { decision, silent } = await decideNext({
          readerKey,
          claudeCanAfford: true,
          onRead: async (cost, settled) => {
            costMicros += cost;
            reads.read += 1;
            reads.costMicros += cost;
            if (settled) reads.settled += 1;
          },
          connection,
          username: account.username,
          knowledge: { ...settings, model: settings.model as ModelId },
          step,
          tags: [...new Set(steps.flatMap((other) => other.tag ?? []))],
          lines,
          person: test.person,
          // Not on the day's account: an exam must never leave the followers without an answer.
          onCost: async (cost) => {
            costMicros += cost;
          },
        });
        if (silent && decision.action === "person") decision.message = farewell(steps, test.person);
        if (!spoken && !silent && decision.message) decision.message = introduce(settings.intro, decision.message);
        spoken ||= decision.message !== "";
        return decision;
      });
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
      return { name: test.name, lines: [], failures: [`Claude no ha contestado: ${error.message}`], remarks: [] };
    }
  };
  const results: Result[] = [];
  const queue = [...plan.exam.entries()];
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) results[next[0]] = await run(next[1]);
    })
  );
  return { results, costMicros, reads };
}

