import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { flowStepsSchema, normalize } from "./definition";

const fields = {
  name: z.string().trim().min(1, "Ponle un nombre").max(100),
  trigger: z.enum(["KEYWORD", "FOLLOW"]),
  keywords: z.array(z.string().trim().min(1).max(50)).max(10),
  wholeWordMatch: z.boolean(),
  steps: flowStepsSchema,
};

const needsWord = (flow: { trigger: string; keywords: string[] }) =>
  flow.trigger !== "KEYWORD" || flow.keywords.some((keyword) => normalize(keyword) !== "");
const NEEDS_WORD = { message: "Añade al menos una palabra", path: ["keywords"] };

export const createFlowSchema = z
  .object({ ...fields, instagramAccountId: z.string().min(1, "Elige una cuenta") })
  .refine(needsWord, NEEDS_WORD);

export const saveFlowSchema = z.object(fields).refine(needsWord, NEEDS_WORD);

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

/** Where the same word would also trigger something else. */
export async function findClashes(flow: {
  id: string;
  instagramAccountId: string;
  trigger: string;
  keywords: string[];
}): Promise<string[]> {
  const others = await prisma.flow.findMany({
    where: {
      instagramAccountId: flow.instagramAccountId,
      isActive: true,
      id: { not: flow.id },
      trigger: flow.trigger === "FOLLOW" ? "FOLLOW" : "KEYWORD",
    },
    select: { name: true, keywords: true },
  });
  if (flow.trigger === "FOLLOW")
    return others.map(
      (other) => `«${other.name}» también saluda a los nuevos seguidores: solo saldrá la más antigua.`
    );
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
