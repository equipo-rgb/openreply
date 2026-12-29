/** The contacts list as a file any spreadsheet opens. */
import type { Contact } from "./filter";
import { LEVEL_NAMES } from "./interest";

/**
 * People choose their own name and write what they want, and a spreadsheet runs
 * whatever begins like a formula. The apostrophe makes it plain text. Also after
 * anything a program could take for the end of a cell: not all of them split
 * these files in the same place.
 */
const FORMULA = /(^|[,;|"]\s*)([=+\-@＝＋－＠])/g;

function cell(value: string | number) {
  const text = String(value).replace(/\s+/g, " ").trim();
  const safe = text.replace(FORMULA, "$1'$2");
  return `"${safe.replace(/"/g, '""')}"`;
}

const day = (iso: string) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: process.env.QUIET_HOURS_TIMEZONE || "Europe/Madrid" }).format(new Date(iso));

const COLUMNS: Array<[string, (contact: Contact) => string | number]> = [
  ["Usuario", (contact) => contact.name ?? ""],
  ["Perfil", (contact) => (contact.name ? `https://www.instagram.com/${encodeURIComponent(contact.name)}/` : "")],
  ["Cuenta", (contact) => contact.accountName],
  ["Interés", (contact) => LEVEL_NAMES[contact.interest.level]],
  ["Por qué", (contact) => contact.interest.why],
  ["Veces que ha contactado", (contact) => contact.times],
  ["Recursos distintos", (contact) => contact.resources.length],
  ["Recursos", (contact) => contact.resources.map((resource) => resource.name).join(", ")],
  ["Enlaces abiertos", (contact) => contact.clicks],
  ["Etiquetas", (contact) => contact.tags.join(", ")],
  ["Qué ha contado", (contact) => contact.answers.map((answer) => `${answer.name}: ${answer.value}`).join(" | ")],
  ["Nota", (contact) => contact.note ?? ""],
  ["Llegó por", (contact) => contact.origin ?? ""],
  ["Primera vez", (contact) => day(contact.firstAt)],
  ["Última vez", (contact) => day(contact.lastAt)],
  ["Pidió que no le escribas", (contact) => (contact.optedOut ? "Sí" : "")],
];

/** With semicolons and a mark at the front, which is how Excel in Spanish reads it. */
export function toCsv(contacts: Contact[]): string {
  const rows = [COLUMNS.map(([name]) => name), ...contacts.map((contact) => COLUMNS.map(([, read]) => read(contact)))];
  return `\uFEFF${rows.map((row) => row.map(cell).join(";")).join("\r\n")}\r\n`;
}
