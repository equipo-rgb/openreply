import { createDMWorker } from "@/lib/queue/dm-worker";
import { recordWorkerHeartbeat } from "@/lib/ops/worker-health";
import { reconcileComments } from "@/lib/polling/comment-reconciler";
import { attachPendingNextReels } from "@/lib/automation/attach-next-reel";
import { noteAutomaticTexts } from "@/lib/flows/human-reply";
import { sweepAiTurns } from "@/lib/flows/ai-turns";
import { sweepNudges } from "@/lib/flows/nudge";
import { sweepResends } from "@/lib/flows/resend";
import { sweepFlows } from "@/lib/flows/run";
import { sweepLeads } from "@/lib/forms/store";
import { createPlanWorker } from "@/lib/forms/worker";
import { createVoiceWorker } from "@/lib/voice/worker";
import os from "node:os";

noteAutomaticTexts();
const worker = createDMWorker();
const voiceWorker = createVoiceWorker();
const planWorker = createPlanWorker();
const startedAt = new Date().toISOString();
const HEARTBEAT_INTERVAL_MS = 30_000;
// Polling safety net for comments that webhooks miss. Runs in the worker because
// it must fire every few minutes and Vercel's free crons only run once a day.
const POLL_INTERVAL_MS = Number(
  process.env.COMMENT_POLL_INTERVAL_MS ?? 5 * 60_000
);

console.log("[DM Worker] Started");

async function heartbeat() {
  try {
    await recordWorkerHeartbeat({
      pid: process.pid,
      hostname: os.hostname(),
      startedAt,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error("[DM Worker] Heartbeat failed:", message);
  }
}

void heartbeat();
const heartbeatTimer = setInterval(() => void heartbeat(), HEARTBEAT_INTERVAL_MS);

async function poll() {
  try {
    const attached = await attachPendingNextReels({ caducar: false });
    if (attached.bound > 0 || attached.failedAccounts > 0) {
      console.log("[DM Worker] Next-reel attachment:", attached);
    }
    await reconcileComments();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error("[DM Worker] Comment reconciliation failed:", message);
  }
  try {
    const welcomed = await sweepFlows();
    await sweepAiTurns();
    await sweepResends();
    await sweepNudges();
    await sweepLeads();
    if (welcomed > 0) console.log(`[DM Worker] New followers welcomed: ${welcomed}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error("[DM Worker] Flow sweep failed:", message);
  }
}

// Kick off one sweep shortly after boot, then on a fixed interval.
setTimeout(() => void poll(), 10_000);
const pollTimer = setInterval(() => void poll(), POLL_INTERVAL_MS);

async function shutdown(signal: string) {
  console.log(`[DM Worker] ${signal} received, closing worker`);
  clearInterval(heartbeatTimer);
  clearInterval(pollTimer);
  await Promise.all([worker.close(), voiceWorker.close(true), planWorker.close(true)]);
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
