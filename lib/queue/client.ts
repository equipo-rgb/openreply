/**
 * BullMQ Queue Client
 *
 * Provides the DM processing queue and Redis connection for BullMQ.
 */

import { Queue } from "bullmq";
import Redis from "ioredis";

let connection: Redis | null = null;

export function getRedisConnection(): Redis {
  if (!connection) {
    connection = new Redis(process.env.REDIS_URL!, {
      maxRetriesPerRequest: null, // Required by BullMQ
    });
  }
  return connection;
}

// ─── DM Queue ───────────────────────────────────────────────────────────────────

export type CommentSource = "WEBHOOK" | "POLLING";

export interface ProcessCommentJob {
  accountConnectionId?: string;
  instagramAccountId: string;
  commentId: string;
  commentText: string;
  commenterId: string;
  commenterName?: string;
  mediaId: string;
  // Set when the comment came from an ad: the organic post the ad was made
  // from. Campaigns are bound to that post, so both ids have to be matched.
  originalMediaId?: string;
  requeueAttempt?: number;
  // Set when pacing (COMMENT_DM_MAX_PER_HOUR) held the comment: the send slot
  // it was scheduled for, in ms since epoch. Arriving at it sends right away.
  slotAt?: number;
  // Which path enqueued this comment. It is not copied to ProcessedComment or
  // used for reconciliation dedup.
  source?: CommentSource;
}

// Delivered when a user taps an opening DM's button — carries the reveal target.
export interface ProcessPostbackJob {
  accountConnectionId?: string;
  instagramAccountId: string;
  userId: string;
  payload: string;
  mid?: string;
  fallback?: boolean;
  // Set on the delayed second pass of a follow-gate check. Instagram does not
  // report a brand-new follow immediately, so the first `false` is re-checked
  // later instead of rejecting the tap outright.
  followRecheck?: boolean;
  // How many delayed re-checks have run, counting this one. Absent on jobs
  // queued before re-checks were counted, where `followRecheck` meant one.
  followRecheckAttempt?: number;
}

// Scheduled after the link is delivered, to send the appreciation follow-up.
// Enqueued with a delay (followUpDelayMinutes) so it can fire later, not just
// immediately.
export interface ProcessFollowUpJob {
  accountConnectionId?: string;
  instagramAccountId: string;
  userId: string;
  automationId: string;
  commenterName?: string | null;
}

// An inbound DM from a user. Campaigns with `dmTriggerEnabled` whose keywords
// match the text reply to the sender.
export interface ProcessMessageJob {
  accountConnectionId?: string;
  instagramAccountId: string;
  messageId: string;
  messageText: string;
  senderId: string;
  /** Set when its wait is over (lib/flows/resend.ts). */
  resendId?: string;
  /** Written as an answer to a story. */
  toStory?: boolean;
  /** Not words but a photo or the like: only a conversation with the AI minds. */
  media?: boolean;
  /** When Instagram delivered it, for one that took a while to get here (ms). */
  receivedAt?: number;
}

/** An audio someone sent, on its way to being text (lib/voice/worker.ts). */
export interface VoiceJob {
  accountConnectionId: string;
  instagramAccountId: string;
  messageId: string;
  senderId: string;
  audioUrl: string;
  receivedAt: number;
  toStory?: boolean;
}

// A conversation that begins some minutes after a campaign's resource
// (lib/flows/after-resource.ts).
export interface FlowStartJob {
  accountConnectionId?: undefined;
  instagramAccountId?: undefined;
  flowId: string;
  contactId: string;
  contactName: string | null;
  campaign: string;
  startedBy: string;
}

// The AI's next answer in a conversation (lib/flows/ai-turns.ts).
export interface AiTurnJob {
  accountConnectionId?: undefined;
  instagramAccountId?: undefined;
  turnId: string;
}

export type DmQueueJob =
  | ProcessCommentJob
  | ProcessPostbackJob
  | ProcessFollowUpJob
  | ProcessMessageJob
  | AiTurnJob
  | FlowStartJob;

export const POSTBACK_JOB_NAME = "process-postback";
export const FOLLOWUP_JOB_NAME = "process-followup";
export const MESSAGE_JOB_NAME = "process-message";
export const AI_TURN_JOB_NAME = "ai-turn";
export const FLOW_START_JOB_NAME = "flow-start";

let dmQueue: Queue<DmQueueJob> | null = null;

export function getDMQueue(): Queue<DmQueueJob> {
  if (!dmQueue) {
    dmQueue = new Queue<DmQueueJob>("dm-processing", {
      connection: getRedisConnection(),
      defaultJobOptions: {
        removeOnComplete: { count: 1000 }, // Keep last 1000 completed jobs
        // Clear failed jobs shortly after they exhaust retries. Job ids are
        // deterministic (comment_<acct>_<id>), so a retained failed job would
        // block the polling reconciler from ever retrying that comment. Clearing
        // them lets a later sweep re-enqueue and try again once a transient
        // failure (e.g. an Instagram rate-limit window) has passed. Failure
        // detail is still preserved in DmLog.
        removeOnFail: { age: 300, count: 2000 },
        attempts: 3,
        backoff: {
          type: "custom",
        },
      },
    });
  }
  return dmQueue;
}

/**
 * Message ids can contain characters BullMQ rejects in a job id (":" in
 * particular). base64url encodes into exactly the allowed alphabet and stays
 * injective: substituting invalid characters would let two distinct mids
 * collapse onto one job id, silently dropping a reply.
 */
export const messageJobId = (instagramAccountId: string, messageId: string) =>
  `message_${instagramAccountId}_${Buffer.from(messageId).toString("base64url")}`;

export const VOICE_QUEUE = "voice-notes";
let voiceQueue: Queue<VoiceJob> | null = null;

/** Apart from the messages: each audio takes a while to listen to. */
export function getVoiceQueue(): Queue<VoiceJob> {
  voiceQueue ??= new Queue<VoiceJob>(VOICE_QUEUE, {
    connection: getRedisConnection(),
    defaultJobOptions: {
      attempts: 8,
      backoff: { type: "exponential", delay: 5000 },
      removeOnComplete: { count: 200 },
      removeOnFail: { count: 200 },
    },
  });
  return voiceQueue;
}

// ─── Plans ──────────────────────────────────────────────────────────────────────

/** Its own queue: writing a plan takes minutes, and no message waits for one. */
export const PLAN_QUEUE = "lead-plans";
export const PLAN_ATTEMPTS = 3;

/** The plan of someone who has finished a form (lib/forms/store.ts). */
export interface PlanJob {
  responseId: string;
}

let planQueue: Queue<PlanJob> | null = null;

export function getPlanQueue(): Queue<PlanJob> {
  planQueue ??= new Queue<PlanJob>(PLAN_QUEUE, {
    connection: getRedisConnection(),
    defaultJobOptions: {
      removeOnComplete: true,
      removeOnFail: true,
      attempts: PLAN_ATTEMPTS,
      backoff: { type: "exponential", delay: 15_000 },
    },
  });
  return planQueue;
}
