/** What to remind of when the conversation has led someone to a form. */
import { prisma } from "@/lib/db/client";
import type { FlowStep } from "@/lib/flows/definition";
import { parseContent } from "./definition";
import { formIn } from "./store";

export interface Reminder {
  text: string;
  /** When the wait begins. */
  from: Date;
}

const later = (a: Date, b: Date | null) => (b && b > a ? b : a);

const formsIn = (steps: FlowStep[]) => steps.flatMap((step) => (step.type === "question" ? step.options.flatMap(({ url }) => (url && formIn(url)) || []) : []));

/**
 * The usual one unless a form comes into it. Null when there is nothing to
 * remind them of.
 *
 * Someone may open the form and then ask something: by then they are at another
 * box, so a form opened during this conversation counts wherever they are.
 */
export async function leadReminder(
  { steps, step, since, ...person }: { steps: FlowStep[]; step: FlowStep; since: Date; instagramAccountId: string; contactId: string },
  usual: Reminder
): Promise<Reminder | null> {
  const here = formsIn([step]);
  const formId = { in: here.length > 0 ? here : formsIn(steps) };
  if (formId.in.length === 0) return usual;
  const response = await prisma.leadResponse.findFirst({
    where: { ...person, formId, ...(here.length === 0 && { createdAt: { gte: since } }) },
    orderBy: { updatedAt: "desc" },
    include: { form: { select: { content: true } } },
  });
  if (!response || response.status === "OPEN") return { ...usual, from: later(usual.from, response?.startedAt ? response.updatedAt : null) };
  // It only makes sense to talk about a call to those who can book one and have read why.
  const text = parseContent(response.form.content)?.nudge;
  if (response.status !== "READY" || !response.fits || response.bookedFor || !response.readAt || !text) return null;
  return { text, from: later(usual.from, response.readAt) };
}
