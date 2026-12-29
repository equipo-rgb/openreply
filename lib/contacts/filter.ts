/** Who is who, and how to narrow the list down. No database here. */
import { z } from "zod";
import { foldDiacritics } from "@/lib/utils/keyword-matcher";
import { LEVELS, type Reading } from "./interest";

export interface Contact {
  accountId: string;
  accountName: string;
  id: string;
  name: string | null;
  /** What they have asked for, most recent first. */
  resources: Array<{ id: string; name: string; times: number }>;
  /** Times they have asked for something, repeats included. */
  asked: number;
  /** Times they have made contact: what they asked for and the conversations. */
  times: number;
  /** Links they have opened, from campaigns and from conversations. */
  clicks: number;
  interest: Reading;
  answers: Array<{ name: string; value: string }>;
  tags: string[];
  note: string | null;
  /** The conversation is waiting for the owner. */
  waiting: boolean;
  optedOut: boolean;
  /** The campaign or conversation that brought them. */
  origin: string | null;
  firstAt: string;
  lastAt: string;
  /** Instagram lets the bot write to them until then. By hand there is no limit. */
  openUntil: string | null;
  /** Last time someone wrote to them by hand. */
  handAt: string | null;
}

export const contactFiltersSchema = z.object({
  q: z.string().trim().max(100).default(""),
  account: z.string().default(""),
  tag: z.string().default(""),
  campaign: z.string().default(""),
  /** Different resources, not requests. */
  min: z.coerce.number().int().min(0).max(100).default(0),
  interest: z.enum(["", ...LEVELS]).default(""),
  /** How many times they have made contact, as a minimum. */
  times: z.coerce.number().int().min(0).max(1000).default(0),
  /** Days since they last said anything: at most, or at least with a minus. */
  days: z.coerce.number().int().min(-3650).max(3650).default(0),
  opened: z.enum(["", "yes", "no"]).default(""),
  waiting: z.enum(["", "yes"]).default(""),
  sort: z.enum(["recent", "most", "interest"]).default("recent"),
});
export type ContactFilters = z.infer<typeof contactFiltersSchema>;

const fold = (text: string) => foldDiacritics(text).toLowerCase();
const DAY_MS = 24 * 60 * 60 * 1000;

export function filterContacts(contacts: Contact[], filters: ContactFilters, now = Date.now()): Contact[] {
  const wanted = fold(filters.q.replace(/^@/, ""));
  const lately = (contact: Contact) => {
    const passed = now - Date.parse(contact.lastAt);
    return filters.days > 0 ? passed <= filters.days * DAY_MS : passed >= -filters.days * DAY_MS;
  };
  return contacts
    .filter(
      (contact) =>
        (!filters.account || contact.accountId === filters.account) &&
        (!filters.tag || contact.tags.includes(filters.tag)) &&
        (!filters.campaign || contact.resources.some((resource) => resource.id === filters.campaign)) &&
        contact.resources.length >= filters.min &&
        (!filters.interest || contact.interest.level === filters.interest) &&
        contact.times >= filters.times &&
        (filters.days === 0 || lately(contact)) &&
        (!filters.opened || contact.clicks > 0 === (filters.opened === "yes")) &&
        (!filters.waiting || contact.waiting) &&
        (!wanted ||
          [contact.name ?? "", contact.note ?? "", ...contact.answers.map((answer) => answer.value)].some((text) =>
            fold(text).includes(wanted)
          ))
    )
    .sort(
      (a, b) =>
        (filters.sort === "most" ? b.times - a.times || b.resources.length - a.resources.length : 0) ||
        (filters.sort === "interest" ? LEVELS.indexOf(a.interest.level) - LEVELS.indexOf(b.interest.level) : 0) ||
        b.lastAt.localeCompare(a.lastAt)
    );
}

export const tagSchema = z.string().trim().min(1, "Escribe la etiqueta").max(30, "Las etiquetas tienen como mucho 30 letras");
