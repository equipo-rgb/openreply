/**
 * What a conversation flow is made of, and the rules for walking it.
 *
 * Pure on purpose: the worker, the API and the preview in the editor all use
 * this file, so what the preview shows is what people receive.
 */
import { z } from "zod";
import { foldDiacritics } from "@/lib/utils/keyword-matcher";

export const MAX_STEPS = 20;
export const MAX_OPTIONS = 3;
/** Ways out of an AI box, besides handing over to a person. */
export const MAX_EXITS = 4;
/** Things the AI has to find out: more than this is an interrogation. */
export const MAX_ASK = 6;
/** Instagram cuts a message with buttons at 640 characters. */
export const MAX_TEXT_WITH_BUTTONS = 640;
/** Instagram counts bytes here, and an accent or an emoji takes several. */
export const MAX_TEXT = 1000;
/** Longest name Instagram allows, for texts that carry {username}. */
const LONGEST_NAME = "x".repeat(30);
export const MAX_BUTTON_TITLE = 20;
/** Room for what is said in the longest recording. */
export const MAX_TRANSCRIPT = 2500;
export const MAX_AUDIO_SECONDS = 120;

const next = z.string().min(1).nullable();
const title = z.string().trim().min(1, "Falta el texto de un botón").max(MAX_BUTTON_TITLE);

/** Without https only the forms of an OpenReply running on this very computer. */
const url = z
  .url("Hay un enlace que no es una dirección válida")
  .max(2000)
  .refine((value) => value.startsWith("https://") || value.startsWith("http://localhost:3000/f/"), "Los enlaces tienen que empezar por https://");
/** Where its box sits on the canvas, once someone has moved it. */
const at = z.object({ x: z.number(), y: z.number() }).optional();
/** Put on everyone who gets to the box. */
const tag = z.string().trim().max(30, "Las etiquetas tienen como mucho 30 letras").optional();

/** A recording sent in place of the text, which then only says what is in it. */
const audio = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_-]{32}$/, "Falta grabar un audio"),
    seconds: z.number().int().min(1).max(MAX_AUDIO_SECONDS),
  })
  .optional();

/** Hours it can wait for someone who has stopped answering, in minutes. */
export const NUDGE_WAITS = [180, 1200] as const;
/** Written to them once if they do not answer. */
const nudge = z
  .object({
    after: z.union([z.literal(NUDGE_WAITS[0]), z.literal(NUDGE_WAITS[1])]),
    text: z.string().trim().min(1, "Falta el texto de un recordatorio").max(MAX_TEXT),
  })
  .optional();
export type Nudge = NonNullable<z.infer<typeof nudge>>;

const messageStep = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
  at,
  tag,
  type: z.literal("message"),
  audio,
  text: z.string().trim().max(MAX_TRANSCRIPT),
  links: z.array(z.object({ title, url })).max(MAX_OPTIONS).default([]),
  next,
});

const questionStep = z.object({
  id: messageStep.shape.id,
  at,
  tag,
  type: z.literal("question"),
  audio,
  text: z.string().trim().max(MAX_TRANSCRIPT),
  /** Name the answer is stored under, for the people list. */
  saveAs: z.string().trim().max(40).default(""),
  /** A button either leads to a step or, with `url`, just opens a page. */
  options: z.array(z.object({ title, next, url: url.optional() })).max(MAX_OPTIONS).default([]),
  /** Where a written answer goes. */
  next,
  nudge,
});

const handoffStep = z.object({
  id: messageStep.shape.id,
  at,
  tag,
  type: z.literal("handoff"),
  /** Optional goodbye before a person takes over. */
  text: z.string().trim().max(MAX_TEXT).default(""),
});

