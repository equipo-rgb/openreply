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
  ok: { ok: true, text: "Jev está conectado. Desde ahora lee primero cada mensaje." },
  no: { ok: false, text: "Jev no se ha conectado. Puede que lo cancelaras o que hayan pasado más de 10 minutos. Claude sigue contestando como siempre. Para repetirlo: Configurar, punto 5, «Conectar con OpenRouter»." },
  forbidden: { ok: false, text: "Tu usuario no puede cambiar la IA de esta cuenta." },
};

export function ReaderNotice() {
  const notice = RETURNED[useSearchParams().get("lector") ?? ""];
  return notice ? (
    <p role={notice.ok ? "status" : "alert"} className={`rounded-xl border p-4 text-sm ${notice.ok ? "border-success/30 bg-success/10" : "border-warning/30 bg-warning/10"}`}>{notice.text}</p>
  ) : null;
}

function How() {
  return (
    <div className="space-y-3 text-sm text-muted">
      <p>Jev es otra IA, muy barata, que no escribe: lee cada mensaje y elige qué toca. Claude entra solo cuando hay que contestar con palabras.</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>Si alguien ya ha dicho lo que busca, pide una persona o insulta, lo resuelve Jev.</li>
        <li>Si duda o falla, contesta Claude como siempre.</li>
        <li>Si un día se llega al gasto máximo, Claude para y Jev sigue con los casos claros. El resto te llega a ti.</li>
        <li>Antes de mandarle un mensaje se quitan los correos, los teléfonos y los nombres de usuario.</li>
      </ul>
    </div>
  );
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
      {reader.connected ? (
        <>
          <p className="text-sm text-success">✓ Conectado. Jev lee primero cada mensaje.</p>
          <p className="ui-tabular text-sm">
            {reader.reads === 0
              ? "Hoy todavía no ha leído ningún mensaje."
              : `Hoy ha leído ${reader.reads} ${reader.reads === 1 ? "mensaje" : "mensajes"} y ha resuelto ${reader.settled} sin gastar Claude. Ha costado ${reader.spent}.`}
          </p>
          <details className="text-sm text-muted">
            <summary className="cursor-pointer">Cómo funciona</summary>
            <div className="pt-3"><How /></div>
          </details>
          <button type="button" className="ui-button" disabled={busy} onClick={() => void call("DELETE")}>Dejar de usarlo</button>
          <p className="text-xs text-muted">Si lo pulsas, Claude vuelve a leer y contestar todo. Para anular del todo el permiso, quítalo también en <a className="underline" href="https://openrouter.ai/settings/keys" target="_blank" rel="noreferrer">tu cuenta de OpenRouter</a>.</p>
        </>
      ) : (
        <>
          <How />
          <button type="button" className="ui-button ui-button-primary" disabled={busy} aria-busy={busy} onClick={() => void call("POST")}>{busy ? "Abriendo…" : "Conectar con OpenRouter"}</button>
          <p className="text-xs text-muted">OpenRouter es la web donde se paga Jev. Entras, das permiso y vuelves aquí, sin copiar claves. Con 5 $ de saldo tienes para mucho tiempo. Viene puesto un máximo de 5 $ en total, que puedes cambiar allí.</p>
        </>
      )}
      {error && <p role="alert" className="text-sm text-error">{error}</p>}
    </section>
  );
}
