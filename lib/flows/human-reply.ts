/**
 * Tells a message a person typed from one OpenReply sent.
 *
 * Instagram reports every outgoing message back as an "echo", and nothing in it
 * says who wrote it. Two facts settle it: only an app can send a button
 * template, and a plain text comes back exactly as it was sent. So the worker
 * notes each plain text just before sending it, and an echo nobody noted was
 * typed by hand. Noting it before the send is what leaves no race with the
 * echo, which can arrive before the send call has even returned.
 *
 * A recording comes back without anything to compare. For those the note is who
 * it is going to, for as long as its echo can take, and later the message's id.
 */
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { setPlainTextSendHook } from "@/lib/instagram/send-messages";
import { getRedisConnection } from "@/lib/queue/client";

const REMEMBER_SECONDS = 15 * 60;
const REMEMBER_AUDIO_SECONDS = 2 * 60;
export const HUMAN_PAUSE_MS = 24 * 60 * 60 * 1000;

function key(instagramId: string, text: string) {
  const digest = createHash("sha256").update(text.replace(/\s+/g, "")).digest("hex");
  return `flows:sent:${instagramId}:${digest}`;
}

const audioKey = (instagramId: string, contactId: string) => `flows:audio:${instagramId}:${contactId}`;

export async function noteAutomaticAudio(instagramId: string, contactId: string) {
  try {
    await getRedisConnection().set(audioKey(instagramId, contactId), "1", "EX", REMEMBER_AUDIO_SECONDS);
  } catch (error) {
    console.warn("[Flows] Could not note an automatic audio:", String(error));
  }
}

/** Called once by the worker process. Replies typed in the dashboard run in
 *  the web process, so they correctly count as a person's. */
export function noteAutomaticTexts() {
  setPlainTextSendHook(async (instagramId, text) => {
    try {
      await getRedisConnection().set(key(instagramId, text), "1", "EX", REMEMBER_SECONDS);
    } catch (error) {
      console.warn("[Flows] Could not note an automatic text:", String(error));
    }
  });
}

export interface EchoEvent {
  instagramAccountId: string;
  contactId: string;
  text: string;
  mid?: string;
  audio?: boolean;
}

/** Quietens the flows for anyone a person has just answered by hand. */
export async function pauseAfterHumanReplies(
  echoes: EchoEvent[],
  accountIds: Map<string, { id: string }>
) {
  for (const echo of echoes) {
    try {
      await pauseAfterHumanReply(echo, accountIds.get(echo.instagramAccountId)?.id);
    } catch (error) {
      // The rest of the delivery (people's own messages) must still go through.
      console.warn("[Flows] Could not check a sent message:", String(error));
    }
  }
}

async function pauseAfterHumanReply(echo: EchoEvent, accountId: string | undefined) {
  if (!accountId) return;
  const now = new Date();
  const active = await prisma.flow.count({
    where: { instagramAccountId: accountId, isActive: true },
  });
  if (active === 0 && !(await prisma.aiSettings.findFirst({ where: { instagramAccountId: accountId, resend: true } }))) return;
  if (
    echo.text &&
    (await getRedisConnection().exists(key(echo.instagramAccountId, echo.text))) > 0
  )
    return;
  if (echo.audio && (await isAutomaticAudio(echo))) return;
  const pausedUntil = new Date(now.getTime() + HUMAN_PAUSE_MS);
  await prisma.flowContact.upsert({
    where: {
      instagramAccountId_contactId: {
        instagramAccountId: accountId,
        contactId: echo.contactId,
      },
    },
    create: { instagramAccountId: accountId, contactId: echo.contactId, pausedUntil, handAt: now },
    update: { pausedUntil, handAt: now },
  });
  // Nobody is waiting for an answer any more, neither theirs nor the AI's.
  const who = { instagramAccountId: accountId, contactId: echo.contactId };
  await prisma.aiTurn.updateMany({
    where: { ...who, status: { in: ["WAITING", "REVIEW"] } },
    data: { status: "DISCARDED" },
  });
  await prisma.resend.updateMany({
    where: { ...who, status: { in: ["WAITING", "ASKED", "PERSON"] } },
    data: { status: "CLOSED" },
  });
  await prisma.flowRun.updateMany({ where: { ...who, status: "HUMAN" }, data: { status: "DONE" } });
}

async function isAutomaticAudio(echo: EchoEvent) {
  if ((await getRedisConnection().exists(audioKey(echo.instagramAccountId, echo.contactId))) > 0) return true;
  return echo.mid ? (await prisma.flowSend.count({ where: { messageId: echo.mid } })) > 0 : false;
}
