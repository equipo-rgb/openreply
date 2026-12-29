"use client";

/** Everything known about one person. */
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import InterestBadge from "@/components/interest-badge";
import type { Contact } from "@/lib/contacts/filter";
import { LEVEL_NAMES, LEVELS, type Interest } from "@/lib/contacts/interest";
import type { Moment } from "@/lib/contacts/store";
import type { PersonForm } from "@/lib/forms/person";

/** A chat: what they write on one side, what they get on the other. */
const LOOK: Record<Moment["kind"], string> = {
  asked: "self-center rounded-xl bg-accent/5 text-center",
  opened: "self-center rounded-xl text-center text-accent",
  said: "self-start rounded-2xl bg-surface-hover",
  sent: "self-end rounded-2xl bg-accent/15",
  failed: "self-center rounded-xl bg-error/10 text-center text-error",
};

const AUTHOR = { ai: "La IA", auto: "Automático" };
const day = (iso: string) => new Date(iso).toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric" });

export default function ContactPage() {
  const { account, person } = useParams<{ account: string; person: string }>();
  const url = `/api/contacts/${account}/${person}`;
  const [data, setData] = useState<{ contact: Contact; history: Moment[]; tags: string[]; forms: PersonForm[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [tag, setTag] = useState("");
  const [saved, setSaved] = useState(false);
  const chat = useRef<HTMLOListElement>(null);
  const loaded = data !== null;
  // The latest is at the bottom, as in any chat.
  useEffect(() => {
    if (loaded) chat.current?.scrollTo({ top: chat.current.scrollHeight });
  }, [loaded]);

  const load = useCallback(async () => {
    try {
      const payload = await (await fetch(url, { cache: "no-store" })).json();
      if (!payload.success) throw new Error(payload.error);
      setData(payload.data);
      setNote(payload.data.contact.note ?? "");
    } catch {
      setError("No se ha podido abrir esta persona.");
    }
  }, [url]);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function save(part: { tags?: string[]; note?: string; interest?: Interest | null }) {
    setSaved(false);
    setError(null);
    try {
      const response = await fetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(part),
      });
      const payload = await response.json();
      if (!payload.success) throw new Error(payload.error);
      setData((current) => current && { ...current, contact: payload.data.contact });
      setSaved(true);
    } catch {
      setError("No se ha podido guardar. Vuelve a intentarlo.");
    }
  }

  const back = <Link href="/contacts" className="inline-flex min-h-11 items-center gap-2 text-sm text-muted hover:text-foreground"><span aria-hidden="true">←</span> Volver a contactos</Link>;
  const alert = error && <p role="alert" className="rounded-xl border border-error/30 bg-error/10 p-4 text-sm">{error}</p>;
  if (!data) return <div className="space-y-4">{back}{alert || <div className="panel h-64 rounded-xl" aria-label="Cargando" />}</div>;

  const { contact, history, tags, forms } = data;
  const others = tags.filter((name) => !contact.tags.includes(name));
  const add = (name: string) => {
    const clean = name.trim();
    setTag("");
    if (clean && !contact.tags.includes(clean)) void save({ tags: [...contact.tags, clean] });
  };
  return (
    <div className="space-y-4">
      {back}
      {alert}
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="min-w-0 break-all text-xl font-semibold">{contact.name ? `@${contact.name}` : "Sin nombre visible"}</h2>
        <InterestBadge level={contact.interest.level} />
        {contact.waiting && <span className="rounded-full bg-warning/10 px-2.5 py-1 text-xs font-medium text-warning">Te toca contestar</span>}
        {contact.optedOut && <span className="rounded-full bg-error/10 px-2.5 py-1 text-xs font-medium text-error">Pidió que no le escribas</span>}
        {contact.name && (
          <>
            {!contact.optedOut && <a className="ui-button ui-button-primary" href={`https://ig.me/m/${encodeURIComponent(contact.name)}`} target="_blank" rel="noreferrer">Escribirle en Instagram</a>}
            <a className="ui-button" href={`https://www.instagram.com/${encodeURIComponent(contact.name)}/`} target="_blank" rel="noreferrer">Ver su perfil</a>
          </>
        )}
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="panel rounded-xl p-5">
          <h3 className="mb-4 text-base font-medium">Todo lo que ha pasado</h3>
          {history.length === 0 && <p className="text-sm text-muted">Todavía nada.</p>}
          <ol ref={chat} tabIndex={0} aria-label="Historial" className="flex max-h-[65vh] flex-col gap-3 overflow-y-auto *:shrink-0">
            {[...history].reverse().map((moment, index) => (
              <li key={index} className={`max-w-[85%] px-4 py-2 text-sm ${LOOK[moment.kind]}`}>
                {(moment.kind === "said" || moment.kind === "sent") && <span className="sr-only">{moment.kind === "said" ? "Escribió: " : "Le llegó: "}</span>}
                <p className="whitespace-pre-wrap break-words">{moment.text}</p>
                <time className="mt-1 block text-xs text-muted" dateTime={moment.at}>{moment.by && `${AUTHOR[moment.by]} · `}{new Date(moment.at).toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short" })}</time>
              </li>
            ))}
          </ol>
        </section>

        <div className="space-y-4">
          {forms.map((form) => (
            <section key={form.id} className="panel space-y-3 rounded-xl p-5">
              <h3 className="text-base font-medium">{form.name}</h3>
              <p className="text-sm text-muted">
                {form.bookedFor
                  ? `Llamada reservada para el ${new Date(form.bookedFor).toLocaleString("es-ES", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}.`
                  : form.sentAt
                    ? `Lo terminó el ${day(form.sentAt)}.${form.fits ? " Encaja y no ha reservado llamada." : " No encaja para una llamada."}`
                    : "Lo empezó y no lo ha terminado."}
              </p>
              {form.title && <a className="ui-button w-full" href={form.plan} target="_blank" rel="noreferrer">Ver su plan</a>}
              <dl className="space-y-2 text-sm">
                {form.answers.map((answer) => (
                  <div key={answer.name} className="break-words"><dt className="text-xs text-muted">{answer.name}</dt><dd className="whitespace-pre-wrap">{answer.value}</dd></div>
                ))}
              </dl>
            </section>
          ))}
          <section className="panel space-y-3 rounded-xl p-5">
            <h3 className="text-base font-medium">Cuánto interés tiene</h3>
            <p className="text-sm text-muted">{contact.interest.from === "ai" && "Según la IA: "}{contact.interest.why}</p>
            <div className="grid grid-cols-3 gap-2">
              {LEVELS.map((level) => {
                const chosen = contact.interest.level === level;
                return <button key={level} type="button" aria-pressed={chosen} className={`ui-button px-2 ${chosen ? "ui-button-primary" : ""}`} onClick={() => void save({ interest: level })}>{LEVEL_NAMES[level]}</button>;
              })}
            </div>
            {contact.interest.from === "owner"
              ? <button type="button" className="min-h-11 text-sm font-medium text-accent underline" onClick={() => void save({ interest: null })}>Que se calcule solo</button>
              : <p className="text-xs text-muted">Se calcula solo. Si no estás de acuerdo, ponlo tú.</p>}
          </section>

          <section className="panel rounded-xl p-5">
            <h3 className="mb-3 text-base font-medium">En resumen</h3>
            <dl className="space-y-2 text-sm">
              {([
                ["Ha contactado", contact.times === 1 ? "1 vez" : `${contact.times} veces`],
                ["Primera vez", contact.firstAt && day(contact.firstAt)],
                ["Llegó por", contact.origin],
                ["Última vez", contact.lastAt && day(contact.lastAt)],
                ["Le escribiste tú", contact.handAt && day(contact.handAt)],
              ] as const).map(([name, value]) => value && (
                <div key={name} className="flex justify-between gap-3"><dt className="shrink-0 text-muted">{name}</dt><dd className="min-w-0 break-words text-right">{value}</dd></div>
              ))}
            </dl>
            <p className="mt-3 border-t border-border pt-3 text-xs text-muted">
              {contact.openUntil
                ? `Las respuestas automáticas le pueden llegar hasta el ${new Date(contact.openUntil).toLocaleString("es-ES", { weekday: "long", hour: "2-digit", minute: "2-digit" })}.`
                : "Ya no le llegan respuestas automáticas: Instagram da 24 horas desde su último mensaje. Tú sí le puedes escribir a mano."}
            </p>
          </section>

          <section className="panel space-y-3 rounded-xl p-5">
            <h3 className="text-base font-medium">Etiquetas</h3>
            {contact.tags.length > 0 && (
              <ul className="flex flex-wrap gap-2">
                {contact.tags.map((name) => (
                  <li key={name}>
                    <button type="button" className="min-h-11 rounded-full bg-accent/10 px-4 text-sm font-medium text-accent hover:bg-accent/20" aria-label={`Quitar la etiqueta ${name}`} onClick={() => void save({ tags: contact.tags.filter((other) => other !== name) })}>
                      {name} <span aria-hidden="true">✕</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {others.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {others.slice(0, 8).map((name) => (
                  <button key={name} type="button" className="min-h-11 rounded-full border border-dashed border-[var(--ui-faint)] px-4 text-sm hover:bg-surface-hover" onClick={() => add(name)}>
                    <span aria-hidden="true">+</span> {name}
                  </button>
                ))}
              </div>
            )}
            <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); add(tag); }}>
              <input className="ui-field" aria-label="Etiqueta nueva" placeholder="Otra etiqueta" maxLength={30} value={tag} onChange={(event) => setTag(event.target.value)} />
              <button className="ui-button shrink-0" disabled={!tag.trim()}>Añadir</button>
            </form>
          </section>

          <section className="panel space-y-3 rounded-xl p-5">
            <h3 className="text-base font-medium">Qué ha pedido</h3>
            {contact.resources.length === 0 && <p className="text-sm text-muted">Ningún recurso todavía.</p>}
            <ul className="space-y-2 text-sm">
              {contact.resources.map((resource) => (
                <li key={resource.id} className="flex justify-between gap-3">
                  <span className="min-w-0 break-words">{resource.name}</span>
                  {resource.times > 1 && <span className="ui-tabular shrink-0 text-muted">{resource.times} veces</span>}
                </li>
              ))}
            </ul>
            <p className="ui-tabular border-t border-border pt-3 text-sm text-muted">Enlaces abiertos: {contact.clicks}</p>
          </section>

          {contact.answers.length > 0 && (
            <section className="panel space-y-3 rounded-xl p-5">
              <h3 className="text-base font-medium">Qué te ha contado</h3>
              <dl className="space-y-2 text-sm">
                {contact.answers.map((answer) => (
                  <div key={answer.name} className="break-words"><dt className="text-xs text-muted">{answer.name}</dt><dd>{answer.value}</dd></div>
                ))}
              </dl>
            </section>
          )}

          <section className="panel space-y-3 rounded-xl p-5">
            <label className="flex flex-col gap-3">
              <span className="text-base font-medium">Nota tuya</span>
              <textarea className="ui-field field-sizing-content min-h-24" rows={3} maxLength={2000} placeholder="Solo la ves tú" value={note} onChange={(event) => { setSaved(false); setNote(event.target.value); }} />
            </label>
            <button type="button" className="ui-button w-full" disabled={note.trim() === (contact.note ?? "")} onClick={() => void save({ note })}>Guardar nota</button>
            <p role="status" className="text-sm text-success">{saved && "Guardado"}</p>
          </section>
        </div>
      </div>
    </div>
  );
}
