"use client";

/** Conversations that OpenReply holds by itself in the DMs. */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import FlowSwitch from "@/components/flow-switch";
import type { FlowTrigger } from "@/lib/flows/definition";
import { describeStart } from "@/lib/flows/edit";

interface FlowRow {
  id: string;
  name: string;
  trigger: FlowTrigger;
  keywords: string[];
  matchAll: boolean;
  campaignIds: string[];
  isActive: boolean;
  steps: unknown[];
  instagramAccount: { username: string };
  runs: Partial<Record<"ACTIVE" | "WAITING" | "DONE" | "HUMAN" | "EXPIRED" | "FAILED", number>>;
}

export default function FlowsPage() {
  const [flows, setFlows] = useState<FlowRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clashes, setClashes] = useState<string[]>([]);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/flows", { cache: "no-store" });
      const payload = await response.json();
      if (!payload.success) throw new Error(payload.error);
      setFlows(payload.data);
      setError(null);
    } catch {
      setError("No se han podido cargar las conversaciones.");
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-xl text-sm text-muted">
          Alguien te escribe, comenta un reel o contesta a una historia y OpenReply conversa: pregunta, manda audios tuyos y enlaces, y te avisa cuando toca que contestes tú.
        </p>
        <Link href="/flows/new" className="ui-button ui-button-primary shrink-0">Nueva conversación</Link>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-error/30 bg-error/10 p-4 text-sm">
          <p>{error}</p>
          <button type="button" className="ui-button mt-3" onClick={() => void load()}>Volver a cargar</button>
        </div>
      )}
      {clashes.length > 0 && (
        <div role="status" className="space-y-1 rounded-xl border border-warning/30 bg-warning/10 p-4 text-sm">
          {clashes.map((clash) => <p key={clash}>{clash}</p>)}
        </div>
      )}

      {!flows && !error && <div className="panel h-36 rounded-xl" aria-label="Cargando" />}
      {flows?.length === 0 && (
        <div className="panel rounded-xl p-8 text-center sm:py-20">
          <h2 className="mb-2 text-lg font-semibold">Aún no hay conversaciones</h2>
          <p className="mx-auto mb-6 max-w-sm text-sm text-muted">Crea la primera con la palabra que tengas en tu biografía. La puedes probar aquí antes de activarla.</p>
          <Link href="/flows/new" className="ui-button ui-button-primary">Crear la primera</Link>
        </div>
      )}

      <ul className="space-y-3">
        {flows?.map((flow) => {
          const { ACTIVE = 0, WAITING = 0, DONE = 0, HUMAN = 0, EXPIRED = 0, FAILED = 0 } = flow.runs;
          const total = ACTIVE + WAITING + DONE + HUMAN + EXPIRED + FAILED;
          return (
            <li key={flow.id} className="panel flex flex-wrap items-center gap-4 rounded-xl p-5 sm:p-6">
              <Link href={`/flows/${flow.id}`} className="min-w-[12rem] flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-medium">{flow.name}</span>
                  <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted">@{flow.instagramAccount.username}</span>
                  <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${flow.isActive ? "bg-success/10 text-success" : "bg-zinc-500/10 text-muted"}`}>
                    {flow.isActive ? "Activa" : "Apagada"}
                  </span>
                </span>
                <span className="mt-2 block text-sm text-muted">
                  {describeStart(flow)}
                </span>
                <span className="mt-2 block text-xs text-muted ui-tabular">
                  {total === 0
                    ? "Todavía no la ha usado nadie"
                    : [
                        `${total} ${total === 1 ? "persona" : "personas"}`,
                        HUMAN && `${HUMAN} ${HUMAN === 1 ? "espera" : "esperan"} tu respuesta`,
                        WAITING + ACTIVE && `${WAITING + ACTIVE} sin terminar`,
                        FAILED && `${FAILED} con error`,
                      ].filter(Boolean).join(" · ")}
                </span>
              </Link>
              <div className="ml-auto flex items-center gap-4">
                <Link href={`/flows/${flow.id}`} className="ui-button" aria-label={`Editar ${flow.name}`}>Editar</Link>
                <FlowSwitch
                  id={flow.id}
                  name={flow.name}
                  isActive={flow.isActive}
                  onError={setError}
                  onChanged={(isActive, found) => {
                    setError(null);
                    setClashes(found);
                    setFlows((current) => current?.map((row) => (row.id === flow.id ? { ...row, isActive } : row)) ?? null);
                  }}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
