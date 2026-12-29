/**
 * Setting an account up from a file: what the AI knows, its conversations and
 * the exam it has to pass. The file is private and never lives in this repo.
 *
 * Nothing is switched on from here. That is done on the screens, on purpose.
 */
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@/app/generated/prisma/client";
import { LEVELS } from "@/lib/contacts/interest";
import { contentSchema } from "@/lib/forms/definition";
import { formAddress } from "@/lib/forms/store";
import { prisma } from "@/lib/db/client";
import { defaults, saveSettingsSchema, type AiSettingsInput } from "@/lib/ai/settings";
import { audioIds, audioProblem } from "@/lib/flows/audios";
import { parseSteps } from "@/lib/flows/definition";
import { createFlowSchema, findClashes, firstProblem } from "@/lib/flows/store";

export const examCaseSchema = z.strictObject({
  name: z.string().min(1),
  /** The conversation it goes through. The first one when left out. */
  conversation: z.string().optional(),
  person: z.string().default("laura"),
  opening: z.string().optional(),
  says: z.array(z.string().min(1)).max(20),
  expect: z
    .strictObject({
      /** The name of the exit it has to take, or «person». */
      ends: z.string().optional(),
      learned: z.array(z.string()).default([]),
      interest: z.array(z.enum(LEVELS)).optional(),
      /** It has to say it does not know, and write the question down. */
      unknown: z.boolean().optional(),
      /** It has to stay quiet at the end. */
      silence: z.boolean().optional(),
      never: z.array(z.string()).default([]),
      always: z.array(z.string()).default([]),
    })
    .prefault({}),
});
export type ExamCase = z.infer<typeof examCaseSchema>;

export const planSchema = z.strictObject({
  account: z.string().min(1),
  ai: z.strictObject(saveSettingsSchema.shape).partial().optional(),
  conversations: z
    .array(
      z.looseObject({
        name: z.string().trim().min(1),
        /** By their name, as they are seen on the campaigns page. */
        campaigns: z.array(z.string()).optional(),
      })
    )
    .default([]),
  forms: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(100),
        content: contentSchema,
        /** The owner's method, templates and examples, for whoever writes the plan. */
        playbook: z.string().trim().max(200_000).default(""),
        model: z.enum(["claude-haiku-5-5", "claude-sonnet-5-6", "claude-opus-5-6"]).default("claude-sonnet-5-6"),
        effort: z.enum(["low", "medium", "high"]).default("high"),
        plansPerDay: z.number().int().min(1).max(500).default(25),
        /** Made-up people to try the plans with. They are never saved. */
        examples: z.array(z.strictObject({ name: z.string().min(1), answers: z.record(z.string(), z.union([z.string(), z.array(z.string())])) })).default([]),
      })
    )
    .default([]),
  exam: z.array(examCaseSchema).default([]),
});
export type Plan = z.infer<typeof planSchema>;

/** Said to whoever runs it, instead of a stack. */
export class PlanProblem extends Error {}

export function readPlan(text: string): Plan {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new PlanProblem(`El plan no es un JSON válido: ${error instanceof Error ? error.message : error}`);
  }
  const parsed = planSchema.safeParse(raw);
  if (!parsed.success) throw new PlanProblem(parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("\n"));
  return parsed.data;
}

export async function findAccount(username: string) {
  const wanted = username.replace(/^@/, "");
  const accounts = await prisma.instagramAccount.findMany({
    select: { id: true, username: true, workspaceId: true, provider: true, aiSettings: true },
  });
  const found = accounts.filter((account) => account.username.toLowerCase() === wanted.toLowerCase());
  if (found.length !== 1)
    throw new PlanProblem(`${found.length === 0 ? "No hay ninguna" : "Hay más de una"} cuenta @${wanted}. Están: ${accounts.map((account) => `@${account.username}`).join(", ")}`);
  return found[0];
}

const FIELDS = Object.keys(saveSettingsSchema.shape) as Array<keyof AiSettingsInput>;

