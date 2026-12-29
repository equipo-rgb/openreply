/**
 * What a form says and asks, who fits and how the answers are read.
 *
 * Pure on purpose: the page people fill in, the API and the worker all use this
 * file, so what the page lets through is what gets stored.
 */
import { z } from "zod";
import { normalize } from "@/lib/flows/definition";
import type { Known } from "@/lib/flows/known";

export const MAX_QUESTIONS = 25;
const LONGEST = { text: 200, long: 1500, name: 80, email: 200, phone: 40 } as const;
/** What they write themselves when none of the options is theirs. */
const LONGEST_OTHER = 200;

const web = z.url("Hay un enlace que no es una dirección válida").max(2000).refine((value) => value.startsWith("https://"), "Los enlaces tienen que empezar por https://");
const line = z.string().trim().min(1).max(300);

const questionSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9_]{1,30}$/),
  type: z.enum(["text", "long", "one", "many", "name", "email", "phone"]),
  title: line,
  help: z.string().trim().max(400).default(""),
  /** How the answer is called wherever it is read later. */
  name: z.string().trim().min(1).max(60),
  placeholder: z.string().trim().max(150).default(""),
  options: z
    .array(z.strictObject({ label: z.string().trim().min(1).max(120), /** Hours a week it stands for. Without an end, that many or more. */ hours: z.tuple([z.number(), z.number().nullable()]).optional() }))
    .max(10)
    .default([]),
  /** Lets them write their own besides the options. */
  other: z.boolean().default(false),
  required: z.boolean().default(true),
  /** What the conversation calls this, to bring it already answered. */
  known: z.array(z.string().trim().min(1)).default([]),
});
export type Question = z.infer<typeof questionSchema>;

export const contentSchema = z
  .strictObject({
    title: line,
    intro: z.string().trim().max(600).default(""),
    questions: z.array(questionSchema).min(1, "Falta alguna pregunta").max(MAX_QUESTIONS, `Como mucho ${MAX_QUESTIONS} preguntas`),
    /** Every one has to hold. With none, everybody fits. */
    fit: z.array(z.strictObject({ question: z.string(), answers: z.array(z.string()).min(1) })).default([]),
    /** The permission without which nothing can be kept. */
    accept: z.strictObject({ text: line.max(600), url: web }),
    /** A second permission, always separate and never needed. */
    marketing: z.string().trim().max(300).default(""),
    /** Under the plan of those who fit, once there is a calendar to show. */
    calendar: z.strictObject({ title: line, text: z.string().trim().max(600).default(""), url: z.union([z.literal(""), web]).default("") }).nullable().default(null),
    /** Under everybody else's. */
    otherwise: z.strictObject({ title: line, text: z.string().trim().max(600).default(""), button: line.max(60), url: web }).nullable().default(null),
    /** Written once to those who fit, read their plan and did not book. */
    nudge: z.string().trim().max(600).default(""),
  })
  .superRefine((content, ctx) => {
    const problem = (message: string) => ctx.addIssue({ code: "custom", message });
    const byId = new Map(content.questions.map((question) => [question.id, question]));
    if (byId.size !== content.questions.length) problem("Hay dos preguntas con el mismo identificador");
    if (new Set(content.questions.map(({ name }) => normalize(name))).size !== content.questions.length) problem("Hay dos preguntas con el mismo nombre");
    for (const { title, type, options } of content.questions) {
      const picks = type === "one" || type === "many";
      if (picks && options.length < 2) problem(`«${title}» necesita al menos dos opciones`);
      if (!picks && options.length > 0) problem(`«${title}» no puede llevar opciones`);
      if (new Set(options.map(({ label }) => label)).size !== options.length) problem(`«${title}» tiene dos opciones iguales`);
    }
    for (const rule of content.fit) {
      const question = byId.get(rule.question);
      const wrong = rule.answers.find((answer) => !question?.options.some(({ label }) => label === answer));
      if (!question || wrong) problem(`Quién encaja: ${question ? `«${question.title}» no tiene la opción «${wrong}»` : `no hay ninguna pregunta «${rule.question}»`}`);
    }
  });
export type FormContent = z.infer<typeof contentSchema>;

