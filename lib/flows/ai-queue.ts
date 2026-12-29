/**
 * When the AI answers. Never at once: it waits a while, like a person would,
 * and whatever they write in the meantime is answered together.
 */
import type { FlowRun, Prisma } from "@/app/generated/prisma/client";
import { AI_TURN_JOB_NAME, getDMQueue } from "@/lib/queue/client";
import { z } from "zod";

/** After a new message, at least this long, so nobody is cut off mid-thought. */
const SETTLE_MS = 20_000;
/** But someone who keeps writing still gets an answer. */
const LONGEST_MS = 5 * 60_000;

const saidSchema = z.object({ id: z.string(), text: z.string(), at: z.string() });
export type Said = z.infer<typeof saidSchema>;

export function readSaid(value: unknown): Said[] {
  const parsed = z.array(saidSchema).safeParse(value);
  return parsed.success ? parsed.data : [];
}

export interface OpenTurn {
  id: string;
  dueAt: Date;
}

/** Some while from now, never the same. */
export function firstDue(settings: { minDelaySeconds: number; maxDelaySeconds: number } | null): Date {
  const shortest = settings?.minDelaySeconds ?? 45;
  const longest = Math.max(shortest, settings?.maxDelaySeconds ?? 150);
  return new Date(Date.now() + (shortest + Math.random() * (longest - shortest)) * 1000);
}

/** The same wait once something else has been written. */
export function laterDue(open: { dueAt: Date; createdAt: Date }): Date {
  const now = Date.now();
  const latest = Math.max(now, open.createdAt.getTime() + LONGEST_MS);
  return new Date(Math.min(Math.max(open.dueAt.getTime(), now + SETTLE_MS), latest));
}

/** Null when that message had already been taken in. Call under the person's lock. */
export async function openTurn(
  tx: Prisma.TransactionClient,
  run: FlowRun,
  stepId: string,
  said: Said | null
): Promise<OpenTurn | null> {
  const turns = await tx.aiTurn.findMany({ where: { runId: run.id }, orderBy: { createdAt: "asc" } });
  if (said && turns.some((turn) => readSaid(turn.said).some((line) => line.id === said.id))) return null;

  const open = turns.findLast((turn) => turn.status === "WAITING");
  if (open) {
    const dueAt = laterDue(open);
    await tx.aiTurn.update({
      where: { id: open.id },
      data: { dueAt, ...(said ? { said: [...readSaid(open.said), said] } : {}) },
    });
    return { id: open.id, dueAt };
  }
  // An answer prepared without this message is no longer the right one.
  await tx.aiTurn.updateMany({
    where: { runId: run.id, status: { in: ["THINKING", "REVIEW"] } },
    data: { status: "REPLACED" },
  });
  const settings = await tx.aiSettings.findUnique({
    where: { instagramAccountId: run.instagramAccountId },
    select: { minDelaySeconds: true, maxDelaySeconds: true },
  });
  const dueAt = firstDue(settings);
  return tx.aiTurn.create({
    data: {
      runId: run.id,
      instagramAccountId: run.instagramAccountId,
      contactId: run.contactId,
      stepId,
      position: run.position,
      said: said ? [said] : [],
      dueAt,
    },
    select: { id: true, dueAt: true },
  });
}

export async function queueTurn(turn: OpenTurn) {
  try {
    await getDMQueue().add(
      AI_TURN_JOB_NAME,
      { turnId: turn.id },
      {
        delay: Math.max(0, turn.dueAt.getTime() - Date.now()),
        jobId: `ai_${turn.id}_${turn.dueAt.getTime()}`,
      }
    );
  } catch (error) {
    // The sweep of the worker finds it a few minutes later.
    console.warn("[AI] Could not schedule an answer:", String(error));
  }
}
