"use client";

/** A chat you can try out while editing. Nothing here reaches Instagram. */
import { useState } from "react";
import type { FlowStep } from "@/lib/flows/definition";
import { simulate } from "@/lib/flows/simulate";

export default function FlowPreview({ steps, opening }: { steps: FlowStep[]; opening: string }) {
  const [replies, setReplies] = useState<string[]>([]);
  const [text, setText] = useState("");
  const { lines, waiting } = simulate(steps, replies);
  const lastQuestion = lines.findLastIndex((line) => line.options);

  function reply(value: string) {
    if (!value.trim()) return;
    setReplies((current) => [...current, value.trim()]);
    setText("");
  }

  return (
    <section aria-label="Prueba de la conversación" className="panel flex flex-col rounded-xl">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h2 className="text-sm font-medium">Pruébala aquí</h2>
        <button type="button" className="ui-button" onClick={() => setReplies([])} disabled={replies.length === 0}>
          Empezar otra vez
        </button>
      </div>
      <div className="flex max-h-[60vh] min-h-64 flex-col gap-2 overflow-y-auto p-4" aria-live="polite">
        <p className={opening.startsWith("(") ? "self-center text-center text-xs text-muted" : "max-w-[85%] self-end rounded-2xl bg-accent px-4 py-2 text-sm text-black"}>
          {opening}
        </p>
        {lines.map((line, index) =>
          line.from === "note" ? (
            <p key={index} className="self-center py-2 text-center text-xs text-muted">{line.text}</p>
          ) : (
            <div
              key={index}
              className={`max-w-[85%] overflow-hidden rounded-2xl text-sm ${
                line.from === "person" ? "self-end bg-accent text-black" : "self-start bg-surface-hover"
              }`}
            >
              <p className="whitespace-pre-wrap break-words px-4 py-2">{line.text || "…"}</p>
              {line.links?.map((title, i) => (
                <span key={i} className="block border-t border-border px-4 py-2 text-center font-medium text-accent">
                  {title || "Botón"} <span aria-hidden="true">↗</span>
                </span>
              ))}
              {line.options?.map((title, i) => (
                <button
                  key={i}
                  type="button"
                  disabled={!waiting || index !== lastQuestion || !title}
                  onClick={() => reply(title)}
                  className="block min-h-11 w-full border-t border-border px-4 py-2 text-center font-medium text-accent disabled:text-muted"
                >
                  {title || "Botón"}
                </button>
              ))}
            </div>
          )
        )}
      </div>
      <form
        className="flex gap-2 border-t border-border p-3"
        onSubmit={(event) => { event.preventDefault(); reply(text); }}
      >
        <input
          className="ui-field"
          aria-label="Escribe como si fueras la otra persona"
          placeholder={waiting ? "Contesta como la otra persona" : "La conversación ha terminado"}
          value={text}
          disabled={!waiting}
          onChange={(event) => setText(event.target.value)}
        />
        <button className="ui-button" disabled={!waiting || !text.trim()}>Enviar</button>
      </form>
    </section>
  );
}
