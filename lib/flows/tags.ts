import { prisma } from "@/lib/db/client";

export const SUGGESTED_TAGS = ["Quiere aprender", "Tiene empresa", "Claude", "Automatización"];

/** The suggested ones and those already in use on the account. */
export async function knownTags(instagramAccountId: string): Promise<string[]> {
  const [people, flows] = await Promise.all([
    prisma.$queryRaw<Array<{ tag: string }>>`
      SELECT DISTINCT unnest("tags") AS tag FROM "FlowContact" WHERE "instagramAccountId" = ${instagramAccountId} ORDER BY tag`,
    prisma.flow.findMany({ where: { instagramAccountId }, select: { steps: true } }),
  ]);
  const inBoxes = flows.flatMap(({ steps }) =>
    Array.isArray(steps)
      ? steps.flatMap((step) =>
          step && typeof step === "object" && "tag" in step && typeof step.tag === "string" && step.tag ? [step.tag] : []
        )
      : []
  );
  return [...new Set([...SUGGESTED_TAGS, ...people.map((row) => row.tag), ...inBoxes])];
}
