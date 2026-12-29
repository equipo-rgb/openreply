"use client";

/** Everyone who has asked for something or talked to the account. */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import InterestBadge from "@/components/interest-badge";
import type { Contact, ContactFilters } from "@/lib/contacts/filter";

interface Option {
  id: string;
  name: string;
}
interface Results {
  contacts: Contact[];
  found: number;
  total: number;
  pages: number;
  tags: string[];
  campaigns: Option[];
  accounts: Option[];
}

const EVERYONE: ContactFilters = {
  q: "", account: "", tag: "", campaign: "", min: 0, interest: "", times: 0, days: 0, opened: "", waiting: "", sort: "recent",
};
const asQuery = (filters: ContactFilters) => Object.fromEntries(Object.entries(filters).map(([name, value]) => [name, String(value)]));
const day = (iso: string) => new Date(iso).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" });
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export default function ContactsPage() {
  const [filters, setFilters] = useState(EVERYONE);
  const [page, setPage] = useState(1);
  const [results, setResults] = useState<Results | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tag, setTag] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const query = new URLSearchParams({ ...asQuery(filters), page: String(page) });
      const response = await fetch(`/api/contacts?${query}`, { cache: "no-store", signal });
      const payload = await response.json();
      if (!payload.success) throw new Error(payload.error);
      setResults(payload.data);
      setError(null);
    } catch {
      if (!signal?.aborted) setError("No se han podido cargar los contactos.");
    }
  }, [filters, page]);

  useEffect(() => {
    const cancel = new AbortController();
    const timer = window.setTimeout(() => void load(cancel.signal), 250);
    return () => {
      window.clearTimeout(timer);
      cancel.abort();
    };
  }, [load]);

  function filter(part: Partial<ContactFilters>) {
    setNotice(null);
    setPage(1);
    setFilters((current) => ({ ...current, ...part }));
  }

  async function tagAll(on: boolean) {
    if (!results || !tag.trim()) return;
    const who = count(results.found, "persona", "personas");
    if (!confirm(on ? `¿Poner la etiqueta «${tag.trim()}» a ${who}?` : `¿Quitar la etiqueta «${tag.trim()}» a ${who}?`)) return;
    setBusy(true);
    try {
      const response = await fetch("/api/contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filters, tag, on }),
      });
      const payload = await response.json();
      if (!payload.success) throw new Error(payload.error);
      setNotice(`Hecho: ${who}.`);
      setTag("");
      await load();
    } catch {
      setError("No se han podido cambiar las etiquetas.");
    } finally {
      setBusy(false);
    }
  }

  const filtering = JSON.stringify({ ...filters, sort: "recent" }) !== JSON.stringify(EVERYONE);
  const select = (label: string, value: string, options: Array<[string, string]>, onChange: (value: string) => void) => (
    <label className="flex min-w-0 flex-col gap-2">
      <span className="ui-label">{label}</span>
      <select className="ui-field min-w-0" value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
    </label>
  );

  return (
    <div className="space-y-6">
      <p className="max-w-2xl text-sm text-muted">
        Todas las personas que te han pedido algo o han hablado contigo: cuántas veces, qué te han contado y cuánto interés tienen. Se quedan aquí, no pasan a ningún otro sitio.
      </p>

      <section aria-label="Buscar" className="panel space-y-4 rounded-xl p-5">
        <label className="flex flex-col gap-2">
          <span className="ui-label">Buscar por usuario, nota o respuesta</span>
          <input className="ui-field" type="search" placeholder="@usuario" value={filters.q} onChange={(event) => filter({ q: event.target.value })} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={`ui-button ${filters.interest === "HIGH" ? "ui-button-primary" : ""}`} aria-pressed={filters.interest === "HIGH"} onClick={() => filter({ interest: filters.interest === "HIGH" ? "" : "HIGH" })}>Interés alto</button>
          <button type="button" className={`ui-button ${filters.waiting ? "ui-button-primary" : ""}`} aria-pressed={filters.waiting === "yes"} onClick={() => filter({ waiting: filters.waiting ? "" : "yes" })}>Te toca contestar</button>
          <button type="button" className={`ui-button ${filters.times >= 2 ? "ui-button-primary" : ""}`} aria-pressed={filters.times >= 2} onClick={() => filter({ times: filters.times >= 2 ? 0 : 2 })}>Han contactado 2 o más veces</button>
        </div>
        <details>
        <summary className="min-h-11 cursor-pointer content-center text-sm font-medium">Más filtros</summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {select("Interés", filters.interest, [["", "Cualquiera"], ["HIGH", "Alto"], ["MEDIUM", "Medio"], ["LOW", "Bajo"]], (value) => filter({ interest: value as ContactFilters["interest"] }))}
          {select("Cuántas veces ha contactado", String(filters.times), [["0", "Da igual"], ["2", "2 o más"], ["3", "3 o más"], ["5", "5 o más"], ["10", "10 o más"]], (value) => filter({ times: Number(value) }))}
          {select("Cuándo supiste de ella por última vez", String(filters.days), [["0", "Da igual"], ["7", "En los últimos 7 días"], ["30", "En los últimos 30 días"], ["-30", "Hace más de 30 días"], ["-90", "Hace más de 90 días"]], (value) => filter({ days: Number(value) }))}
          {select("Etiqueta", filters.tag, [["", "Cualquiera"], ...(results?.tags ?? []).map((name): [string, string] => [name, name])], (value) => filter({ tag: value }))}
          {select("Ha pedido", filters.campaign, [["", "Cualquier recurso"], ...(results?.campaigns ?? []).map(({ id, name }): [string, string] => [id, name])], (value) => filter({ campaign: value }))}
          {select("Cuántos recursos distintos", String(filters.min), [["0", "Da igual"], ["2", "2 o más"], ["3", "3 o más"], ["5", "5 o más"], ["10", "10 o más"]], (value) => filter({ min: Number(value) }))}
          {select("Ha abierto algún enlace", filters.opened, [["", "Da igual"], ["yes", "Sí"], ["no", "No, que se sepa"]], (value) => filter({ opened: value as ContactFilters["opened"] }))}
          {select("Primero", filters.sort, [["recent", "Los más recientes"], ["interest", "Los que más interés tienen"], ["most", "Los que más contactan"]], (value) => filter({ sort: value as ContactFilters["sort"] }))}
          {(results?.accounts.length ?? 0) > 1 &&
            select("Cuenta", filters.account, [["", "Todas"], ...results!.accounts.map(({ id, name }): [string, string] => [id, `@${name}`])], (value) => filter({ account: value }))}
        </div>
        </details>
      </section>

      {error && (
        <div role="alert" className="rounded-xl border border-error/30 bg-error/10 p-4 text-sm">
          <p>{error}</p>
          <button type="button" className="ui-button mt-3" onClick={() => void load()}>Volver a cargar</button>
        </div>
      )}
      {!results && !error && <div className="panel h-64 rounded-xl" aria-label="Cargando" />}

      {results && (
        <>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <p className="py-3 text-sm" role="status">
              <strong className="ui-tabular font-semibold">{count(results.found, "persona", "personas")}</strong>
              {filtering && <span className="text-muted"> de {results.total}</span>}
              {filtering && <button type="button" className="ml-3 font-medium text-accent underline" onClick={() => { setPage(1); setFilters(EVERYONE); }}>Ver todas</button>}
              {notice && <span className="ml-3 text-success">{notice}</span>}
              {results.found > 0 && <a className="ml-3 font-medium text-accent underline" href={`/api/contacts/export?${new URLSearchParams(asQuery(filters))}`} download>Descargar en Excel</a>}
            </p>
            {filtering && results.found > 0 && (
              <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void tagAll(true); }}>
                <label className="flex flex-col gap-2">
                  <span className="ui-label">Etiquetar a todas estas</span>
                  <input className="ui-field sm:w-52" list="etiquetas" maxLength={30} placeholder="Etiqueta" value={tag} onChange={(event) => setTag(event.target.value)} />
                </label>
                <datalist id="etiquetas">{results.tags.map((name) => <option key={name} value={name} />)}</datalist>
                <button className="ui-button" disabled={busy || !tag.trim()}>Poner</button>
                <button type="button" className="ui-button" disabled={busy || !tag.trim()} onClick={() => void tagAll(false)}>Quitar</button>
              </form>
            )}
          </div>

          {results.found === 0 && (
            <div className="panel rounded-xl p-8 text-center">
              <h2 className="mb-2 text-lg font-semibold">{filtering ? "Nadie cumple todo eso" : "Aún no hay nadie"}</h2>
              <p className="text-sm text-muted">{filtering ? "Quita algún filtro y mira otra vez." : "Aparecerán aquí en cuanto alguien te pida un recurso."}</p>
            </div>
          )}

          <ul className="space-y-2">
            {results.contacts.map((contact) => (
              <li key={`${contact.accountId}:${contact.id}`}>
                <Link href={`/contacts/${contact.accountId}/${contact.id}`} className="panel block space-y-2 rounded-xl p-4 hover:border-border-hover sm:px-5">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 break-all text-base font-medium">{contact.name ? `@${contact.name}` : "Sin nombre visible"}</span>
                    <InterestBadge level={contact.interest.level} />
                    {contact.waiting && <span className="rounded-full bg-warning/10 px-2.5 py-1 text-xs font-medium text-warning">Te toca contestar</span>}
                    {contact.tags.map((name) => <span key={name} className="rounded-full bg-accent/10 px-2.5 py-1 text-xs font-medium text-accent">{name}</span>)}
                    <span className="text-xs text-muted sm:ml-auto">{contact.lastAt && day(contact.lastAt)}{results.accounts.length > 1 && ` · @${contact.accountName}`}</span>
                  </span>
                  <span className="ui-tabular block text-sm">
                    {[
                      contact.times > 0 && `Ha contactado ${count(contact.times, "vez", "veces")}`,
                      contact.interest.why,
                    ].filter(Boolean).join(" · ")}
                  </span>
                  {contact.resources.length > 0 && (
                    <span className="line-clamp-2 block text-xs text-muted">Pidió: {contact.resources.map((resource) => resource.name).join(", ")}</span>
                  )}
                </Link>
              </li>
            ))}
          </ul>

          {results.pages > 1 && (
            <nav aria-label="Páginas" className="flex items-center justify-center gap-4 text-sm">
              <button type="button" className="ui-button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</button>
              <span className="ui-tabular">{page} de {results.pages}</span>
              <button type="button" className="ui-button" disabled={page >= results.pages} onClick={() => setPage(page + 1)}>Siguiente</button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}
