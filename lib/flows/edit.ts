/**
 * What the editor does to a conversation, without any screen.
 *
 * On screen there are three kinds of box: a message, the AI and "your turn".
 * Whether a message waits for an answer follows from its buttons, so nobody has to
 * choose between a "message" and a "question".
 */
import {
  audioOf,
  findStep,
  MAX_EXITS,
  MAX_OPTIONS,
  MAX_STEPS,
  nudgeOf,
  nextIds,
  reachableIds,
  type AiStep,
  type FlowStep,
  type FlowTrigger,
  type QuestionStep,
} from "./definition";

export interface StepButton {
  title: string;
  /** With it the button opens a page; without it, it leads to `next`. */
  url?: string;
  next: string | null;
}

/** A place an arrow can leave from: a button, or the box itself. */
export type Output = "next" | `b${number}`;
/** What to do there. "add" puts a new button in the box first. */
export type Choice =
  | { do: "message"; at?: { x: number; y: number } }
  | { do: "audio"; at?: { x: number; y: number } }
  | { do: "ai"; at?: { x: number; y: number } }
  | { do: "handoff"; at?: { x: number; y: number } }
  | { do: "link" }
  | { do: "go"; to: string }
  | { do: "end" };

export function readButtons(step: FlowStep): StepButton[] {
  if (step.type === "message") return step.links.map((link) => ({ ...link, next: null }));
  return step.type === "handoff" ? [] : step.options;
}

/** Buttons of a message, or ways out of the AI. */
export function maxButtons(step: FlowStep) {
  return step.type === "handoff" || audioOf(step) ? 0 : step.type === "ai" ? MAX_EXITS : MAX_OPTIONS;
}

/** True when some button leads somewhere, so the message has to wait. */
export function hasAnswers(step: FlowStep): boolean {
  return step.type === "question" && step.options.some((option) => option.url === undefined);
}

export function writeButtons(step: FlowStep, buttons: StepButton[]): FlowStep {
  if (step.type === "handoff") return step;
  if (step.type === "ai")
    return { ...step, options: buttons.map(({ title, next }) => ({ title, next })) };
  const { id, at, tag, text, audio, next } = step;
  const answers = buttons.some((button) => button.url === undefined);
  // Losing its last answer, it only keeps waiting if something comes after.
  if (answers || (step.type === "question" && (!hasAnswers(step) || next !== null)))
    return {
      id, at, tag, text, audio, next,
      type: "question",
      saveAs: step.type === "question" ? step.saveAs : "",
      options: buttons,
      nudge: nudgeOf(step),
    };
  return {
    id, at, tag, text, audio, next,
    type: "message",
    links: buttons.map(({ title, url }) => ({ title, url: url ?? "" })),
  };
}

/** Only for a message without answers: go on at once, or once they write. */
export function setWaits(step: FlowStep, waits: boolean): FlowStep {
  if (step.type === "handoff" || step.type === "ai" || hasAnswers(step)) return step;
  const { id, at, tag, text, audio, next } = step;
  const buttons = readButtons(step);
  return waits
    ? { id, at, tag, text, audio, next, type: "question", saveAs: "", options: buttons }
    : { id, at, tag, text, audio, next, type: "message", links: buttons.map(({ title, url }) => ({ title, url: url ?? "" })) };
}

export function readOutput(step: FlowStep, output: Output): string | null {
  if (step.type === "handoff") return null;
  return output === "next" ? step.next : (readButtons(step)[Number(output.slice(1))]?.next ?? null);
}

function writeOutput(step: FlowStep, output: Output, next: string | null): FlowStep {
  if (step.type === "handoff") return step;
  if (output === "next") return { ...step, next };
  return writeButtons(
    step,
    readButtons(step).map((button, index) =>
      `b${index}` === output ? { title: button.title, next } : button
    )
  );
}

/** What is still missing in a box, in the words shown on it. */
export function missing(step: FlowStep): string | null {
  if (step.type === "handoff") return null;
  const buttons = readButtons(step);
  const reminder = nudgeOf(step);
  if (reminder && !reminder.text.trim()) return "Falta el texto del recordatorio";
  if (step.type === "ai") {
    if (!step.text.trim()) return "Falta decirle qué tiene que conseguir";
    return buttons.some((button) => !button.title.trim()) ? "Falta el nombre de una salida" : null;
  }
  if (step.audio) return step.audio.id ? null : "Falta grabar el audio";
  if (!step.text.trim()) return "Falta el texto";
  if (buttons.some((button) => !button.title.trim())) return "Falta el nombre de un botón";
  if (buttons.some((button) => button.url !== undefined && !/^https:\/\/\S+\.\S+/.test(button.url)))
    return "Falta el enlace de un botón";
  return null;
}

export function newId() {
  return `p${Math.random().toString(36).slice(2, 10)}`;
}

