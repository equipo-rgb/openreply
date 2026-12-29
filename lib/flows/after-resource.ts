/**
 * Conversations that begin once a campaign has delivered its resource.
 *
 * They hang from the campaign instead of from the comment because Instagram
 * allows a single private message per comment until the person answers. Asking
 * for the resource is that answer, and it opens the 24 hours to talk.
 */
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { FLOW_START_JOB_NAME, getDMQueue, type FlowStartJob } from "@/lib/queue/client";
import { advanceOrFail, decide, describe, hadRecently, IGNORE, openRun, start, UNASKED_MS } from "./run";

interface Delivered {
  automation: { id: string; name: string; instagramAccountId: string };
  contactId: string;
  contactName: string | null;
  /** The tap or message that got them the resource. */
  inputId: string;
}

/**
 * True when a conversation will follow, so the campaign keeps its own follow-up
 * to itself. Never throws: the resource has already been delivered.
 */
export async function startAfterResource({ automation, contactId, contactName, inputId }: Delivered): Promise<boolean> {
  const { instagramAccountId } = automation;
  try {
    const flows = await prisma.flow.findMany({
      where: {
        instagramAccountId,
        isActive: true,
        trigger: "RESOURCE",
        OR: [{ matchAll: true }, { campaignIds: { has: automation.id } }],
      },
      orderBy: { createdAt: "asc" },
    });
    // The one made for this campaign goes before the one for all of them.
    const flow = flows.find((other) => !other.matchAll) ?? flows[0];
    if (!flow || !(await canStart(prisma, flow.id, instagramAccountId, contactId))) return false;
    const startedBy = `resource:${inputId}`;
    const job: FlowStartJob = { flowId: flow.id, contactId, contactName, campaign: automation.name, startedBy };
    await getDMQueue().add(FLOW_START_JOB_NAME, job, {
      delay: flow.startDelayMinutes * 60_000,
      jobId: `flowstart_${createHash("sha256").update(`${flow.id}:${contactId}:${startedBy}`).digest("hex")}`,
    });
    return true;
  } catch (error) {
    console.error("[Flows] Could not schedule a conversation after a resource:", describe(error));
    return false;
  }
}

/** Nobody is talking to them, and they have not been through it lately. */
async function canStart(db: Parameters<typeof openRun>[0], flowId: string, instagramAccountId: string, contactId: string) {
  const now = new Date();
  const contact = await db.flowContact.findUnique({
    where: { instagramAccountId_contactId: { instagramAccountId, contactId } },
    select: { optedOutAt: true, pausedUntil: true },
  });
  if (contact?.optedOutAt || (contact?.pausedUntil && contact.pausedUntil > now)) return false;
  if (await openRun(db, instagramAccountId, contactId, now)) return false;
  return !(await hadRecently(db, flowId, contactId, UNASKED_MS));
}

/** The job, some minutes later: everything may have changed since. */
export async function handleFlowStart({ flowId, contactId, contactName, campaign, startedBy }: FlowStartJob, lastAttempt: boolean) {
  const flow = await prisma.flow.findUnique({ where: { id: flowId } });
  if (!flow?.isActive || flow.trigger !== "RESOURCE") return;
  const { instagramAccountId } = flow;
  const decision = await decide(instagramAccountId, contactId, async (tx) => {
    // The same job again: carry on where it was left.
    const known = await tx.flowRun.findFirst({ where: { flowId, contactId, startedBy }, select: { id: true } });
    if (known) return { kind: "run", runId: known.id };
    if (!(await canStart(tx, flowId, instagramAccountId, contactId))) return IGNORE;
    return start(tx, flow, contactId, startedBy, { opening: campaign, contactName });
  });
  if (decision.kind === "run") await advanceOrFail(decision.runId, lastAttempt);
}
