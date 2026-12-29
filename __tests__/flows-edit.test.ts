import { describe, expect, it } from "vitest";
import { flowStepsSchema, optionIndex, type FlowStep, type QuestionStep } from "../lib/flows/definition";
import { arrange, choose, maxButtons, missing, readButtons, removeStep, setWaits, startAt, stepName, writeButtons } from "../lib/flows/edit";

const hello: FlowStep = { id: "a", type: "message", text: "Hola", links: [], next: null };

describe("editing a conversation on the canvas", () => {
  it("creates the next message from the box and joins them", () => {
    const { steps, created } = choose([hello], "a", "next", { do: "message", at: { x: 5, y: 6 } });
    expect(steps[0]).toMatchObject({ type: "message", next: created });
    expect(steps[1]).toMatchObject({ id: created, at: { x: 5, y: 6 } });
  });

  it("waits for an answer as soon as a button leads somewhere", () => {
    const { steps, created } = choose([hello], "a", "add", { do: "message" });
    expect(steps[0]).toMatchObject({ type: "question", options: [{ title: "", next: created }] });
  });

  it("stays a plain message while its buttons only open links", () => {
    const { steps } = choose([hello], "a", "add", { do: "link" });
    expect(steps[0]).toMatchObject({ type: "message", links: [{ title: "", url: "" }] });
    expect(missing(steps[0])).toMatch(/nombre/);
  });

  it("mixes links and answers, and never reads a link as an answer", () => {
    const mixed = writeButtons(hello, [
      { title: "Web", url: "https://ejemplo.test", next: null },
      { title: "Sigue", next: null },
    ]) as QuestionStep;
    expect(flowStepsSchema.safeParse([mixed]).success).toBe(true);
    expect(optionIndex(mixed, "web")).toBe(-1);
    expect(optionIndex(mixed, "sigue")).toBe(1);
    expect(readButtons(mixed)).toHaveLength(2);
  });

  it("sends every arrow for a person to the same box", () => {
    const first = choose([hello], "a", "add", { do: "handoff" });
    const second = choose(first.steps, "a", "next", { do: "handoff" });
    expect(second.steps.filter((step) => step.type === "handoff")).toHaveLength(1);
    expect(second.steps[0]).toMatchObject({ next: first.created });
  });

  it("cuts the arrows of a deleted box", () => {
    const { steps, created } = choose([hello], "a", "next", { do: "message" });
    expect(removeStep(steps, created!)).toEqual([hello]);
  });

  it("adds an audio, which keeps its recording while it waits or stops waiting", () => {
    const { steps, created } = choose([hello], "a", "next", { do: "audio" });
    expect(missing(steps[1])).toBe("Falta grabar el audio");
    expect([stepName(steps, "a"), stepName(steps, created!)]).toEqual(["Mensaje 1", "Audio 1"]);
    const audio = { id: "a".repeat(32), seconds: 9 };
    const recorded = { ...steps[1], audio } as FlowStep;
    expect([missing(recorded), maxButtons(recorded)]).toEqual([null, 0]);
    const waiting = setWaits(recorded, true);
    expect(waiting).toMatchObject({ type: "question", audio });
    expect(setWaits(waiting, false)).toMatchObject({ type: "message", audio });
    expect(choose([recorded], created!, "add", { do: "link" }).steps).toEqual([recorded]);
  });

  it("can wait for a written answer and stop waiting", () => {
    const waiting = setWaits({ ...hello, next: "b" }, true);
    expect(waiting).toMatchObject({ type: "question", next: "b" });
    expect(setWaits(waiting, false)).toMatchObject({ type: "message", next: "b" });
  });

  it("starts at the chosen box and names only the messages", () => {
    const steps: FlowStep[] = [hello, { id: "h", type: "handoff", text: "" }, { ...hello, id: "b" }];
    expect(startAt(steps, "b").map((step) => step.id)).toEqual(["b", "a", "h"]);
    expect([stepName(steps, "b"), stepName(steps, "h")]).toEqual(["Mensaje 2", "Te toca a ti"]);
  });

  it("lays boxes out in columns and respects the ones moved by hand", () => {
    const { steps, created } = choose([hello], "a", "next", { do: "message" });
    const places = arrange(steps);
    expect(places[created!].x).toBeGreaterThan(places.a.x);
    expect(arrange([{ ...hello, at: { x: 9, y: 9 } }]).a).toEqual({ x: 9, y: 9 });
  });
});
