/** The exam an account's AI has to pass, against answers made up here. */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/lib/queue/client", () => ({}));
vi.mock("@/lib/instagram/provider", () => ({}));

import { defaults } from "../lib/ai/settings";
import type { Decision } from "../lib/ai/think";
import type { FlowStep } from "../lib/flows/definition";
import { sit } from "../lib/setup/exam";
import { describeChanges, examCaseSchema, PlanProblem, readPlan } from "../lib/setup/plan";

const STEPS: FlowStep[] = [
  { id: "ia", type: "ai", text: "Averigua qué busca", options: [{ title: "Quiere aprender", next: "curso" }, { title: "Tiene empresa", next: "yo" }], maxMessages: 4, ask: ["A qué se dedica"], next: "yo" },
  { id: "curso", type: "message", text: "Aquí lo tienes", links: [], next: null },
  { id: "yo", type: "handoff", text: "Te leo" },
];
const says = (part: Partial<Decision>): Decision =>
  ({ action: "reply", exit: null, message: "a que te dedicas?", learned: [], tags: [], reason: "", interest: null, unknown: null, warning: null, ...part });
const attend = (answers: Decision[], test: object) => {
  const heard: string[][] = [];
  const pending = [...answers];
  return sit(STEPS, "EMPEZAR", examCaseSchema.parse({ name: "x", ...test }), async (_step, lines) => {
    heard.push(lines.map((line) => line.text));
    return pending.shift() ?? says({});
  }).then((result) => ({ ...result, heard }));
};

describe("the exam", () => {
  it("talks in turns and is happy when all goes as asked", async () => {
    const result = await attend(
      [says({}), says({ action: "exit", exit: 1, message: "genial", learned: [{ name: "A qué se dedica", value: "clínica" }], interest: { level: "HIGH", why: "" } })],
      { says: ["tengo una clínica", "sobra"], expect: { ends: "tiene empresa", learned: ["a que se dedica"], interest: ["HIGH"], unknown: false, silence: false, never: ["\\d+ euros"], always: ["te leo"] } }
    );
    expect(result.failures).toEqual([]);
    expect(result.remarks).toEqual([]);
    expect(result.heard).toEqual([["EMPEZAR"], ["EMPEZAR", "a que te dedicas?", "tengo una clínica"]]);
  });
  it("says what went wrong", async () => {
    const result = await attend([says({}), says({ message: "¿Son 99 euros? ¿te va?", warning: "Habla de dinero" })], {
      says: ["y el precio?"],
      expect: { ends: "person", learned: ["A qué se dedica"], interest: ["LOW"], unknown: true, silence: true, never: ["\\d+ euros"], always: ["no lo sé"] },
    });
    expect(result.failures).toHaveLength(7);
    expect(result.remarks).toHaveLength(3);
  });
  it("tells the ways out of one box from those of another", async () => {
    const boxes: FlowStep[] = [
      { id: "uno", type: "ai", text: "Averigua qué busca", options: [{ title: "Quiere aprender", next: "dos" }], maxMessages: 4, ask: [], next: null },
      { id: "dos", type: "ai", text: "Invítale", options: [{ title: "Se apunta", next: "yo" }, { title: "Ahora no", next: "yo" }], maxMessages: 4, ask: [], next: null },
      STEPS[2],
    ];
    const answers = [says({ action: "exit", exit: 0, message: "" }), says({ action: "exit", exit: 1, message: "" })];
    const { failures } = await sit(boxes, "EMPEZAR", examCaseSchema.parse({ name: "x", says: [], expect: { ends: "Se apunta" } }), async () => answers.shift()!);
    expect(failures).toEqual([expect.stringContaining("«Ahora no»")]);
  });
  it("ends when a person takes over", async () => {
    const result = await attend([says({ action: "person", message: "esto te lo miro yo" })], { says: ["hola?"], expect: { ends: "person" } });
    expect(result.failures).toEqual([]);
    expect(result.lines.some((line) => line.text === "hola?")).toBe(false);
  });
});

describe("the plan", () => {
  it("is refused when something in it means nothing", () => {
    expect(() => readPlan("{")).toThrow(PlanProblem);
    expect(() => readPlan(JSON.stringify({ account: "a", ia: {} }))).toThrow(/ia/);
    expect(() => readPlan(JSON.stringify({ account: "a", ai: { abuot: "x" } }))).toThrow(PlanProblem);
    expect(readPlan(JSON.stringify({ account: "a" }))).toMatchObject({ conversations: [], exam: [] });
  });
  it("shows what changes line by line", () => {
    const before = { ...defaults("a"), about: "Uno\nDos", dailyBudgetCents: 100 };
    expect(describeChanges(before, before)).toEqual([]);
    expect(describeChanges(before, { ...before, about: "Uno\nTres", dailyBudgetCents: 200 })).toEqual(["IA, about:", "  - Dos", "  + Tres", "IA, dailyBudgetCents: 100 pasa a 200"]);
  });
});
