/** Who is who, and how to narrow the list down. No database here. */
import { z } from "zod";
import { foldDiacritics } from "@/lib/utils/keyword-matcher";

export interface Contact {
  accountId: string;
  accountName: string;
  id: string;
  name: string | null;
  /** What they have asked for, most recent first. */
  resources: Array<{ id: string; name: string; times: number }>;
  /** Times they have asked for something, repeats included. */
  asked: number;
  clicks: number;
  answers: Array<{ name: string; value: string }>;
  tags: string[];
  note: string | null;
  /** The conversation is waiting for the owner. */
  waiting: boolean;
  optedOut: boolean;
  lastAt: string;
}

export const contactFiltersSchema = z.object({
  q: z.string().trim().max(100).default(""),
  account: z.string().default(""),
  tag: z.string().default(""),
  campaign: z.string().default(""),
  /** Different resources, not requests. */
  min: z.coerce.number().int().min(0).max(100).default(0),
  opened: z.enum(["", "yes", "no"]).default(""),
  waiting: z.enum(["", "yes"]).default(""),
  sort: z.enum(["recent", "most"]).default("recent"),
});
export type ContactFilters = z.infer<typeof contactFiltersSchema>;

const fold = (text: string) => foldDiacritics(text).toLowerCase();

export function filterContacts(contacts: Contact[], filters: ContactFilters): Contact[] {
  const wanted = fold(filters.q.replace(/^@/, ""));
  return contacts
    .filter(
      (contact) =>
        (!filters.account || contact.accountId === filters.account) &&
        (!filters.tag || contact.tags.includes(filters.tag)) &&
        (!filters.campaign || contact.resources.some((resource) => resource.id === filters.campaign)) &&
        contact.resources.length >= filters.min &&
        (!filters.opened || contact.clicks > 0 === (filters.opened === "yes")) &&
        (!filters.waiting || contact.waiting) &&
        (!wanted ||
          [contact.name ?? "", contact.note ?? "", ...contact.answers.map((answer) => answer.value)].some((text) =>
            fold(text).includes(wanted)
          ))
    )
    .sort(
      (a, b) =>
        (filters.sort === "most" ? b.resources.length - a.resources.length || b.asked - a.asked : 0) ||
        b.lastAt.localeCompare(a.lastAt)
    );
}

export const tagSchema = z.string().trim().min(1, "Escribe la etiqueta").max(30, "Las etiquetas tienen como mucho 30 letras");
