/** What the AI knows and its limits, one set per Instagram account. */
import { z } from "zod";
import type { AiSettings } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { connectionOf } from "./claude";

/** Dollars per million tokens, which is also millionths of a dollar per token. */
export const MODELS = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-sonnet-5-6": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-opus-5-6": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
} as const;
export type ModelId = keyof typeof MODELS;
const MODEL_IDS = Object.keys(MODELS) as [ModelId, ...ModelId[]];

const longText = z.string().trim().max(12_000, "Ese texto es demasiado largo");

export const saveSettingsSchema = z
  .object({
    model: z.enum(MODEL_IDS),
    autoSend: z.boolean(),
    about: longText,
    faq: longText,
    voice: longText,
    never: longText,
    intro: z.string().trim().max(200, "La presentación es demasiado larga"),
    minDelaySeconds: z.number().int().min(20, "Como poco 20 segundos").max(3600),
    maxDelaySeconds: z.number().int().min(20).max(3600, "Como mucho una hora"),
    maxPerPersonDay: z.number().int().min(1).max(50),
    dailyBudgetCents: z.number().int().min(1, "Pon al menos 1 céntimo al día").max(10_000),
    resend: z.boolean(),
  })
  .refine((value) => value.minDelaySeconds <= value.maxDelaySeconds, {
    message: "El tiempo mínimo no puede ser mayor que el máximo",
  })
  // European law: people have to be told they are talking to an AI.
  .refine((value) => /\bIA\b|inteligencia artificial|\bAI\b/i.test(value.intro), {
    message: "La presentación tiene que decir que contesta una IA. En Europa es obligatorio avisarlo.",
  });
export type AiSettingsInput = z.infer<typeof saveSettingsSchema>;

export function defaults(username: string): AiSettingsInput {
  return {
    model: "claude-sonnet-5-6",
    autoSend: false,
    about: "",
    faq: "",
    voice: "",
    never: "",
    intro: `Soy el asistente con IA de @${username}.`,
    minDelaySeconds: 45,
    maxDelaySeconds: 150,
    maxPerPersonDay: 12,
    dailyBudgetCents: 100,
    resend: false,
  };
}

/** The notice in front of an answer, as its own sentence however it was written. */
export function introduce(intro: string, message: string): string {
  const notice = intro.trim();
  return `${notice}${/[\p{L}\p{N}]$/u.test(notice) ? "." : ""} ${message}`;
}

/** Why the AI cannot be switched on yet, in the words the owner reads. */
export function whatIsMissing(settings: AiSettings | null): string | null {
  if (!connectionOf(settings)) return "Falta conectar la IA con Claude. Se hace en la página IA.";
  if (!settings?.about.trim()) return "La IA todavía no sabe nada de ti. Cuéntaselo en la página IA.";
  return null;
}

const today = () => new Date().toISOString().slice(0, 10);

export const usedToday = (instagramAccountId: string) =>
  prisma.aiUsage.findUnique({ where: { instagramAccountId_day: { instagramAccountId, day: today() } } });

export async function spentToday(instagramAccountId: string): Promise<number> {
  return (await usedToday(instagramAccountId))?.costMicros ?? 0;
}

export async function recordSpend(instagramAccountId: string, costMicros: number) {
  const day = today();
  await prisma.aiUsage.upsert({
    where: { instagramAccountId_day: { instagramAccountId, day } },
    create: { instagramAccountId, day, calls: 1, costMicros },
    update: { calls: { increment: 1 }, costMicros: { increment: costMicros } },
  });
}

/** What the first reader took. It counts towards the day like everything else. */
export async function recordReading(instagramAccountId: string, costMicros: number, settled: boolean) {
  const day = today();
  const more = { costMicros, reads: 1, readMicros: costMicros, settled: settled ? 1 : 0 };
  await prisma.aiUsage.upsert({
    where: { instagramAccountId_day: { instagramAccountId, day } },
    create: { instagramAccountId, day, ...more },
    update: {
      costMicros: { increment: more.costMicros },
      reads: { increment: 1 },
      readMicros: { increment: more.readMicros },
      settled: { increment: more.settled },
    },
  });
}

export function overBudget(settings: Pick<AiSettings, "dailyBudgetCents">, costMicros: number) {
  return costMicros >= settings.dailyBudgetCents * 10_000;
}