/** What changes, line by line for the long texts. */
export function describeChanges(before: AiSettingsInput, after: AiSettingsInput): string[] {
  return FIELDS.flatMap((field) => {
    const [old, now] = [String(before[field]), String(after[field])];
    if (old === now) return [];
    if (!old.includes("\n") && !now.includes("\n") && old.length + now.length < 160) return [`IA, ${field}: ${old || "(vacío)"} pasa a ${now || "(vacío)"}`];
    const [was, is] = [old.split("\n"), now.split("\n")];
    return [
      `IA, ${field}:`,
      ...was.filter((line) => line.trim() && !is.includes(line)).map((line) => `  - ${line}`),
      ...is.filter((line) => line.trim() && !was.includes(line)).map((line) => `  + ${line}`),
    ];
  });
}

type Content = Omit<z.infer<typeof createFlowSchema>, "instagramAccountId">;
/** In a plan, a button leads to a form by its name: «formulario:Tu plan». */
const BY_NAME = /^formulario:\s*(.+)$/;
export function pointToForms<T>(value: T, addressOf: (name: string) => string | undefined): T {
  if (typeof value === "string") {
    const name = BY_NAME.exec(value)?.[1].trim();
    if (!name) return value;
    const address = addressOf(name);
    if (!address) throw new PlanProblem(`No hay ningún formulario «${name}»`);
    return address as T;
  }
  if (Array.isArray(value)) return value.map((one) => pointToForms(one, addressOf)) as T;
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, pointToForms(one, addressOf)])) as T;
  return value;
}

const contentOf = (flow: Omit<Content, "steps"> & { steps: unknown }) =>
  JSON.stringify([flow.trigger, flow.keywords, flow.wholeWordMatch, flow.matchAll, flow.campaignIds, flow.startDelayMinutes, parseSteps(flow.steps)]);

export interface MountOptions {
  /** Without it, only says what it would do. */
  write: boolean;
  /** Also changes what is answering people right now. */
  live: boolean;
}

