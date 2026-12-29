"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import FlowEditor, { type FlowDraft } from "@/components/flow-editor";
import FlowResults from "@/components/flow-results";
import FlowSwitch from "@/components/flow-switch";
import type { Results } from "@/lib/flows/results";

interface Person {
  id: string;
  contactId: string;
  contactName: string | null;
  status: "ACTIVE" | "WAITING" | "DONE" | "HUMAN" | "EXPIRED" | "FAILED";
  answers: Array<{ saveAs: string; value: string }>;
  /** The AI has written an answer and it waits for a yes. */
  toApprove: boolean;
  createdAt: string;
}

const STATUS: Record<Person["status"], string> = {
  ACTIVE: "Enviando",
  WAITING: "Esperando su respuesta",
  DONE: "Terminada",
  HUMAN: "Te toca contestar",
  EXPIRED: "No contestó",
  FAILED: "No salió",
};

export default function FlowPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [flow, setFlow] = useState<(FlowDraft & { isActive: boolean; runs: Person[]; results: Results }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clashes, setClashes] = useState<string[]>([]);

  useEffect(() => {
    fetch(`/api/flows/${id}`, { cache: "no-store" })
      .then((response) => response.json())
      .then((payload) => {
        if (!payload.success) throw new Error(payload.error);
        setFlow(payload.data);
        setClashes(payload.clashes);
      })
      .catch(() => setError("No se ha podido abrir esta conversación."));
  }, [id]);

  async function remove() {
    if (!confirm("¿Borrar esta conversación y lo que ha contestado la gente? No se puede deshacer.")) return;
    try {
      const response = await fetch(`/api/flows/${id}`, { method: "DELETE" });
      if (!response.ok) throw new Error();
      router.push("/flows");
    } catch {
      setError("No se ha podido borrar. Vuelve a intentarlo.");
    }
  }

  if (!flow)
    return error ? (
      <div role="alert" className="rounded-xl border border-error/30 bg-error/10 p-4 text-sm">
        <p>{error}</p>
        <Link href="/flows" className="ui-button mt-3">Volver a conversaciones</Link>
      </div>
    ) : (
      <div className="panel h-64 rounded-xl" aria-label="Cargando" />
    );

  return (
    <div className="space-y-4">
      <Link href="/flows" className="inline-flex min-h-11 items-center gap-2 text-sm text-muted hover:text-foreground"><span aria-hidden="true">←</span> Volver a conversaciones</Link>
      {clashes.map((clash) => <p key={clash} className="text-sm text-warning">{clash}</p>)}
      {error && <p role="alert" className="rounded-xl border border-error/30 bg-error/10 p-4 text-sm">{error}</p>}
      <FlowEditor
        flowId={id}
        initial={{
          name: flow.name,
          instagramAccountId: flow.instagramAccountId,
          trigger: flow.trigger,
          keywords: flow.keywords,
          wholeWordMatch: flow.wholeWordMatch,
          matchAll: flow.matchAll,
          campaignIds: flow.campaignIds,
          startDelayMinutes: flow.startDelayMinutes,
          steps: flow.steps,
        }}
        toolbar={
          <div className="flex min-h-11 items-center gap-3 px-1 text-sm">
            <span className={flow.isActive ? "text-success" : "text-muted"}>{flow.isActive ? "Activa" : "Apagada"}</span>
            <FlowSwitch
              id={id}
              name={flow.name}
              isActive={flow.isActive}
              onError={setError}
              onChanged={(isActive, found) => {
                setError(null);
                if (isActive) setClashes(found);
                setFlow((current) => (current ? { ...current, isActive } : current));
              }}
            />
          </div>
        }
        people={
        <section>
          <FlowResults results={flow.results} />
          <h3 className="mb-3 text-base font-medium">Últimas personas</h3>
          {flow.runs.length === 0 && <p className="text-sm text-muted">Todavía no la ha usado nadie.</p>}
          <ul className="space-y-4">
            {flow.runs.map((person) => (
              <li key={person.id} className="text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <Link className="font-medium hover:underline" href={`/contacts/${flow.instagramAccountId}/${person.contactId}`}>{person.contactName ? `@${person.contactName}` : "Sin nombre visible"}</Link>
                  <span className={`text-xs ${person.toApprove || person.status === "HUMAN" ? "text-accent" : person.status === "FAILED" ? "text-error" : "text-muted"}`}>{person.toApprove ? "Te toca aprobar la respuesta" : STATUS[person.status]}</span>
                </div>
                <dl className="mt-1 space-y-1 text-xs text-muted">
                  {person.answers.map((item, index) => (
                    <div key={index} className="break-words"><dt className="inline">{item.saveAs || "Contestó"}: </dt><dd className="inline text-foreground">{item.value}</dd></div>
                  ))}
                </dl>
                <time className="mt-1 block text-xs text-muted" dateTime={person.createdAt}>{new Date(person.createdAt).toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short" })}</time>
              </li>
            ))}
          </ul>
        </section>
        }
      />
      <button type="button" className="ui-button ui-button-danger" onClick={() => void remove()}>Borrar conversación</button>
    </div>
  );
}