export function parseContent(value: unknown): FormContent | null {
  const parsed = contentSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export type Answer = string | string[];
export type Answers = Record<string, Answer>;

const tidy = (value: unknown, longest: number) => (typeof value === "string" ? value.replace(/\p{Cc}(?<!\n)/gu, " ").trim().slice(0, longest) : "");
const filled = (answer: Answer | undefined) => answer !== undefined && answer.length > 0;

/** What fits a question, or null. Nothing else is ever stored. */
function readOne(question: Question, value: unknown): Answer | null {
  const labels = question.options.map(({ label }) => label);
  const pick = (one: unknown) => {
    const text = tidy(one, LONGEST_OTHER);
    return labels.includes(text) || (question.other && text) ? text : null;
  };
  if (question.type === "one") return pick(value);
  if (question.type === "many") {
    if (!Array.isArray(value)) return null;
    const picked = [...new Set(value.slice(0, 12).map(pick).filter((one) => one !== null))];
    const own = picked.filter((one) => !labels.includes(one)).slice(0, 1);
    return [...labels.filter((label) => picked.includes(label)), ...own];
  }
  return tidy(value, LONGEST[question.type]);
}

export function readAnswers({ questions }: Pick<FormContent, "questions">, raw: unknown): Answers {
  const given = raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const answers: Answers = {};
  for (const question of questions) {
    if (!Object.hasOwn(given, question.id)) continue;
    const answer = readOne(question, given[question.id]);
    if (answer !== null && filled(answer)) answers[question.id] = answer;
  }
  return answers;
}

const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@]+\.[^\s@.]{2,}$/;

/** What is wrong with an answer, in the words they read. */
export function problemWith(question: Question, answer: Answer | undefined): string | null {
  if (!filled(answer)) {
    if (!question.required) return null;
    return question.type === "one" ? "Elige una para seguir." : question.type === "many" ? "Elige al menos una." : "Escribe algo, aunque sea corto.";
  }
  if (question.type === "email" && !EMAIL.test(String(answer))) return "Ese correo no parece completo. Míralo otra vez.";
  if (question.type === "phone" && String(answer).replace(/\D/g, "").length < 7) return "A ese teléfono le faltan números.";
  return null;
}

/** The first question that still needs them. */
export const firstMissing = ({ questions }: Pick<FormContent, "questions">, answers: Answers) =>
  questions.find((question) => problemWith(question, answers[question.id]) !== null) ?? null;

export function fits({ fit }: Pick<FormContent, "fit">, answers: Answers): boolean {
  return fit.every(({ question, answers: good }) => [answers[question] ?? []].flat().some((answer) => good.includes(answer)));
}

/** The questions they had already answered in the conversation. */
export function prefill({ questions }: Pick<FormContent, "questions">, known: Known[]): Answers {
  const raw: Record<string, unknown> = {};
  for (const question of questions) {
    const names = [question.name, ...question.known].map(normalize);
    const told = known.findLast(({ name }) => names.includes(normalize(name)));
    if (!told) continue;
    // In a chat nobody picks from a list: only what is word for word one of them.
    const label = question.options.find((option) => normalize(option.label) === normalize(told.value))?.label;
    if (question.type === "one" && label) raw[question.id] = label;
    if (question.type === "many" && label) raw[question.id] = [label];
    if (question.type === "text" || question.type === "long") raw[question.id] = told.value;
  }
  return readAnswers({ questions }, raw);
}

/** The answers with their names, in the order they were asked. */
export function told({ questions }: Pick<FormContent, "questions">, answers: Answers): Known[] {
  return questions.flatMap((question) => {
    const answer = answers[question.id];
    return answer !== undefined && filled(answer) ? [{ name: question.name, value: [answer].flat().join(", ") }] : [];
  });
}

/** The same, without what tells who they are. */
export function anonymous({ questions }: Pick<FormContent, "questions">, answers: Answers): Known[] {
  return told({ questions: questions.filter(({ type }) => type !== "name" && type !== "email" && type !== "phone") }, answers);
}

export const answerTo = ({ questions }: Pick<FormContent, "questions">, answers: Answers, type: Question["type"]) => {
  const question = questions.find((one) => one.type === type);
  return question ? String(answers[question.id] ?? "") : "";
};

/** Hours they lose in a month, straight from what they said. Nobody estimates them. */
export function monthlyHours({ questions }: Pick<FormContent, "questions">, answers: Answers): [number, number | null] | null {
  for (const question of questions) {
    const hours = question.options.find((option) => option.label === answers[question.id])?.hours;
    if (hours) return [hours[0] * 4, hours[1] === null ? null : hours[1] * 4];
  }
  return null;
}
