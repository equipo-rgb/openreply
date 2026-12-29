/**
 * Who settles each message, from the cheapest to the dearest.
 *
 * The first reader (Jev) goes over every one. What it sees clearly and needs no
 * words is settled there: whoever just picks a way, says goodbye, insults or asks
 * for a person. Claude writes the rest. Without the reader, or when it fails,
 * Claude does everything, as before it existed.
 */
import { readFirst, type Reading } from "./jev";
import { NoAnswer, think, type Decision } from "./think";

/** How sure it has to be to act alone. High on purpose until measured: see docs/ia-por-capas.md. */
const SURE = { silence: 0.9, person: 0.9, exit: 0.85 } as const;
/** Above this, someone is waiting for words and Claude writes them. */
const WORDS = 0.35;
/** With the day's money for Claude gone, a clear reading beats leaving everyone to a person. */
const SURE_WHEN_SHORT = 0.7;

type Settled = "exit" | "person" | "silence";

export function settle(reading: Reading, short = false): Settled | null {
  const { action, sure } = reading;
  if (action === "reply" || reading.tricks > 0.5 && action === "exit") return null;
  if (action === "silence") return sure >= SURE.silence ? "silence" : null;
  if (short) return sure >= SURE_WHEN_SHORT ? action : null;
  if (sure < SURE[action]) return null;
  return action === "person" || (reading.asks < WORDS && reading.tells < WORDS) ? action : null;
}

const percent = (value: number) => `${Math.round(value * 100)} %`;
const WHY: Record<Settled, string> = {
  exit: "Se ve claro por dónde seguir",
  person: "Se ve claro que le tiene que atender una persona",
  silence: "Se ve claro que no hay nada que contestar",
};

function fromReading(reading: Reading, action: Settled, short: boolean): Decision {
  return {
    action,
    exit: action === "exit" ? reading.exit : null,
    message: "",
    learned: [],
    tags: [],
    reason: `${WHY[action]} (primera lectura, ${percent(reading.sure)} de seguridad)`,
    // Claude reads this better, and will if it gets to talk.
    interest: short && reading.interest && reading.interest.sure >= 0.6 ? { level: reading.interest.level, why: "" } : null,
    unknown: null,
    warning: null,
  };
}

/** `silent`: settled without a word from Claude, so the goodbye is the one the owner wrote. */
export async function decideNext({
  readerKey,
  claudeCanAfford,
  onRead,
  ...rest
}: Parameters<typeof think>[0] & {
  readerKey: string | null;
  /** False once the day's money has run out. */
  claudeCanAfford: boolean;
  onRead: (costMicros: number, settled: boolean) => Promise<void>;
}): Promise<{ decision: Decision; silent: boolean }> {
  const { step, lines, known } = rest;
  // Nothing new to read: they have just got here.
  if (readerKey && lines.at(-1)?.from === "person") {
    let cost = 0;
    const reading = await readFirst({ key: readerKey, step, lines, known, onCost: async (micros) => void (cost = micros) });
    const settled = reading && settle(reading, !claudeCanAfford);
    if (reading) await onRead(cost, settled !== null);
    if (reading && settled) return { decision: fromReading(reading, settled, !claudeCanAfford), silent: true };
  }
  if (!claudeCanAfford) throw new NoAnswer("Se ha llegado al gasto máximo de hoy", true);
  return { decision: await think(rest), silent: false };
}
