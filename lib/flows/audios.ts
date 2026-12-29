/** Recordings used in conversations: where they live and how Instagram gets them. */
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { getBaseUrl } from "@/lib/env";
import { AUDIO_NEEDS_META } from "@/lib/instagram/send-messages";
import { audioOf, type FlowStep } from "./definition";

/** Knowing the id is what lets anyone listen, so it cannot be guessed. */
export const newAudioId = () => randomBytes(24).toString("base64url");

const NOT_FOUND = "Uno de los audios ya no está guardado. Vuelve a grabarlo";

type Account = { workspaceId: string; provider: string };

export async function audioUrl(id: string, account: Account) {
  const problem = await audioProblem([id], account);
  if (problem) throw new Error(problem);
  return `${getBaseUrl().replace(/\/$/, "")}/api/audios/${id}.wav`;
}

/** Why these recordings could not be sent from this account, if so. */
export async function audioProblem(ids: string[], account: Account): Promise<string | null> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return null;
  if (account.provider !== "META") return AUDIO_NEEDS_META;
  const found = await prisma.flowAudio.count({ where: { id: { in: wanted }, workspaceId: account.workspaceId } });
  return found === wanted.length ? null : NOT_FOUND;
}

export const audioIds = (steps: FlowStep[]) => steps.flatMap((step) => audioOf(step)?.id ?? []);

/**
 * Drops recordings no conversation uses. Not at once: it may belong to a draft
 * still being edited, or to a message whose buttons someone can tap days later.
 */
export async function sweepAudios() {
  await prisma.$executeRaw`
    DELETE FROM "FlowAudio" a
    WHERE a."createdAt" < (now() AT TIME ZONE 'utc') - interval '2 days'
      AND NOT EXISTS (
        SELECT 1 FROM "Flow" f
        WHERE f."workspaceId" = a."workspaceId" AND position(a."id" IN f."steps"::text) > 0)
      AND NOT EXISTS (
        SELECT 1 FROM "FlowRun" r
        WHERE r."updatedAt" > (now() AT TIME ZONE 'utc') - interval '30 days'
          AND position(a."id" IN r."steps"::text) > 0)`;
}
