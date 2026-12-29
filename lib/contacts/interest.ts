/**
 * How much interest someone shows. No database here.
 *
 * It counts what they have done, not what they are: asking for several things,
 * opening them and talking are signs anyone can check on the record. The AI adds
 * its own reading of the conversation, and what the owner sets by hand wins.
 */
export const LEVELS = ["HIGH", "MEDIUM", "LOW"] as const;
export type Interest = (typeof LEVELS)[number];
export const LEVEL_NAMES: Record<Interest, string> = { HIGH: "Alto", MEDIUM: "Medio", LOW: "Bajo" };

/** Without a sign of life for this long, nobody is as interested as they were. */
const COOLS_MS = 45 * 24 * 60 * 60 * 1000;

export interface Signals {
  resources: number;
  /** Links of campaigns they have opened. */
  clicks: number;
  /** They have said something inside a conversation. */
  talked: boolean;
  /** They opened a link a conversation gave them: a page, a form. */
  openedInTalk: boolean;
  lastAt: string;
  byHand: Interest | null;
  ai: { level: Interest; why: string | null; at: Date | null } | null;
}

export interface Reading {
  level: Interest;
  /** In the words the owner reads. */
  why: string;
  from: "owner" | "ai" | "signs";
}

const RANK: Record<Interest, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 };
const lower = (level: Interest): Interest => (level === "HIGH" ? "MEDIUM" : "LOW");

export function readInterest(signals: Signals, now = Date.now()): Reading {
  if (signals.byHand) return { level: signals.byHand, why: "Lo has puesto tú", from: "owner" };
  const signs: Array<[number, string]> = [
    [Math.min(signals.resources, 3), signals.resources === 1 ? "ha pedido 1 recurso" : `ha pedido ${signals.resources} recursos`],
    [signals.clicks > 0 ? (signals.clicks >= 3 ? 2 : 1) : 0, signals.clicks === 1 ? "ha abierto 1 enlace" : `ha abierto ${signals.clicks} enlaces`],
    [signals.talked ? 2 : 0, "ha hablado contigo"],
    [signals.openedInTalk ? 3 : 0, "ha abierto lo que le has ofrecido hablando"],
  ];
  const points = signs.reduce((sum, [value]) => sum + value, 0);
  const cold = (at: number) => now - at > COOLS_MS;
  const quiet = signals.lastAt !== "" && cold(Date.parse(signals.lastAt));
  const counted: Interest = points >= 4 ? "HIGH" : points >= 2 ? "MEDIUM" : "LOW";
  const own: Reading = {
    level: quiet ? lower(counted) : counted,
    why: [...signs.filter(([value]) => value > 0).map(([, text]) => text), ...(quiet ? ["hace más de 45 días que no dice nada"] : [])].join(", "),
    from: "signs",
  };
  const { ai } = signals;
  if (!ai || (ai.at && cold(ai.at.getTime())) || RANK[ai.level] < RANK[own.level]) return sentence(own);
  return sentence({ level: ai.level, why: ai.why || own.why, from: "ai" });
}

const sentence = (reading: Reading): Reading => ({
  ...reading,
  why: reading.why ? reading.why[0].toUpperCase() + reading.why.slice(1) : "Ha escrito, pero todavía no ha pedido ni abierto nada",
});
