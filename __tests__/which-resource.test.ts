import { describe, expect, it } from "vitest";
import { findProblem } from "../lib/ai/think";
import { introduce } from "../lib/ai/settings";
import { guess, soundsLikeTrouble, wantsResource, type Resource } from "../lib/ai/which-resource";

const resource = (automationId: string, keywords: string[], askedHoursAgo: number | null = null): Resource => ({
  automationId, name: automationId, keywords, message: "", askedHoursAgo,
});

describe("someone says a resource never arrived", () => {
  it.each([
    "comenté DUO y no me llega nada", "Hola! comente en tu video y nada", "no me ha llegado el enlace", "No lo he recibido",
    "sigo esperando el recurso", "el link no funciona", "el enlace no se abre", "no me lo habéis enviado", "todavía nada",
    "no me va el enlace", "nunca me llegó", "donde está la guía?", "I didn't get the link",
    "me puedes pasar la guia de los duos que salia en tu reel?", "Quiero el recurso", "me mandas el PDF del vídeo?", "dame la plantilla", "me pasas los prompts que usas?",
  ])("recognises «%s»", (text) => expect(wantsResource(text)).toBe(true));

  it.each([
    "hola que tal", "gracias, ya me llegó", "quedamos mañana?", "no va a poder ser", "duo", "no me mandes más mensajes",
    "cuando es la mentoria?", "me encanta tu contenido", "quiero aprender a usar claude", "que guia mas buena", "quiero hacer mejores prompts",
  ])("ignores «%s»", (text) => expect(wantsResource(text)).toBe(false));

  it("notices payments", () => {
    expect(soundsLikeTrouble("he pagado y no me llega")).toBe(true);
    expect(soundsLikeTrouble("me habéis cobrado dos veces")).toBe(true);
    expect(soundsLikeTrouble("en esta página no me llega")).toBe(false);
  });

  it("guesses without the AI only when there is one candidate", () => {
    const duo = resource("duo", ["DUO"]);
    const one = resource("claude1", ["CLAUDE"]);
    const two = resource("claude2", ["CLAUDE"], 5);
    expect(guess(["puse dúo y nada"], [duo, one], false)).toEqual({ kind: "send", resource: duo });
    expect(guess(["puse claude y nada"], [duo, one, two], false)).toEqual({ kind: "send", resource: two });
    expect(guess(["puse claude y nada"], [one, resource("otra", ["CLAUDE"])], false)).toEqual({ kind: "ask" });
    expect(guess(["no me llega nada"], [duo, two], false)).toEqual({ kind: "send", resource: two });
    expect(guess(["no me llega el paquete"], [duo], false)).toEqual({ kind: "other" });
    expect(guess(["no me llega el enlace"], [duo], false)).toEqual({ kind: "ask" });
  });
});

it("knows Spanish written in a hurry", () => {
  for (const text of ["tranquilo, tengo gente empezando desde cero", "aqui nadie nace sabiendo", "dime como quieres montarlo", "cuentame algo mas", "Tranqui, no necesitas saber programar.", "Normal, Zapier al principio lía bastante."])
    expect(findProblem(text, "reply", "")).toBeNull();
  for (const text of ["We can call you tomorrow", "Posso te chamar amanhã", "Ti chiamo io domani mattina", "Je te rappelle demain matin"])
    expect(findProblem(text, "reply", "")).toBe("No parece español");
});

it("keeps the notice apart from the answer", () => {
  expect(introduce("Por aqui contesta mi IA", "Genial")).toBe("Por aqui contesta mi IA. Genial");
  expect(introduce("Contesta mi IA!", "Genial")).toBe("Contesta mi IA! Genial");
});