/** The AI talks here until it finds which way the person should go. */
const aiStep = z.object({
  id: messageStep.shape.id,
  at,
  tag,
  type: z.literal("ai"),
  /** What it has to achieve. It is never sent. */
  text: z.string().trim().min(1, "Falta decirle a la IA qué tiene que conseguir").max(1500),
  options: z
    .array(z.object({ title: z.string().trim().min(1, "Falta el nombre de un camino de la IA").max(120), next }))
    .max(MAX_EXITS)
    .default([]),
  maxMessages: z.number().int().min(1).max(15).default(6),
  /** What it has to find out before choosing, each under its own name. */
  ask: z.array(z.string().trim().min(1).max(40)).max(MAX_ASK, `Como mucho ${MAX_ASK} datos`).default([]),
  /** Where it goes when it does not get there. Without it, to a person. */
  next,
  nudge,
});

export const flowStepSchema = z.discriminatedUnion("type", [
  messageStep,
  questionStep,
  handoffStep,
  aiStep,
]);
export { aiStep as aiStepSchema };

export type FlowStep = z.infer<typeof flowStepSchema>;
export type QuestionStep = Extract<FlowStep, { type: "question" }>;
export type AiStep = Extract<FlowStep, { type: "ai" }>;

export function audioOf(step: FlowStep) {
  return step.type === "message" || step.type === "question" ? step.audio : undefined;
}

/** Only the boxes that wait for the person have one. */
export function nudgeOf(step: FlowStep) {
  return step.type === "question" || step.type === "ai" ? step.nudge : undefined;
}

/** Instagram counts bytes, with the longest name it could carry. */
function tooLong(text: string) {
  return new TextEncoder().encode(renderFlowText(text, LONGEST_NAME)).length > MAX_TEXT;
}

/** How a recording is written down where only text fits. */
export function audioText(transcript: string) {
  return transcript ? `🎤 Audio: ${transcript}` : "🎤 Audio";
}

/** Steps that follow without waiting for the person. */
function automaticNext(step: FlowStep) {
  return step.type === "message" ? step.next : null;
}

export function nextIds(step: FlowStep): string[] {
  const all =
    step.type === "message"
      ? [step.next]
      : step.type === "handoff"
        ? []
        : [...step.options.map((option) => option.next), step.next];
  return all.filter((id): id is string => id !== null);
}

/** Steps some path leads to, starting from the first one. */
export function reachableIds(steps: FlowStep[]): Set<string> {
  const reached = new Set<string>();
  const pending = steps[0] ? [steps[0].id] : [];
  while (pending.length > 0) {
    const step = findStep(steps, pending.pop());
    if (!step || reached.has(step.id)) continue;
    reached.add(step.id);
    pending.push(...nextIds(step));
  }
  return reached;
}

export const flowStepsSchema = z
  .array(flowStepSchema)
  .min(1, "Añade al menos un paso")
  .max(MAX_STEPS, `Como mucho ${MAX_STEPS} pasos`)
  .superRefine((steps, ctx) => {
    const problem = (index: number, message: string) =>
      ctx.addIssue({ code: "custom", path: [index], message });
    const byId = new Map(steps.map((step) => [step.id, step]));
    if (byId.size !== steps.length) {
      ctx.addIssue({ code: "custom", message: "Hay dos pasos con el mismo identificador" });
      return;
    }
    steps.forEach((step, index) => {
      const n = index + 1;
      if (nextIds(step).some((id) => !byId.has(id)))
        problem(index, `El paso ${n} lleva a un paso que ya no existe`);
      const reminder = nudgeOf(step);
      if (reminder && tooLong(reminder.text)) problem(index, `El recordatorio del paso ${n} es demasiado largo para Instagram`);
      if (step.type === "ai") {
        const names = step.options.map((option) => normalize(option.title));
        if (new Set(names).size !== names.length)
          problem(index, `El paso ${n} tiene dos caminos iguales`);
        return;
      }
      const buttons =
        step.type === "message" ? step.links.length : step.type === "question" ? step.options.length : 0;
      const longest = renderFlowText(step.text, LONGEST_NAME);
      if (step.type !== "handoff" && !step.audio && !step.text)
        problem(index, step.type === "question" ? "Hay una pregunta vacía" : "Hay un mensaje vacío");
      if (audioOf(step) && buttons > 0) problem(index, `El paso ${n} es un audio: no puede llevar botones`);
      if (!audioOf(step) && buttons === 0 && tooLong(step.text))
        problem(index, `El texto del paso ${n} es demasiado largo para Instagram: los acentos y emojis cuentan más de un carácter`);
      if (buttons > 0 && longest.length > MAX_TEXT_WITH_BUTTONS)
        problem(index, `El paso ${n} tiene botones: su texto no puede pasar de ${MAX_TEXT_WITH_BUTTONS} caracteres`);
      if (step.type === "question") {
        const titles = step.options.map((option) => normalize(option.title));
        if (new Set(titles).size !== titles.length)
          problem(index, `El paso ${n} tiene dos botones iguales`);
      }
      // A ring of messages would write to the person without ever stopping.
      const seen = new Set<string>();
      let current: FlowStep | undefined = step;
      while (current) {
        if (seen.has(current.id)) {
          problem(index, `El paso ${n} da vueltas sin esperar respuesta`);
          break;
        }
        seen.add(current.id);
        const id: string | null = automaticNext(current);
        current = id ? byId.get(id) : undefined;
      }
    });
  });

