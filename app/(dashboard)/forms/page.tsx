"use client";

/** The forms people fill in from a conversation, and who has done it. */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { FormCard, FormLine } from "@/lib/forms/panel";

const STATUS: Record<FormLine["status"], string> = { OPEN: "A medias", WRITING: "Escribiendo su plan", READY: "Con su plan", FAILED: "El plan no ha salido" };
const day = (iso: string) => new Date(iso).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

async function call(url: string, method: string, body: object) {
  const payload = await (await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
  if (!payload.success) throw new Error(payload.error);
  return payload.data as { secret: string | null } | undefined;
}

export default function FormsPage() {
  const [forms, setForms] = useState<FormCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const payload = await (await fetch("/api/forms", { cache: "no-store" })).json();
      if (!payload.success) throw new Error();
      setForms(payload.data);
    } catch {
      setError("No se han podido cargar los formularios. Recarga la página.");
    }
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  return (
    <div className="space-y-6">
      <p className="max-w-2xl text-sm text-muted">Quien rellena un formulario recibe al momento un plan escrito para su negocio. Si encaja, debajo le sale el calendario para reservar una llamada.</p>
      {error && <p role="alert" className="rounded-xl border border-error/30 bg-error/10 p-4 text-sm">{error}</p>}
      {!forms && !error && <div className="panel h-64 rounded-xl" aria-label="Cargando" />}
      {forms?.length === 0 && <p className="panel rounded-xl p-6 text-sm text-muted">Todavía no hay ninguno.</p>}
      {forms?.map((form) => <Card key={form.id} form={form} onChange={load} />)}
    </div>
  );
}

