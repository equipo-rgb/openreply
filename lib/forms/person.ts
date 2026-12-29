/** What someone has answered in the forms, for their record. */
import type { Moment } from "@/lib/contacts/store";
import { prisma } from "@/lib/db/client";
import type { Known } from "@/lib/flows/known";
import { parseContent, readAnswers, told } from "./definition";
import { parsePlan } from "./plan";
import { planAddress } from "./store";

export interface PersonForm {
  id: string;
  name: string;
  fits: boolean | null;
  title: string;
  plan: string;
  sentAt: string | null;
  bookedFor: string | null;
  answers: Known[];
}

/** Only from the moment they began: opening it says nothing about them. */
const find = (instagramAccountId: string, contactId: string) =>
  prisma.leadResponse.findMany({ where: { instagramAccountId, contactId, startedAt: { not: null } }, include: { form: { select: { name: true } } }, orderBy: { createdAt: "desc" } });

export async function formsOf(instagramAccountId: string, contactId: string): Promise<PersonForm[]> {
  return (await find(instagramAccountId, contactId)).map((response) => {
    const content = parseContent(response.content);
    return {
      id: response.id,
      name: response.form.name,
      fits: response.fits,
      title: parsePlan(response.plan)?.title ?? "",
      plan: response.status === "READY" ? planAddress(response.token) : "",
      sentAt: response.sentAt?.toISOString() ?? null,
      bookedFor: response.bookedFor?.toISOString() ?? null,
      answers: content ? told(content, readAnswers(content, response.answers)) : [],
    };
  });
}

export async function formMoments(instagramAccountId: string, contactId: string): Promise<Moment[]> {
  const moment = (at: Date | null, text: string): Moment[] => (at ? [{ at: at.toISOString(), kind: "opened", text }] : []);
  return (await find(instagramAccountId, contactId)).flatMap(({ form, startedAt, sentAt, readAt, bookedFor, cancelledAt, updatedAt }) => [
    ...moment(startedAt, `Empezó «${form.name}»`),
    ...moment(sentAt, `Terminó «${form.name}»`),
    ...moment(readAt, "Vio su plan"),
    ...(bookedFor ? moment(updatedAt, "Tiene una llamada reservada") : moment(cancelledAt, "Anuló su llamada")),
  ]);
}
