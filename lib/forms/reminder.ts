/** What to remind of when the box they were left at leads to a form. */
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

/** The same one for any other box. Null when there is nothing to remind them of. */
export async function leadReminder(step: FlowStep, person: { instagramAccountId: string; contactId: string }, usual: Reminder): Promise<Reminder | null> {
  const formId = step.type === "question" ? step.options.map(({ url }) => url && formIn(url)).find(Boolean) : null;
  if (!formId) return usual;
  const response = await prisma.leadResponse.findFirst({ where: { ...person, formId }, include: { form: { select: { content: true } } } });
  if (!response || response.status === "OPEN") return { ...usual, from: later(usual.from, response?.startedAt ? response.updatedAt : null) };
  // It only makes sense to talk about a call to those who can book one and have read why.
  const text = parseContent(response.form.content)?.nudge;
  if (response.status !== "READY" || !response.fits || response.bookedFor || !response.readAt || !text) return null;
  return { text, from: later(usual.from, response.readAt) };
}