function Card({ form, onChange }: { form: FormCard; onChange: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  const [calendar, setCalendar] = useState(form.calendarUrl);
  const [crm, setCrm] = useState(form.webhookUrl);
  const [secret, setSecret] = useState<{ of: "calendar" | "crm"; value: string } | null>(null);
  const url = `/api/forms/${form.id}`;

  async function change(body: object, of: "calendar" | "crm" = "calendar") {
    setError(null);
    try {
      const outcome = await call(url, "PATCH", body);
      if (outcome?.secret) setSecret({ of, value: outcome.secret });
      await onChange();
    } catch (problem) {
      setError(problem instanceof Error && problem.message ? problem.message : "No se ha podido guardar. Vuelve a intentarlo.");
    }
  }
  async function retry(line: FormLine) {
    setError(null);
    try {
      await call(url, "POST", { response: line.id });
      await onChange();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "No se ha podido.");
    }
  }

  const { opened, finished, fit, booked } = form.counts;
  return (
    <section className="panel space-y-5 rounded-xl p-5" aria-label={form.name}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">{form.name}</h2>
          <p className="text-sm text-muted">@{form.account} · {form.questions} preguntas</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a className="ui-button" href={form.address} target="_blank" rel="noreferrer">Probarlo</a>
          <button type="button" role="switch" aria-checked={form.isActive} className={`ui-button ${form.isActive ? "ui-button-primary" : ""}`} onClick={() => void change({ isActive: !form.isActive })}>
            {form.isActive ? "Encendido" : "Apagado"}
          </button>
        </div>
      </div>
      {error && <p role="alert" className="rounded-xl border border-error/30 bg-error/10 p-4 text-sm">{error}</p>}
      <p className="text-sm">
        {opened === 0 ? "Nadie lo ha abierto todavía." : <>Lo han abierto <b>{opened}</b>, lo han terminado <b>{finished}</b>, encajan <b>{fit}</b> y han reservado llamada <b>{booked}</b>.</>}
      </p>

      {form.lines.length > 0 && (
        <ul className="divide-y divide-border border-y border-border text-sm">
          {form.lines.map((line) => (
            <li key={line.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium">
                  {line.name || (line.instagram ? `@${line.instagram}` : line.contactId ? "Sin nombre visible" : "Prueba tuya")}
                  {line.name && line.instagram && <span className="font-normal text-muted"> @{line.instagram}</span>}
                  {line.name && !line.contactId && <span className="font-normal text-muted"> (prueba tuya)</span>}
                </p>
                <p className="break-words text-muted">
                  {line.status === "FAILED" ? <span className="text-error">{STATUS.FAILED}: {line.problem}</span> : line.title || STATUS[line.status]}
                  {line.status === "WRITING" && line.problem && `. ${line.problem}`}
                </p>
                <p className="text-xs text-muted">
                  {day(line.at)}
                  {line.bookedFor ? ` · Llamada el ${day(line.bookedFor)}` : line.fits ? " · Encaja, sin llamada" : line.fits === false ? " · No encaja" : ""}
                </p>
              </div>
              <div className="flex gap-2">
                {line.status === "FAILED" && <button type="button" className="ui-button" onClick={() => void retry(line)}>Volver a escribirlo</button>}
                {line.status === "READY" && <a className="ui-button" href={line.plan} target="_blank" rel="noreferrer">Ver su plan</a>}
                {line.contactId && <Link className="ui-button" href={`/contacts/${form.accountId}/${line.contactId}`}>Su ficha</Link>}
              </div>
            </li>
          ))}
        </ul>
      )}

      <details className="group">
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">Calendario y CRM</summary>
        <div className="mt-3 grid gap-6 lg:grid-cols-2">
          <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void change({ calendarUrl: calendar.trim() }); }}>
            <label className="block space-y-2 text-sm">
              <span className="font-medium">Enlace de tu calendario de Cal.com</span>
              <input className="ui-field" type="url" placeholder="https://cal.com/tu-nombre/llamada" value={calendar} onChange={(event) => setCalendar(event.target.value)} />
              <span className="block text-muted">Solo le sale a quien encaja. Sin él, a todos les sale el otro botón.</span>
            </label>
            <button className="ui-button" disabled={calendar.trim() === form.calendarUrl}>Guardar el enlace</button>
            {form.calendarUrl && (
              <div className="space-y-2 border-t border-border pt-3 text-sm">
                <p>{form.calendarConnected ? "Los avisos de Cal.com están preparados: cuando alguien reserve, te llega a Slack y se apunta en su ficha." : "Falta un paso para enterarte de las reservas: que Cal.com avise a OpenReply."}</p>
                <button type="button" className="ui-button" onClick={() => void change({ newCalendarSecret: true })}>{form.calendarConnected ? "Hacer otra clave" : "Preparar los avisos"}</button>
                {secret?.of === "calendar" && (
                  <dl className="space-y-2 rounded-xl bg-surface-hover p-4">
                    <dt className="text-muted">En Cal.com entra en Settings, Webhooks, New. En «Subscriber URL» pega esto:</dt>
                    <dd className="select-all break-all font-mono text-xs">{form.noticesTo}</dd>
                    <dt className="text-muted">Y en «Secret» esto. No se vuelve a enseñar:</dt>
                    <dd className="select-all break-all font-mono text-xs">{secret.value}</dd>
                  </dl>
                )}
              </div>
            )}
          </form>
          <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void change({ webhookUrl: crm.trim() }, "crm"); }}>
            <label className="block space-y-2 text-sm">
              <span className="font-medium">Dónde mandar los datos (n8n, Make o tu CRM)</span>
              <input className="ui-field" type="url" placeholder="https://" value={crm} onChange={(event) => setCrm(event.target.value)} />
              <span className="block text-muted">Se manda solo quien termina el formulario y acepta que guardes sus datos. Vacío, no sale nada de aquí.</span>
            </label>
            <button className="ui-button" disabled={crm.trim() === form.webhookUrl}>Guardar</button>
            {secret?.of === "crm" && <p className="rounded-xl bg-surface-hover p-4 text-sm">Clave para comprobar que lo mandamos nosotros. No se vuelve a enseñar: <span className="select-all break-all font-mono text-xs">{secret.value}</span></p>}
          </form>
        </div>
      </details>
    </section>
  );
}