export async function mount(plan: Plan, { write, live }: MountOptions): Promise<string[]> {
  const account = await findAccount(plan.account);
  const flows = await prisma.flow.findMany({ where: { instagramAccountId: account.id } });
  const report = [`Cuenta @${account.username}`];
  const jobs: Prisma.PrismaPromise<unknown>[] = [];

  if (plan.ai) {
    const saved = account.aiSettings;
    const before = Object.fromEntries(FIELDS.map((field) => [field, saved?.[field] ?? defaults(account.username)[field]])) as AiSettingsInput;
    const parsed = saveSettingsSchema.safeParse({ ...before, ...plan.ai });
    if (!parsed.success) throw new PlanProblem(`IA: ${firstProblem(parsed.error)}`);
    const after = parsed.data;
    for (const field of ["autoSend", "resend"] as const)
      if (after[field] && !before[field]) throw new PlanProblem(`IA, ${field}: eso se enciende en la página IA, no desde aquí`);
    const changes = describeChanges(before, after);
    const speaking = before.resend || flows.some((flow) => flow.isActive && parseSteps(flow.steps)?.some((step) => step.type === "ai"));
    if (changes.length > 0 && speaking && !live) throw new PlanProblem(`La IA de @${account.username} ya está contestando a gente. Para cambiarle los textos, añade --en-marcha`);
    report.push(...(changes.length > 0 ? changes : ["IA: sin cambios"]));
    if (changes.length > 0)
      jobs.push(prisma.aiSettings.upsert({ where: { instagramAccountId: account.id }, create: { instagramAccountId: account.id, ...after }, update: after }));
  }

  const forms = await prisma.leadForm.findMany({ where: { instagramAccountId: account.id } });
  const ids = new Map(forms.map((form) => [form.name, form.id]));
  if (new Set(plan.forms.map(({ name }) => name)).size !== plan.forms.length) throw new PlanProblem("Hay dos formularios con el mismo nombre en el plan");
  for (const { name, content, playbook, model, effort, plansPerDay } of plan.forms) {
    const current = forms.find((one) => one.name === name);
    // The calendar is connected on the screens: a plan without one leaves it as it is.
    const saved = contentSchema.safeParse(current?.content).data;
    if (content.calendar && !content.calendar.url && saved?.calendar) content.calendar.url = saved.calendar.url;
    const same = current && JSON.stringify([saved, current.playbook, current.model, current.effort, current.plansPerDay]) === JSON.stringify([content, playbook, model, effort, plansPerDay]);
    const data = { playbook, model, effort, plansPerDay, content: content as unknown as Prisma.InputJsonValue };
    const size = `${content.questions.length} preguntas`;
    if (!current) {
      const id = randomBytes(12).toString("hex");
      ids.set(name, id);
      report.push(`Formulario «${name}»: nuevo, con ${size}. Queda apagado`);
      jobs.push(prisma.leadForm.create({ data: { ...data, id, name, instagramAccountId: account.id } }));
    } else if (same) report.push(`Formulario «${name}»: sin cambios`);
    else {
      if (current.isActive && !live) throw new PlanProblem(`El formulario «${name}» está encendido. Para cambiarlo, añade --en-marcha`);
      report.push(`Formulario «${name}»: cambia, con ${size}. Sigue ${current.isActive ? "encendido" : "apagado"}`);
      jobs.push(prisma.leadForm.update({ where: { id: current.id }, data }));
    }
  }
  const addressOf = (name: string) => (ids.has(name) ? formAddress(ids.get(name)!) : undefined);

  const names = plan.conversations.map((conversation) => conversation.name);
  if (new Set(names).size !== names.length) throw new PlanProblem("Hay dos conversaciones con el mismo nombre en el plan");
  const campaigns = plan.conversations.some((conversation) => conversation.campaigns)
    ? await prisma.automation.findMany({ where: { instagramAccountId: account.id }, select: { id: true, name: true } })
    : [];
  for (const { campaigns: wanted, ...conversation } of pointToForms(plan.conversations, addressOf)) {
    const campaignIds = wanted?.map((name) => {
      const found = campaigns.filter((campaign) => campaign.name === name || campaign.id === name);
      if (found.length !== 1) throw new PlanProblem(`«${conversation.name}»: ${found.length === 0 ? "no existe" : "hay más de una"} campaña «${name}»`);
      return found[0].id;
    });
    const parsed = createFlowSchema.safeParse({ keywords: [], wholeWordMatch: true, ...conversation, ...(campaignIds && { campaignIds }), instagramAccountId: account.id });
    if (!parsed.success) throw new PlanProblem(`«${conversation.name}»: ${firstProblem(parsed.error)}`);
    const { instagramAccountId, ...content } = parsed.data;
    const silent = await audioProblem(audioIds(content.steps), account);
    if (silent) throw new PlanProblem(`«${conversation.name}»: ${silent}`);
    const same = flows.filter((flow) => flow.name === content.name);
    if (same.length > 1) throw new PlanProblem(`Hay ${same.length} conversaciones llamadas «${content.name}»: no sé cuál cambiar`);
    const [current] = same;
    const clashes = await findClashes({ ...content, id: current?.id ?? "", instagramAccountId });
    const data = { ...content, steps: content.steps as unknown as Prisma.InputJsonValue };
    if (!current) {
      report.push(`«${content.name}»: nueva, con ${content.steps.length} pasos. Queda apagada`);
      jobs.push(prisma.flow.create({ data: { ...data, instagramAccountId, workspaceId: account.workspaceId } }));
    } else if (contentOf(current) === contentOf(content)) report.push(`«${content.name}»: sin cambios`);
    else {
      if (current.isActive && !live) throw new PlanProblem(`«${content.name}» está encendida. Para cambiarla, añade --en-marcha`);
      report.push(`«${content.name}»: cambia, con ${content.steps.length} pasos. Sigue ${current.isActive ? "encendida" : "apagada"}`);
      jobs.push(prisma.flow.update({ where: { id: current.id }, data }));
    }
    report.push(...clashes.map((clash) => `  Ojo: ${clash}`));
  }
  // All of it or none of it.
  if (write) await prisma.$transaction(jobs);
  report.push(write ? (jobs.length > 0 ? "Guardado" : "No había nada que guardar") : "Esto es un ensayo: no se ha guardado nada");
  return report;
}
