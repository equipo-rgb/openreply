/**
 * Listens to the audios people send, one at a time and apart from the rest:
 * each takes a while, and the campaigns must not wait for it.
 *
 * What was said goes on as if it had been written. When it cannot be
 * understood, whoever was in a conversation is left to a person.
 */
import { Worker, type Job } from "bullmq";
import { prisma } from "@/lib/db/client";
import { unheardResend } from "@/lib/flows/resend";
import { handleUnheard } from "@/lib/flows/run";
import { getDMQueue, getRedisConnection, MESSAGE_JOB_NAME, messageJobId, VOICE_QUEUE, type VoiceJob } from "@/lib/queue/client";
import { download, transcribe } from "./whisper";

/** Enough for anyone talking, and nobody can keep the server busy alone. */
const MAX_PER_HOUR = 10;
/** Fewer than the job has, so that telling a person can be tried again too. */
const LISTEN_ATTEMPTS = 5;

/** The words that matter to this account, or null when nothing would answer. */
async function wordsToListenFor(accountId: string, contactId: string): Promise<string[] | null> {
  const contact = await prisma.flowContact.findUnique({
    where: { instagramAccountId_contactId: { instagramAccountId: accountId, contactId } },
    select: { pausedUntil: true },
  });
  // A person is answering them by hand, and has the audio in front.
  if (contact?.pausedUntil && contact.pausedUntil > new Date()) return null;
  const active = { instagramAccountId: accountId, isActive: true };
  const [flows, campaigns, settings] = await Promise.all([
    prisma.flow.findMany({ where: active, select: { keywords: true } }),
    prisma.automation.findMany({
      where: active,
      orderBy: { createdAt: "desc" },
      select: { keywords: true, dmTriggerEnabled: true },
    }),
    prisma.aiSettings.findUnique({ where: { instagramAccountId: accountId }, select: { resend: true } }),
  ]);
  if (flows.length === 0 && !settings?.resend && !campaigns.some((campaign) => campaign.dmTriggerEnabled)) return null;
  return [...flows, ...campaigns].flatMap((source) => source.keywords);
}

export async function listen(data: VoiceJob, lastAttempt: boolean): Promise<void> {
  const { accountConnectionId: instagramAccountId, senderId: contactId, messageId, receivedAt } = data;
  const createdAt = new Date(receivedAt);
  let note = await prisma.voiceNote.findUnique({ where: { id: messageId } });
  if (!note) {
    const words = await wordsToListenFor(instagramAccountId, contactId);
    if (!words) return;
    // Counted from when this one arrived: a long queue must not let more through.
    const lately = await prisma.voiceNote.count({
      where: { instagramAccountId, contactId, createdAt: { gt: new Date(receivedAt - 60 * 60_000) } },
    });
    if (lately >= MAX_PER_HOUR) {
      await handleUnheard({ instagramAccountId, contactId, inputId: messageId, receivedAt: createdAt });
      return;
    }
    let text: string | null = null;
    try {
      text = await transcribe(await download(data.audioUrl), words);
    } catch (error) {
      if (!lastAttempt) throw error;
      console.error("[Voice] An audio could not be listened to:", String(error));
    }
    note = await prisma.voiceNote.create({ data: { id: messageId, instagramAccountId, contactId, text, createdAt } });
  }
  if (note.text === null) {
    if (!(await handleUnheard({ instagramAccountId, contactId, inputId: messageId, receivedAt: createdAt })))
      await unheardResend(instagramAccountId, contactId, createdAt);
    return;
  }
  await getDMQueue().add(
    MESSAGE_JOB_NAME,
    {
      instagramAccountId: data.instagramAccountId,
      accountConnectionId: instagramAccountId,
      messageId,
      messageText: note.text,
      senderId: contactId,
      receivedAt,
      ...(data.toStory ? { toStory: true } : {}),
    },
    { jobId: messageJobId(data.instagramAccountId, messageId) }
  );
}

export function createVoiceWorker(): Worker<VoiceJob> {
  const worker = new Worker<VoiceJob>(
    VOICE_QUEUE,
    (job: Job<VoiceJob>) => listen(job.data, job.attemptsMade + 1 >= LISTEN_ATTEMPTS),
    // Whatever a restart cuts short is picked up again.
    { connection: getRedisConnection(), concurrency: 1, maxStalledCount: 3 }
  );
  worker.on("failed", (job, error) => console.error(`[Voice] Job ${job?.id} failed (attempt ${job?.attemptsMade}):`, error.message));
  worker.on("error", (error) => console.error("[Voice] Worker error:", error.message));
  return worker;
}
