/**
 * Links inside a conversation, one per person, to know who opened what.
 *
 * Each keeps its own address: it goes on working after the conversation is
 * changed or deleted, and nobody can make it lead anywhere else.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { getBaseUrl } from "@/lib/env";
import { formIn, openForm } from "@/lib/forms/store";

interface Sent {
  id: string;
  instagramAccountId: string;
  contactId: string;
}

/** The same buttons, with our address in place of theirs. */
export async function trackButtons<B extends { title: string; url?: string }>(run: Sent, stepId: string, buttons: B[]): Promise<B[]> {
  return Promise.all(
    buttons.map(async (entry, button) => {
      if (!entry.url) return entry;
      const { id } = await prisma.flowLink.upsert({
        where: { runId_stepId_button: { runId: run.id, stepId, button } },
        create: {
          id: randomBytes(9).toString("base64url"),
          instagramAccountId: run.instagramAccountId,
          contactId: run.contactId,
          runId: run.id,
          stepId,
          button,
          title: entry.title,
          url: entry.url,
        },
        update: {},
        select: { id: true },
      });
      return { ...entry, url: `${getBaseUrl().replace(/\/$/, "")}/c/${id}` };
    })
  );
}

/** Whatever visits a link on its own, to show what is behind it. */
const ROBOT = /bot\b|crawl|spider|facebookexternalhit|facebookcatalog|meta-external|preview|curl|wget|python/i;

/** Where it leads, writing down that it was opened. Null when it is not ours. */
export async function openLink(id: string, userAgent: string | null): Promise<string | null> {
  const link = await prisma.flowLink.findUnique({ where: { id }, select: { url: true, openedAt: true, instagramAccountId: true, contactId: true } });
  if (!link) return null;
  if (userAgent && !ROBOT.test(userAgent))
    try {
      await prisma.flowLink.update({
        where: { id },
        data: { opens: { increment: 1 }, ...(link.openedAt ? {} : { openedAt: new Date() }) },
      });
    } catch (error) {
      // They came for the page, not to be counted.
      console.warn("[Flows] Could not count an opened link:", String(error));
    }
  // A form is opened by each person as their own.
  const form = formIn(link.url);
  return (form && (await openForm(form, link.instagramAccountId, link.contactId))) || link.url;
}
