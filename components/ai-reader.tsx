"use client";

/** The first reader: a button to allow it in OpenRouter and what it has saved today. */
import { useSearchParams } from "next/navigation";
import { useState } from "react";

export interface Reader {
  connected: boolean;
  reads: number;
  settled: number;
  spent: string;
}

const RETURNED: Record<string, { ok: boolean; text: string }> = {
  ok: { ok: true, text: "Conectado. Desde ahora Jev lee primero cada mensaje." },
  no: { ok: false, text: "No se ha conectado. Puede que lo cancelaras o que hayan pasado más de 10 minutos. Vuelve a pulsar el botón." },
  forbidden: { ok: false, text: "Tu usuario no puede cambiar la IA de esta cuenta." },
};

export function ReaderNotice() {
  const notice = RETURNED[useSearchParams().get("lector") ?? ""];
  return notice ? (
    <p role={notice.ok ? "status" : "alert"} className={`rounded-xl border p-4 text-sm ${notice.ok ? "border-success/30 bg-success/10" : "border-warning/30 bg-warning/10"}`}>{notice.text}</p>
  ) : null;
}

export default function AiReader({ account, reader, onChange }: { account: string; reader: Reader; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function call(method: "POST" | "DELETE") {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/ai/openrouter", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account }),
      });
      const payload = await response.json();
      if (!payload.success) throw new Error(payload.error);
      if (method === "POST") return window.location.assign(payload.data.url);
      onChange();
    } catch (problem) {
      setError(problem instanceof Error && problem.message ? problem.message : "No se ha podido hacer. Vuelve a intentarlo.");
    }
    setBusy(false);
  }

  return (
    <section className="panel space-y-4 rounded-xl p-5">
      <h2 className="text-base font-medium">5. Gastar menos con Jev (opcional)</h2>
      <p className="text-sm text-muted">Jev es otra IA, muy barata, que no escribe: solo lee y elige. Lee primero cada mensaje y Claude entra únicamente cuando hay que contestar con palabras.</p>
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
        <li>Lo que se ve claro lo resuelve solo: elegir un camino, una despedida, publicidad o alguien que pide hablar con una persona.</li>
        <li>Si duda o falla, contesta Claude como siempre. Nadie se queda sin respuesta por esto.</li>
        <li>Si un vídeo se hace viral y se acaba el gasto de hoy, sigue llevando a la gente por su camino.</li>
        <li>Lee los mensajes sin correos, teléfonos ni nombres de usuario, y por una vía que no los guarda.</li>
      </ul>
      {reader.connected ? (
        <>
          <p className="text-sm text-success">✓ Conectado con OpenRouter.</p>
          <p className="ui-tabular text-sm">
            {reader.reads === 0
              ? "Hoy todavía no ha leído ningún mensaje."
              : `Hoy ha leído ${reader.reads} ${reader.reads === 1 ? "mensaje" : "mensajes"} y ha resuelto ${reader.settled} sin Claude. Ha costado ${reader.spent}.`}
          </p>
          <button type="button" className="ui-button" disabled={busy} onClick={() => void call("DELETE")}>Dejar de usarlo</button>
          <p className="text-xs text-muted">Aquí se olvida el permiso. Para borrarlo del todo, quítalo también en <a className="underline" href="https://openrouter.ai/settings/keys" target="_blank" rel="noreferrer">tu cuenta de OpenRouter</a>.</p>
        </>
      ) : (
        <>
          <button type="button" className="ui-button ui-button-primary" disabled={busy} aria-busy={busy} onClick={() => void call("POST")}>{busy ? "Abriendo…" : "Conectar con OpenRouter"}</button>
          <p className="text-xs text-muted">Sin copiar claves: entras en OpenRouter, das permiso y vuelves aquí. Necesitas algo de saldo allí. Lleva puesto un tope de 5 $, que puedes cambiar antes de aceptar.</p>
        </>
      )}
      {error && <p role="alert" className="text-sm text-error">{error}</p>}
    </section>
  );
}
