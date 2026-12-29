import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { flowStepsSchema, normalize, type FlowTrigger } from "./definition";

const fields = {
  name: z.string().trim().min(1, "Ponle un nombre").max(100),
  trigger: z.enum(["KEYWORD", "FOLLOW", "RESOURCE", "STORY"]),
  keywords: z.array(z.string().trim().min(1).max(50)).max(10),
  wholeWordMatch: z.boolean(),
  matchAll: z.boolean().default(false),
  campaignIds: z.array(z.string().min(1).max(40)).max(200).default([]),
  // The 24 hours to write count from their tap: some have to be left to talk.
  startDelayMinutes: z.number().int().min(0).max(12 * 60).default(2),
  steps: flowStepsSchema,
};

interface Start {
  trigger: string;
  keywords: string[];
  matchAll: boolean;
  campaignIds: string[];
}

function canBegin(flow: Start, ctx: z.RefinementCtx) {
  const problem = (message: string) => ctx.addIssue({ code: "custom", path: ["trigger"], message });
  const word = flow.keywords.some((keyword) => normalize(keyword) !== "");
  if (flow.trigger === "KEYWORD" && !word) problem("Añade al menos una palabra");
  if (flow.trigger === "STORY" && !flow.matchAll && !word)
    problem("Añade al menos una palabra, o elige que valga cualquier respuesta");
  if (flow.trigger === "RESOURCE" && !flow.matchAll && flow.campaignIds.length === 0)
    problem("Elige al menos una campaña");
}

export const createFlowSchema = z
  .object({ ...fields, instagramAccountId: z.string().min(1, "Elige una cuenta") })
  .superRefine(canBegin);

export const saveFlowSchema = z.object(fields).superRefine(canBegin);

/** Either the switch alone or the whole content, never a mix of both. */
export const updateFlowSchema = z.union([
  z.strictObject({ isActive: z.boolean() }),
  saveFlowSchema,
]);

export function firstProblem(error: z.ZodError): string {
  const flat = (issues: z.core.$ZodIssue[]): string =>
    issues
      .map((issue) =>
        issue.code === "invalid_union"
          ? flat(issue.errors[issue.errors.length - 1] ?? [])
          : issue.message
      )
      .find(Boolean) ?? "";
  return flat(error.issues) || "Hay algún dato que no es válido";
}

/** Where the same thing would also trigger something else. */
export async function findClashes(flow: Start & { id: string; instagramAccountId: string }): Promise<string[]> {
  const others = await prisma.flow.findMany({
    where: {
      instagramAccountId: flow.instagramAccountId,
      isActive: true,
      id: { not: flow.id },
      trigger: flow.trigger as FlowTrigger,
    },
    select: { name: true, keywords: true, matchAll: true, campaignIds: true },
  });
  if (flow.trigger === "FOLLOW")
    return others.map(
      (other) => `«${other.name}» también saluda a los nuevos seguidores: solo saldrá la más antigua.`
    );
  if (flow.trigger === "RESOURCE")
    // One for a few campaigns and one for all of them get along: the first wins.
    return others
      .filter((other) =>
        flow.matchAll ? other.matchAll : !other.matchAll && other.campaignIds.some((id) => flow.campaignIds.includes(id))
      )
      .map((other) => `«${other.name}» también empieza después del mismo recurso: solo saldrá la más antigua.`);
  if (flow.trigger === "STORY" && flow.matchAll)
    return others
      .filter((other) => other.matchAll)
      .map((other) => `«${other.name}» también contesta a cualquier respuesta a una historia: solo saldrá la más antigua.`);
  const mine = new Set(flow.keywords.map(normalize));
  const shared = (keywords: string[]) => keywords.find((keyword) => mine.has(normalize(keyword)));
  const campaigns = await prisma.automation.findMany({
    where: {
      instagramAccountId: flow.instagramAccountId,
      isActive: true,
      dmTriggerEnabled: true,
    },
    select: { name: true, keywords: true, matchAnyWord: true },
  });
  return [
    ...others.flatMap((other) => {
      const word = shared(other.keywords);
      return word ? [`La conversación «${other.name}» ya usa ${word}: solo saldrá la más antigua.`] : [];
    }),
    ...campaigns.flatMap((campaign) => {
      const word = shared(campaign.keywords);
      return word
        ? [`La campaña «${campaign.name}» también contesta a ${word} por mensaje: irá primero esta conversación.`]
        : [];
    }),
  ];
}