export function parseSteps(value: unknown): FlowStep[] | null {
  const parsed = flowStepsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function findStep(steps: FlowStep[], id: string | null | undefined) {
  return steps.find((step) => step.id === id);
}

/** Same text, ignoring case, Latin accents, punctuation and extra spaces. */
export function normalize(text: string): string {
  return foldDiacritics(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}

export function isExactKeyword(text: string, keywords: string[]): boolean {
  const written = normalize(text);
  return written !== "" && keywords.some((keyword) => normalize(keyword) === written);
}

const OPT_OUT = new Set(["baja", "stop", "para", "parar", "no me escribas", "no me escribas mas"]);

export function isOptOut(text: string): boolean {
  return OPT_OUT.has(normalize(text));
}

export interface Resolved {
  value: string;
  option: number | null;
  next: string | null;
}

/** A written answer: the button with that same text, or the free-text path. */
export function resolveText(step: QuestionStep, text: string): Resolved {
  const option = optionIndex(step, text);
  return option >= 0
    ? { value: step.options[option].title, option, next: step.options[option].next }
    : { value: text.trim().slice(0, 1000), option: null, next: step.next };
}

export function optionIndex(step: QuestionStep, text: string): number {
  const written = normalize(text);
  return written
    ? step.options.findIndex((option) => !option.url && normalize(option.title) === written)
    : -1;
}

export type FlowTrigger = "KEYWORD" | "FOLLOW" | "RESOURCE" | "STORY";

/** How a conversation began, as its first line. What is not said goes in brackets. */
export function openingLine(trigger: FlowTrigger, opening: string | null | undefined, keywords: string[]): string {
  if (trigger === "FOLLOW") return "(Empieza a seguir la cuenta)";
  if (trigger === "RESOURCE") return opening ? `(Acaba de recibir el recurso «${opening}»)` : "(Acaba de recibir un recurso)";
  if (trigger === "STORY") return opening ? `(Contesta a una historia) ${opening}` : "(Contesta a una historia)";
  return opening || keywords[0] || "Hola";
}

/** Puts the person's name in, or removes the gap cleanly when it is unknown. */
export function renderFlowText(text: string, username: string | null | undefined): string {
  return username
    ? text.replace(/\{username\}/gi, username)
    : text.replace(/[ ,]*@?\{username\}/gi, "").trim();
}

/** What the owner wrote for when it is their turn: safe to send whatever happened. */
export function farewell(steps: FlowStep[], username: string | null | undefined): string {
  const written = steps.find((step) => step.type === "handoff" && step.text.trim());
  return written ? renderFlowText(written.text, username) : "";
}

const PAYLOAD = /^flow:([A-Za-z0-9_-]+):([A-Za-z0-9_-]+):(\d)$/;

export function buildPayload(runId: string, stepId: string, option: number): string {
  return `flow:${runId}:${stepId}:${option}`;
}

export function parsePayload(payload: string) {
  const match = PAYLOAD.exec(payload);
  return match ? { runId: match[1], stepId: match[2], option: Number(match[3]) } : null;
}