/** Carries out a choice. `created` is the box to show next, if there is one. */
export function choose(
  steps: FlowStep[],
  stepId: string,
  output: Output | "add",
  choice: Choice
): { steps: FlowStep[]; created?: string } {
  let step = findStep(steps, stepId);
  if (!step || step.type === "handoff") return { steps };
  let place: Output;
  if (output === "add") {
    const buttons = readButtons(step);
    if (buttons.length >= maxButtons(step)) return { steps };
    step = writeButtons(step, [...buttons, { title: "", next: null }]);
    place = `b${buttons.length}`;
  } else place = output;

  const put = (updated: FlowStep, extra: FlowStep[] = []) => [
    ...steps.map((other) => (other.id === stepId ? updated : other)),
    ...extra,
  ];
  if (choice.do === "link") {
    const updated = writeButtons(
      step,
      readButtons(step).map((button, index) =>
        `b${index}` === place ? { title: button.title, url: button.url ?? "", next: null } : button
      )
    );
    return { steps: put(updated) };
  }
  if (choice.do === "end") return { steps: put(writeOutput(step, place, null)) };
  if (choice.do === "go") return { steps: put(writeOutput(step, place, choice.to)) };

  // One "your turn" box is enough: every arrow that needs it goes to the same.
  const person = steps.find((other) => other.type === "handoff");
  if (choice.do === "handoff" && person) return { steps: put(writeOutput(step, place, person.id)) };
  if (steps.length >= MAX_STEPS) return { steps };
  const id = newId();
  if (choice.do === "ai") {
    // Born with somewhere to go when it does not manage: a person.
    const box: FlowStep = { id, at: choice.at, type: "ai", text: "", options: [], maxMessages: 6, ask: [], next: person?.id ?? null };
    return { steps: put(writeOutput(step, place, id), [box]), created: id };
  }
  const created: FlowStep =
    choice.do === "handoff"
      ? { id, at: choice.at, type: "handoff", text: "" }
      : {
          id,
          at: choice.at,
          type: "message",
          text: "",
          ...(choice.do === "audio" ? { audio: { id: "", seconds: 0 } } : {}),
          links: [],
          next: null,
        };
  return { steps: put(writeOutput(step, place, id), [created]), created: id };
}

function removeFrom(step: QuestionStep | AiStep, clear: (next: string | null) => string | null): FlowStep {
  const next = clear(step.next);
  return step.type === "ai"
    ? { ...step, next, options: step.options.map((option) => ({ ...option, next: clear(option.next) })) }
    : { ...step, next, options: step.options.map((option) => ({ ...option, next: clear(option.next) })) };
}

export function removeStep(steps: FlowStep[], id: string): FlowStep[] {
  const clear = (next: string | null) => (next === id ? null : next);
  return steps
    .filter((step) => step.id !== id)
    .map((step) =>
      step.type === "message"
        ? { ...step, next: clear(step.next) }
        : step.type === "handoff"
          ? step
          : removeFrom(step, clear)
    );
}

/** The first step is the entry point, so choosing it means moving it there. */
export function startAt(steps: FlowStep[], id: string): FlowStep[] {
  const first = findStep(steps, id);
  return first ? [first, ...steps.filter((step) => step.id !== id)] : steps;
}

/** "Mensaje 2" or "Audio 1", each counted apart; the other boxes by what they do. */
export function stepName(steps: FlowStep[], id: string): string {
  const robots = steps.filter((step) => step.type === "ai");
  const robot = robots.findIndex((step) => step.id === id);
  if (robot >= 0) return robots.length > 1 ? `Contesta la IA (${robot + 1})` : "Contesta la IA";
  const spoken = steps.filter((step) => audioOf(step));
  const recording = spoken.findIndex((step) => step.id === id);
  if (recording >= 0) return `Audio ${recording + 1}`;
  const messages = steps.filter((step) => (step.type === "message" || step.type === "question") && !step.audio);
  const index = messages.findIndex((step) => step.id === id);
  return index >= 0 ? `Mensaje ${index + 1}` : "Te toca a ti";
}

/** When a conversation begins, in one line. */
export function describeStart(flow: { trigger: FlowTrigger; keywords: string[]; matchAll: boolean; campaignIds: string[] }) {
  const words = flow.keywords.join(", ");
  const { length } = flow.campaignIds;
  if (flow.trigger === "FOLLOW") return "Cuando empieza a seguirte";
  if (flow.trigger === "STORY")
    return flow.matchAll ? "Cuando contestan a una historia" : `Cuando contestan ${words} a una historia`;
  if (flow.trigger === "RESOURCE")
    return flow.matchAll
      ? "Después de recibir el recurso de cualquier campaña"
      : `Después de recibir el recurso de ${length} ${length === 1 ? "campaña" : "campañas"}`;
  return `Cuando escriben ${words}`;
}

export const CARD_WIDTH = 264;
export const GAP_X = 88;
const GAP_Y = 36;

function guessHeight(step: FlowStep) {
  return 170 + Math.ceil(step.text.length / 34) * 20 + readButtons(step).length * 60;
}

/** Columns from left to right, in the order people go through them. */
export function arrange(steps: FlowStep[], heights: Record<string, number> = {}) {
  const depth = new Map<string, number>();
  const order: FlowStep[] = [];
  const queue: Array<[string, number]> = steps[0] ? [[steps[0].id, 1]] : [];
  while (queue.length > 0) {
    const [id, column] = queue.shift()!;
    const step = findStep(steps, id);
    if (!step || depth.has(id)) continue;
    depth.set(id, column);
    order.push(step);
    queue.push(...nextIds(step).map((next): [string, number] => [next, column + 1]));
  }
  const reached = reachableIds(steps);
  const last = Math.max(0, ...depth.values());
  for (const step of steps)
    if (!reached.has(step.id)) {
      depth.set(step.id, last + 1);
      order.push(step);
    }
  const bottom = new Map<number, number>();
  const places: Record<string, { x: number; y: number }> = {};
  for (const step of order) {
    const column = depth.get(step.id)!;
    const y = bottom.get(column) ?? 0;
    places[step.id] = step.at ?? { x: column * (CARD_WIDTH + GAP_X), y };
    if (!step.at) bottom.set(column, y + (heights[step.id] ?? guessHeight(step)) + GAP_Y);
  }
  return places;
}
