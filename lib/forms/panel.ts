/** The forms as their owner sees them, and the little they can change there. */
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { LeadForm, LeadStatus, Prisma } from "@/app/generated/prisma/client";
import { connectionOf } from "@/lib/ai/claude";
import { prisma } from "@/lib/db/client";
import { getBaseUrl } from "@/lib/env";
import { encryptToken } from "@/lib/meta/oauth";
import { answerTo, contentSchema, parseContent, readAnswers } from "./definition";
import { parsePlan } from "./plan";
import { formAddress, planAddress } from "./store";

export interface FormLine {
  id: string;
  contactId: string | null;
  instagram: string | null;
  name: string;
  status: LeadStatus;
  fits: boolean | null;
  title: string;
  problem: string | null;
  bookedFor: string | null;
  at: string;
  plan: string;
}
export interface FormCard {
  id: string;
  accountId: string;
  account: string;
  name: string;
  isActive: boolean;
  address: string;
  questions: number;
  calendarUrl: string;
  /** Whether its notices are expected, and where they have to come. */
  calendarConnected: boolean;
  noticesTo: string;
  webhookUrl: string;
  counts: { opened: number; finished: number; fit: number; booked: number };
  lines: FormLine[];
}

/** Where the data goes, only to whoever can change it. */
export async function listForms(workspaceId: string, canManage: boolean): Promise<FormCard[]> {
  const forms = await prisma.leadForm.findMany({
    where: { instagramAccount: { workspaceId } },
    include: { instagramAccount: { select: { username: true } } },
    orderBy: { createdAt: "asc" },
  });
  return Promise.all(
    forms.map(async (form) => {
      const real = { formId: form.id, contactId: { not: null } };
      const finished = { ...real, status: { not: "OPEN" as const } };
      const [opened, done, fit, booked, recent] = await Promise.all([
        prisma.leadResponse.count({ where: real }),
        prisma.leadResponse.count({ where: finished }),
        prisma.leadResponse.count({ where: { ...finished, fits: true } }),
        prisma.leadResponse.count({ where: { ...real, bookedFor: { not: null } } }),
        prisma.leadResponse.findMany({ where: { formId: form.id, startedAt: { not: null } }, orderBy: { updatedAt: "desc" }, take: 50 }),
      ]);
      const content = parseContent(form.content);
      return {
        id: form.id,
        accountId: form.instagramAccountId,
        account: form.instagramAccount.username,
        name: form.name,
        isActive: form.isActive,
        address: formAddress(form.id),
        questions: content?.questions.length ?? 0,
        calendarUrl: content?.calendar?.url ?? "",
        calendarConnected: form.calendarSecret !== null,
        noticesTo: `${getBaseUrl().replace(/\/+$/, "")}/api/forms/${form.id}/calendar`,
        webhookUrl: canManage ? (form.webhookUrl ?? "") : "",
        counts: { opened, finished: done, fit, booked },
        lines: recent.map((one) => {
          const asked = parseContent(one.content);
          return {
            id: one.id,
            contactId: one.contactId,
            instagram: one.contactName,
            name: asked ? answerTo(asked, readAnswers(asked, one.answers), "name") : "",
            status: one.status,
            fits: one.fits,
            title: parsePlan(one.plan)?.title ?? "",
            problem: one.problem,
            bookedFor: one.bookedFor?.toISOString() ?? null,
            at: (one.sentAt ?? one.updatedAt).toISOString(),
            // An unfinished one could be filled in by whoever has its address.
            plan: one.status === "READY" ? planAddress(one.token) : "",
          };
        }),
      };
    })
  );
}

const address = z.union([z.literal(""), z.url("Esa dirección no es válida").max(2000).refine((value) => value.startsWith("https://"), "La dirección tiene que empezar por https://")]);
export const changeFormSchema = z
  .strictObject({
    isActive: z.boolean(),
    calendarUrl: address,
    /** A new secret for the calendar's notices. The previous one stops working. */
    newCalendarSecret: z.literal(true),
    webhookUrl: address,
  })
  .partial();

export async function changeForm(form: LeadForm, change: z.infer<typeof changeFormSchema>): Promise<{ error: string } | { secret: string | null }> {
  const data: Prisma.LeadFormUpdateInput = {};
  let secret: string | null = null;
  if (change.isActive !== undefined) {
    const settings = change.isActive && (await prisma.aiSettings.findUnique({ where: { instagramAccountId: form.instagramAccountId } }));
    if (change.isActive && !connectionOf(settings || null)) return { error: "Antes hay que conectar la IA con Claude: es quien escribe los planes. Se hace en la página IA." };
    data.isActive = change.isActive;
  }
  if (change.calendarUrl !== undefined) {
    const content = parseContent(form.content);
    if (!content?.calendar) return { error: "Este formulario no tiene preparado el texto del calendario." };
    const next = contentSchema.parse({ ...content, calendar: { ...content.calendar, url: change.calendarUrl } });
    data.content = next as unknown as Prisma.InputJsonValue;
  }
  if (change.newCalendarSecret) {
    secret = randomBytes(24).toString("base64url");
    data.calendarSecret = encryptToken(secret);
  }
  if (change.webhookUrl !== undefined) {
    data.webhookUrl = change.webhookUrl || null;
    if (!change.webhookUrl) data.webhookSecret = null;
    else if (!form.webhookSecret) {
      secret = randomBytes(24).toString("base64url");
      data.webhookSecret = encryptToken(secret);
    }
  }
  await prisma.leadForm.update({ where: { id: form.id }, data });
  return { secret };
}
