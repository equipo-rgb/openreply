/** Writes the plans, apart from the messages: each one takes a minute or two. */
import { Worker } from "bullmq";
import { getRedisConnection, PLAN_ATTEMPTS, PLAN_QUEUE, type PlanJob } from "@/lib/queue/client";
import { handleLeadPlan } from "./store";

export function createPlanWorker(): Worker<PlanJob> {
  const worker = new Worker<PlanJob>(
    PLAN_QUEUE,
    (job) => handleLeadPlan({ responseId: job.data.responseId, lastAttempt: job.attemptsMade + 1 >= PLAN_ATTEMPTS }),
    { connection: getRedisConnection(), concurrency: 3 }
  );
  worker.on("failed", (job, error) => console.error(`[Forms] Plan ${job?.data.responseId} failed (attempt ${job?.attemptsMade}):`, error.message));
  worker.on("error", (error) => console.error("[Forms] Plan worker error:", error.message));
  return worker;
}
