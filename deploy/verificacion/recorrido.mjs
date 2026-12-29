// Recorrido de extremo a extremo contra una instancia real de OpenReply (web,
// worker, Postgres y Redis) con un Instagram falso delante.
//
//   node recorrido.mjs preparar   con la versión que está en producción
//   node recorrido.mjs verificar  con la versión nueva, tras migrar
//   node recorrido.mjs rollback   otra vez la vieja, ya con el esquema nuevo
//
// `preparar` guarda lo que la versión actual manda a Instagram y `verificar`
// exige que la nueva mande exactamente lo mismo para las mismas campañas.
//
// Base desechable y solo loopback: crea y modifica datos sin preguntar.

import assert from "node:assert/strict";
import { createCipheriv, createHmac, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import pg from "pg";

const BASE = "http://127.0.0.1:3000";
const FALSO = "http://127.0.0.1:4999";
const IG = "17841400000000001";
const ESTADO = process.env.ESTADO_VERIFICACION ?? "/tmp/verificacion-estado.json";
const fase = process.argv[2];

for (const u of [process.env.DATABASE_URL, process.env.REDIS_URL]) {
  if (!["127.0.0.1", "localhost"].includes(new URL(u).hostname)) throw new Error("Solo servicios locales desechables");
}

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const q = async (sql, valores) => (await db.query(sql, valores)).rows;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const falso = async (ruta, dato) =>
  (await fetch(`${FALSO}${ruta}`, dato ? { method: "POST", body: JSON.stringify(dato) } : {})).json();
const enviados = async () => (await falso("/__log")).llamadas;

async function hasta(cond, que, ms = 25_000) {
  const fin = Date.now() + ms;
  while (Date.now() < fin) {
    const v = await cond();
    if (v) return v;
    await espera(250);
  }
  throw new Error(`Tiempo agotado: ${que}. Enviado: ${JSON.stringify(await enviados(), null, 1)}`);
}

let pasos = 0;
const ok = (texto) => console.log(`  ok ${++pasos} ${texto}`);

const api = (ruta, opciones = {}) =>
  fetch(`${BASE}${ruta}`, {
    ...opciones,
    headers: { authorization: `Bearer ${process.env.OPENREPLY_API_TOKEN}`, "content-type": "application/json" },
  });
const cron = async (ruta) => {
  const r = await fetch(`${BASE}/api/cron/${ruta}`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
  return { estado: r.status, ...(await r.json()) };
};
async function webhook(entrada, { firma } = {}) {
  const cuerpo = JSON.stringify({ object: "instagram", entry: [{ id: IG, time: Date.now(), ...entrada }] });
  const buena = "sha256=" + createHmac("sha256", process.env.INSTAGRAM_APP_SECRET).update(cuerpo).digest("hex");
  return fetch(`${BASE}/api/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hub-signature-256": firma ?? buena },
    body: cuerpo,
  });
}
const comentar = (id, media, texto, persona = `persona_${id}`) =>
  webhook({ changes: [{ field: "comments", value: { id, text: texto, from: { id: persona, username: persona }, media: { id: media } } }] });
const pulsar = (persona, payload, mid) =>
  webhook({ messaging: [{ sender: { id: persona }, recipient: { id: IG }, timestamp: Date.now(), postback: { mid, title: "x", payload } }] });
const escribir = (persona, texto, mid, extra) =>
  webhook({ messaging: [{ sender: { id: persona }, recipient: { id: IG }, timestamp: Date.now(), message: { mid, text: texto, ...extra } }] });

function cifrar(texto) {
  const iv = randomBytes(Number(process.env.IV_BYTES ?? 16));
  const c = createCipheriv("aes-256-gcm", Buffer.from(process.env.ENCRYPTION_KEY, "hex"), iv);
  const cifrado = Buffer.concat([c.update(texto, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), cifrado]).toString("base64");
}

const reel = (id, caption, haceMin) => ({
  id, caption, media_type: "VIDEO", media_product_type: "REELS",
  timestamp: new Date(Date.now() - haceMin * 60_000).toISOString(),
  permalink: `https://www.instagram.com/reel/${id}/`,
});

// Fuera lo que cambia en cada envío: id del comentario, de la persona, de la
// campaña y el enlace con seguimiento (slug y testigo por destinatario).
async function normalizar(lista) {
  const enlaces = new Map((await q('select slug, "destinationUrl" d from "TrackedLink"')).map((f) => [f.slug, f.d]));
  return JSON.parse(
    JSON.stringify(lista)
      .replace(/https?:\/\/[^"\s\\]*\/r\/([A-Za-z0-9_-]+)(\?[^"\s\\]*)?/g, (_, slug) => `<seguimiento a ${enlaces.get(slug) ?? "DESCONOCIDO"}>`)
      // La versión nueva marca con ":open" el botón del primer mensaje. Es
      // interno: la persona ve el mismo botón. Que las dos versiones entienden
      // los dos formatos se comprueba al pulsarlos.
      .replace(/(reveal|followcheck):[a-z0-9]+(:open)?/g, "$1:<campaña>")
      .replace(/"comment_id":"[^"]+"/g, '"comment_id":"<comentario>"')
      .replace(/"nodo":"c_[^"]+"/g, '"nodo":"<comentario>"')
      .replace(/persona_[A-Za-z0-9_]+/g, "<persona>")
  );
}

const CAMPANAS = {
  simple: { postUrl: "https://www.instagram.com/reel/m_simple/", keywords: ["GUIA"], dmMessage: "Aquí tienes la guía", links: [{ url: "https://ejemplo.test/guia", label: "Abrir guía" }], linkButtonLabel: "Abrir guía", publicReplyMessages: ["Te lo mando por DM"] },
  botones: { postUrl: "https://www.instagram.com/reel/m_botones/", keywords: ["DUO"], dmMessage: "Tres enlaces", linkButtonLabel: "Uno", links: [{ url: "https://ejemplo.test/1", label: "Uno" }, { url: "https://ejemplo.test/2", label: "Dos" }, { url: "https://ejemplo.test/3", label: "Tres" }] },
  apertura: { postUrl: "https://www.instagram.com/reel/m_apertura/", keywords: ["08", "NOD"], dmMessage: "El recurso", links: [{ url: "https://ejemplo.test/r", label: "Abrir" }], linkButtonLabel: "Abrir", openingDmMessage: "¿Te lo paso?", openingDmButtonLabel: "Sí, pásamelo", followUpMessage: "Gracias por escribir", followUpDelayMinutes: 0, dmTriggerEnabled: true },
};

async function crear(nombre, extra = {}) {
  const r = await api("/api/external/automations", { method: "POST", body: JSON.stringify({ instagramUsername: "cuentaprueba", name: nombre, ...extra }) });
  return { estado: r.status, ...(await r.json()) };
}

// Las tres campañas, disparadas de la misma forma en cada versión.
async function disparar(ids, sufijo, marca = "") {
  const salida = {};
  await falso("/__vaciar");
  await comentar(`c_s_${sufijo}`, "m_simple", "quiero la guía!!");
  salida.simple = await hasta(async () => { const l = await enviados(); return l.length >= 2 && l; }, "DM y respuesta de la campaña simple");

  await falso("/__vaciar");
  await comentar(`c_b_${sufijo}`, "m_botones", "DUO");
  salida.botones = await hasta(async () => { const l = await enviados(); return l.length >= 1 && l; }, "DM con botones");

  await falso("/__vaciar");
  await comentar(`c_a_${sufijo}`, "m_apertura", "O8 porfa");
  salida.apertura = await hasta(async () => { const l = await enviados(); return l.length >= 1 && l; }, "DM de apertura");

  await falso("/__vaciar");
  await pulsar(`persona_c_a_${sufijo}`, `reveal:${ids.apertura}${marca}`, `mid_pulsa_${sufijo}`);
  salida.revelado = await hasta(async () => { const l = await enviados(); return l.length >= 2 && l; }, "recurso y mensaje posterior tras pulsar");

  await falso("/__vaciar");
  await escribir(`persona_dm_${sufijo}`, "nod", `mid_dm_${sufijo}`);
  salida.porDm = await hasta(async () => { const l = await enviados(); return l.length >= 2 && l; }, "respuesta a un DM con la palabra y su mensaje posterior");

  await espera(1500);
  for (const k of Object.keys(salida)) {
    // El orden entre el DM y la respuesta pública no importa; el contenido sí.
    salida[k] = (await normalizar(salida[k])).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  return salida;
}

async function sano() {
  return hasta(async () => {
    const r = await fetch(`${BASE}/api/health`).catch(() => null);
    return r?.status === 200 && r.json();
  }, "salud 200 con el worker latiendo", 60_000);
}

// Conversaciones por pasos: palabra, botones, texto libre, persona al mando y
// bienvenida a quien empieza a seguir.
async function conversaciones(e) {
  const web = (ruta, metodo = "GET", dato) =>
    fetch(`${BASE}/api/flows${ruta}`, {
      method: metodo,
      headers: { cookie: "authjs.session-token=sesion-de-prueba", "content-type": "application/json" },
      body: dato && JSON.stringify(dato),
    });
  const mensajes = async () => (await enviados()).filter((l) => l.borde === "messages").map((l) => l.enviado.message);
  const plantilla = (m) => m?.attachment?.payload;
  const eco = (persona, texto) =>
    webhook({ messaging: [{ sender: { id: IG }, recipient: { id: persona }, message: { mid: `eco_${Math.random()}`, text: texto, is_echo: true } }] });

  assert.equal((await fetch(`${BASE}/api/flows`, { redirect: "manual" })).status, 401);
  assert.equal((await web("", "POST", { instagramAccountId: "a1", name: "x", trigger: "KEYWORD", keywords: [], wholeWordMatch: true, steps: [] })).status, 400);
  const creada = await web("", "POST", {
    instagramAccountId: "a1", name: "Empezar", trigger: "KEYWORD", keywords: ["EMPEZAR", "NOD"], wholeWordMatch: true,
    steps: [
      { id: "q", type: "question", text: "¡Buenas, {username}! ¿Qué buscas?", saveAs: "Qué busca", options: [{ title: "Quiero aprender", next: "m" }, { title: "Es para mi empresa", next: "h" }, { title: "Ver la web", url: "https://ejemplo.test/w", next: null }], next: "h", at: { x: 400, y: 20 } },
      { id: "m", type: "message", text: "Aquí lo tienes", links: [{ title: "Ver mentorías", url: "https://ejemplo.test/m" }], next: null },
      { id: "h", type: "handoff", text: "Te leo y te contesto yo" },
    ],
  });
  assert.equal(creada.status, 201);
  const flujo = await creada.json();
  assert.equal(flujo.data.isActive, false);
  assert.equal(flujo.clashes.length, 1, "avisa de que NOD ya lo usa una campaña");

  await falso("/__vaciar");
  await escribir("persona_f0", "empezar", "f_apagada");
  await espera(2500);
  assert.equal((await mensajes()).length, 0);
  assert.equal((await web(`/${flujo.data.id}`, "PATCH", { isActive: true })).status, 200);
  ok("una conversación nace apagada y no escribe a nadie; avisa si choca con una campaña");

  await Promise.all(Array.from({ length: 3 }, () => escribir("persona_f1", "¡Empezar!", "f_1")));
  const pregunta = plantilla(await hasta(async () => (await mensajes())[0], "pregunta de la conversación"));
  assert.deepEqual(await Promise.all(pregunta.buttons.map(async (b) => [b.type, b.title, await destino(b.url)])), [["postback", "Quiero aprender", undefined], ["postback", "Es para mi empresa", undefined], ["web_url", "Ver la web", "https://ejemplo.test/w"]]);
  assert.match(pregunta.text, /^¡Buenas, cuentaprueba!/);
  await espera(1500);
  assert.equal((await mensajes()).length, 1);
  await falso("/__vaciar");
  await Promise.all([pulsar("persona_f1", pregunta.buttons[0].payload, "f_toque"), pulsar("persona_f1", pregunta.buttons[0].payload, "f_toque2")]);
  const enlace = plantilla(await hasta(async () => (await mensajes())[0], "mensaje con enlace"));
  assert.deepEqual(await Promise.all(enlace.buttons.map(async (b) => [b.type, await destino(b.url)])), [["web_url", "https://ejemplo.test/m"]]);
  await espera(2500);
  assert.equal((await mensajes()).length, 1);
  ok("la palabra abre la conversación y el botón la sigue, una sola vez aunque llegue repetido");

  await falso("/__vaciar");
  await escribir("persona_f2", "empezar", "f_2");
  await hasta(async () => (await mensajes()).length === 1, "pregunta a la segunda persona");
  await escribir("persona_f2", "tengo una tienda online", "f_3");
  const despedida = await hasta(async () => (await mensajes())[1], "paso a persona");
  assert.equal(despedida.text, "Te leo y te contesto yo");
  await hasta(async () => (await q(`select status s from "FlowRun" where "contactId"='persona_f2'`))[0]?.s === "HUMAN", "a la espera de una persona");
  ok("lo que escribe la persona se guarda y pasa a quien contesta a mano");

  await falso("/__vaciar");
  await escribir("persona_f3", "empezar", "f_4");
  await hasta(async () => (await mensajes()).length === 1, "pregunta a la tercera persona");
  // El aviso de un texto que mandó el propio programa no cuenta como persona.
  await eco("persona_f3", "Te leo y te contesto yo");
  const pausa = async () => (await q(`select "pausedUntil" p from "FlowContact" where "contactId"='persona_f3'`))[0]?.p;
  assert.equal(await pausa(), null);
  await eco("persona_f3", "Hola, soy yo en persona");
  await hasta(pausa, "pausa al contestar a mano");
  await escribir("persona_f3", "genial, te cuento", "f_5");
  await espera(2500);
  assert.equal((await mensajes()).length, 1);
  ok("si contesta una persona, la conversación automática se calla");

  // Las campañas por mensaje siguen contestando a su palabra. NOD la usan las
  // dos: gana la conversación. «08» solo la campaña.
  await falso("/__vaciar");
  await escribir("persona_f4", "08", "f_6");
  const campana = await hasta(async () => (await mensajes())[0], "respuesta de la campaña por mensaje");
  assert.match(JSON.stringify(campana), /El recurso/);
  ok("las campañas por mensaje siguen igual");

  await falso("/__config", { sigue: false });
  const seguir = await (await web("", "POST", { instagramAccountId: "a1", name: "Bienvenida", trigger: "FOLLOW", keywords: [], wholeWordMatch: true, steps: [{ id: "b", type: "message", text: "Gracias por seguirme", links: [], next: null }] })).json();
  await web(`/${seguir.data.id}`, "PATCH", { isActive: true });
  await falso("/__vaciar");
  await escribir("persona_f5", "hola", "f_7");
  await hasta(async () => (await q(`select "followCheckAt" c from "FlowContact" where "contactId"='persona_f5'`))[0]?.c, "persona en vigilancia");
  await falso("/__config", { sigue: true });
  await q(`update "FlowContact" set "followCheckAt"=(now() at time zone 'utc') - interval '1 minute' where "contactId"='persona_f5'`);
  const hola = await hasta(async () => (await mensajes())[0], "bienvenida al empezar a seguir", 40_000);
  assert.equal(hola.text, "Gracias por seguirme");
  await espera(7000);
  assert.equal((await mensajes()).length, 1);
  ok("quien ya había escrito y empieza a seguir recibe la bienvenida una sola vez");

  for (const p of ["/flows", "/flows/new", `/flows/${flujo.data.id}`]) {
    const r = await fetch(`${BASE}${p}`, { headers: { cookie: "authjs.session-token=sesion-de-prueba" }, redirect: "manual" });
    assert.equal(r.status, 200, p);
  }
  const ficha = await (await web(`/${flujo.data.id}`)).json();
  assert.ok(ficha.data.runs.some((r) => r.answers[0]?.value === "tengo una tienda online"));
  ok("las pantallas de conversaciones cargan con lo que ha contestado la gente");
  writeFileSync(ESTADO, JSON.stringify({ ...e, ids: { ...e.ids, conversacion: flujo.data.id } }));
}

// La caja de la IA, con un Claude falso, y la lista de contactos.
async function inteligencia(e) {
  const web = async (ruta, metodo = "GET", dato) => {
    const r = await fetch(`${BASE}${ruta}`, {
      method: metodo,
      headers: { cookie: "authjs.session-token=sesion-de-prueba", "content-type": "application/json" },
      body: dato && JSON.stringify(dato),
    });
    return { estado: r.status, ...(await r.json()) };
  };
  const textos = async () => (await enviados()).filter((l) => l.borde === "messages").map((l) => l.enviado.message.text ?? l.enviado.message.attachment?.payload?.text);
  for (const ruta of ["/api/ai/settings", "/api/ai/turns", "/api/contacts", "/api/contacts/a1/x"])
    assert.equal((await fetch(`${BASE}${ruta}`, { redirect: "manual" })).status, 401, ruta);

  const pasosIa = [
    { id: "ia", type: "ai", text: "Averigua si quiere aprender o si tiene una empresa", options: [{ title: "Quiere aprender por su cuenta", next: "curso" }, { title: "Tiene una empresa y quiere ayuda", next: "yo" }], maxMessages: 4, ask: ["A qué se dedica", "Qué ha probado"], nudge: { after: 180, text: "Sigues por ahi, {username}?" }, next: "yo" },
    { id: "curso", type: "message", text: "Aquí tienes las mentorías", links: [{ title: "Ver", url: "https://ejemplo.test/mentorias" }], next: null, tag: "Quiere aprender" },
    { id: "yo", type: "handoff", text: "En un rato te contestamos" },
  ];
  const flujo = (await web("/api/flows", "POST", { instagramAccountId: "a1", name: "Con IA", trigger: "KEYWORD", keywords: ["HABLAMOS"], wholeWordMatch: true, steps: pasosIa })).data;
  const sinClave = await web(`/api/flows/${flujo.id}`, "PATCH", { isActive: true });
  assert.equal(sinClave.estado, 409);
  assert.match(sinClave.error, /conectar la IA con Claude/);

  const { settings, identity } = (await web("/api/ai/settings")).data[0];
  assert.deepEqual(identity, { issuer: "http://localhost:3000", subject: "openreply:a1", audience: "https://api.anthropic.com" });
  const publica = await (await fetch(`${BASE}/.well-known/jwks.json`)).json();
  assert.equal(publica.keys.length, 1);
  assert.equal(publica.keys[0].d, undefined, "la clave privada no se publica");
  const codigos = "Rule fdrl_prueba\nOrganization 11111111-2222-4333-8444-555555555555";
  const incompleta = await web("/api/ai/settings", "PUT", { account: "a1", connect: "fdrl_prueba" });
  assert.equal(incompleta.estado, 400);
  assert.match(incompleta.error, /falta algo/);
  const mala = await web("/api/ai/settings", "PUT", { account: "a1", connect: codigos.replace("fdrl_prueba", "fdrl_otra") });
  assert.equal(mala.estado, 400);
  assert.match(mala.error, /todavía no deja entrar/);
  const puesta = await web("/api/ai/settings", "PUT", { account: "a1", connect: codigos, settings: { ...settings, about: "Enseñamos a usar la IA. Las mentorías son los domingos.", faq: "¿Hace falta programar? No.", voice: "De tú y con frases cortas." } });
  assert.equal(puesta.estado, 200, JSON.stringify(puesta));
  assert.equal(puesta.data.missing, null);
  assert.equal(puesta.data.connected, true);
  assert.ok(!(await q(`select "privateKey" k from "AiIdentity"`))[0].k.includes("PRIVATE"), "se guarda cifrada");
  assert.equal((await web(`/api/flows/${flujo.id}`, "PATCH", { isActive: true })).estado, 200);
  ok("la IA no se puede activar sin conectar ni sin datos; se conecta sin clave, con la firma de OpenReply comprobada por Claude");

  const prueba = await web("/api/ai/try", "POST", { account: "a1", step: pasosIa[0], lines: [{ from: "person", text: "tengo una empresa" }], first: true });
  assert.equal(prueba.data.exit, 1);
  assert.match(prueba.data.message, /asistente con IA/);
  ok("la prueba del editor usa la IA y no envía nada");

  // Primero propone: nada sale hasta que alguien lo aprueba.
  await q(`update "AiSettings" set "minDelaySeconds"=3,"maxDelaySeconds"=4`);
  await falso("/__vaciar");
  await escribir("persona_ia1", "hablamos", "ia_1");
  await espera(1500);
  assert.equal((await textos()).length, 0, "no contesta al instante");
  const propuesta = await hasta(async () => (await web("/api/ai/turns")).data[0], "respuesta por aprobar", 30_000);
  assert.match(propuesta.reply, /montar\?$/);
  assert.equal((await textos()).length, 0);
  assert.equal((await web(`/api/ai/turns/${propuesta.id}`, "PATCH", { do: "send", reply: "Hola, ¿qué quieres montar?" })).estado, 200);
  assert.equal((await web(`/api/ai/turns/${propuesta.id}`, "PATCH", { do: "send", reply: "otra vez" })).estado, 409);
  await hasta(async () => (await textos()).length === 1, "respuesta aprobada");
  assert.deepEqual(await textos(), ["Hola, ¿qué quieres montar?"]);
  ok("tarda en contestar, propone, y solo sale lo aprobado, una vez");

  // Después, sola.
  await q(`update "AiSettings" set "autoSend"=true`);
  await falso("/__vaciar");
  await escribir("persona_ia1", "pues mira", "ia_2");
  await espera(800);
  await escribir("persona_ia1", "tengo una empresa", "ia_3");
  await hasta(async () => (await textos()).length === 2, "salida hacia la persona", 60_000);
  assert.match((await textos())[0], /Genial, te leemos/);
  assert.equal((await textos())[1], "En un rato te contestamos");
  await hasta(async () => (await q(`select status s from "FlowRun" where "contactId"='persona_ia1'`))[0]?.s === "HUMAN", "la IA pasa la conversación");
  ok("junta los mensajes seguidos, elige la salida y me lo pasa");

  await falso("/__vaciar");
  await escribir("persona_ia2", "hablamos", "ia_4");
  await hasta(async () => (await textos()).length === 1, "primer mensaje de la IA", 30_000);
  assert.match((await textos())[0], /^Soy el asistente con IA de @cuentaprueba\./);
  await escribir("persona_ia2", "qué precio tiene", "ia_5");
  const rara = await hasta(async () => (await web("/api/ai/turns")).data[0], "un precio inventado se retiene", 60_000);
  assert.match(rara.warning, /99/);
  await escribir("persona_ia2", "vale, quiero aprender", "ia_6");
  await hasta(async () => (await textos()).length === 3, "enlace tras elegir aprender", 60_000);
  assert.equal((await textos())[2], "Aquí tienes las mentorías");
  const ofrecido = (await enviados()).filter((l) => l.borde === "messages").at(-1).enviado.message.attachment.payload.buttons[0].url;
  const abiertos = async () => (await web("/api/contacts/a1/persona_ia2")).data.contact.clicks;
  assert.equal(await destino(ofrecido), "https://ejemplo.test/mentorias");
  assert.equal(await abiertos(), 0, "un robot no cuenta");
  assert.equal(await destino(ofrecido, "Mozilla/5.0 (iPhone) Instagram 400"), "https://ejemplo.test/mentorias");
  assert.equal(await abiertos(), 1);
  assert.equal((await web("/api/ai/turns")).data.length, 0);
  ok("avisa de que es una IA, retiene un precio inventado y acaba mandando el enlace fijo");

  // «Comenté y no me llega nada»: apagado no hace nada; encendido, lo reenvía.
  await falso("/__vaciar");
  await escribir("persona_re1", "comenté DUO y no me llega nada", "re_0");
  await espera(6000);
  assert.equal((await textos()).length, 0, "apagado de serie");
  const { settings: antes } = (await web("/api/ai/settings")).data[0];
  assert.equal(antes.resend, false);
  assert.equal((await web("/api/ai/settings", "PUT", { account: "a1", settings: { ...antes, intro: "Soy el asistente con IA de @cuentaprueba.", minDelaySeconds: 20, maxDelaySeconds: 20, resend: true } })).estado, 200);
  await q(`update "AiSettings" set "minDelaySeconds"=3,"maxDelaySeconds"=4`);
  const ensayo = await web("/api/ai/resend", "POST", { account: "a1", text: "comenté DUO y no me llega nada" });
  assert.equal(ensayo.data.kind, "send");
  assert.equal((await textos()).length, 0, "el ensayo no manda nada");
  assert.equal((await fetch(`${BASE}/api/ai/resend`, { method: "POST", redirect: "manual" })).status, 401);
  await Promise.all([1, 2, 3].map(() => escribir("persona_re1", "comenté DUO y no me llega nada", "re_1")));
  await hasta(async () => (await textos()).length === 1, "recurso reenviado", 30_000);
  await espera(4000);
  const [reenvio, ...sobra] = (await enviados()).filter((l) => l.borde === "messages");
  assert.equal(sobra.length, 0, "una sola vez");
  assert.equal(reenvio.enviado.recipient.id, "persona_re1");
  assert.deepEqual(reenvio.enviado.message.attachment.payload.buttons.map((b) => b.title), ["Uno", "Dos", "Tres"]);
  await falso("/__vaciar");
  await escribir("persona_re2", "comenté en tu vídeo y nada", "re_2");
  await hasta(async () => (await textos()).length === 1, "pregunta por la palabra", 30_000);
  assert.match((await textos())[0], /palabra pusiste/);
  await escribir("persona_re2", "duo", "re_3");
  await hasta(async () => (await textos()).length === 2, "recurso tras preguntar", 60_000);
  assert.equal((await textos())[1], "Tres enlaces");
  await falso("/__vaciar");
  await escribir("persona_re1", "lo de DUO sigue sin llegar", "re_4");
  await hasta(async () => (await q(`select status s from "Resend" where "contactId"='persona_re1' order by "createdAt" desc limit 1`))[0].s === "PERSON", "pasa a una persona", 30_000);
  await escribir("persona_re3", "qué tal, te veo mañana", "re_5");
  await espera(4000);
  assert.equal((await textos()).length, 0);
  ok("reenvía el recurso a quien dice que no le llega: una vez, preguntando si hace falta, y a la segunda avisa");
  await q(`update "AiSettings" set resend=false`);

  await falso("/__vaciar");
  await escribir("persona_ia3", "hablamos", "ia_7");
  await hasta(async () => (await textos()).length === 1, "mensaje a la tercera", 30_000);
  await escribir("persona_ia3", "spam spam", "ia_8");
  await hasta(async () => (await q(`select count(*)::int n from "AiTurn" where "contactId"='persona_ia3' and status='SILENT'`))[0].n === 1, "silencio", 60_000);
  assert.equal((await textos()).length, 1);
  await q(`update "AiSettings" set "dailyBudgetCents"=0`);
  await escribir("persona_ia3", "hola de nuevo", "ia_9");
  await hasta(async () => (await textos()).length === 2, "sin saldo, a una persona", 60_000);
  assert.equal((await textos())[1], "En un rato te contestamos");
  await q(`update "AiSettings" set "dailyBudgetCents"=100,"minDelaySeconds"=45,"maxDelaySeconds"=150,"autoSend"=false`);
  ok("no contesta al spam y, al llegar al gasto máximo, pasa a la persona");

  // Contactos: también quien pidió recursos antes de esta versión.
  const todos = (await web("/api/contacts")).data;
  assert.ok(todos.total > 5);
  const antigua = (await web("/api/contacts?q=persona_c_b_v1")).data;
  assert.equal(antigua.found, 1);
  assert.equal(antigua.contacts[0].resources[0].name, "botones");
  const empresas = (await web(`/api/contacts?tag=${encodeURIComponent("Tiene empresa")}`)).data;
  assert.deepEqual(empresas.contacts.map((c) => c.id), ["persona_ia1"]);
  assert.deepEqual(empresas.contacts[0].answers.at(-1), { name: "A qué se dedica", value: "clínica dental" });
  assert.deepEqual(empresas.contacts[0].interest, { level: "HIGH", why: "Tiene un problema concreto en su empresa", from: "ai" });
  assert.equal((await web("/api/contacts", "POST", { filters: { campaign: e.ids.botones }, tag: "Claude", on: true })).estado, 200);
  const etiquetadas = (await web("/api/contacts?tag=Claude")).data;
  assert.ok(etiquetadas.found > 0 && etiquetadas.contacts.every((c) => c.resources.some((r) => r.id === e.ids.botones)));
  assert.equal((await web("/api/contacts/a1/persona_ia1", "PATCH", { note: "Llamar el lunes" })).estado, 200);
  const ficha = (await web("/api/contacts/a1/persona_ia1")).data;
  assert.equal(ficha.contact.note, "Llamar el lunes");
  assert.ok(ficha.history.some((m) => m.kind === "said" && m.text === "tengo una empresa"));
  assert.equal((await web("/api/contacts/otra/persona_ia1")).estado, 404);
  assert.equal((await web("/api/contacts/a1/persona_ia1", "PATCH", { interest: "LOW" })).data.contact.interest.from, "owner");
  assert.equal((await web("/api/contacts/a1/persona_ia1", "PATCH", { interest: null })).data.contact.interest.level, "HIGH");
  assert.equal((await web("/api/contacts/a1/persona_ia1", "PATCH", { interest: "RARO" })).estado, 400);
  assert.deepEqual((await web("/api/contacts?interest=HIGH&q=clinica")).data.contacts.map((c) => c.id), ["persona_ia1"]);
  assert.equal((await web("/api/contacts?days=-7")).data.found, 0);
  assert.equal((await fetch(`${BASE}/api/contacts/export`, { redirect: "manual" })).status, 401);
  const hoja = await fetch(`${BASE}/api/contacts/export?interest=HIGH&q=clinica`, { headers: { cookie: "authjs.session-token=sesion-de-prueba" } });
  assert.match(hoja.headers.get("content-type"), /text\/csv/);
  const filas = (await hoja.text()).trim().split("\r\n");
  assert.equal(filas.length, 2);
  assert.match(filas[1], /"Alto";"Tiene un problema concreto en su empresa"/);
  ok("cada persona tiene su nivel de interés, se puede cambiar a mano, filtrar por él y descargar la lista");

  // Un clic de esa persona, con el enlace que recibió de verdad.
  await falso("/__vaciar");
  await comentar("c_clic", "m_botones", "duo", "persona_clic");
  const boton = await hasta(async () => (await enviados())[0]?.enviado?.message?.attachment?.payload?.buttons?.[0], "botón con enlace");
  assert.ok([302, 303, 307, 308].includes((await fetch(boton.url.replace("localhost", "127.0.0.1"), { redirect: "manual", headers: { "user-agent": "Mozilla/5.0 (iPhone)" } })).status));
  await hasta(async () => (await web("/api/contacts?q=persona_clic")).data.contacts[0]?.clicks === 1, "clic apuntado a su persona");
  ok("contactos: historial anterior, etiquetas, filtros, notas y clics de cada persona");

  // Lo que no sabe contestar se guarda, y con la respuesta pasa a saberlo.
  assert.equal((await fetch(`${BASE}/api/ai/questions`, { redirect: "manual" })).status, 401);
  await q(`update "AiSettings" set "autoSend"=true,"minDelaySeconds"=1,"maxDelaySeconds"=1`);
  for (const [n, persona] of ["persona_ia5", "persona_ia6"].entries()) {
    await escribir(persona, "hablamos", `ia_p${n}`);
    await hasta(async () => (await q(`select count(*)::int n from "AiTurn" where "contactId"=$1 and status='SENT'`, [persona]))[0].n === 1, "saludo");
    await escribir(persona, "se puede pagar a plazos?", `ia_q${n}`);
  }
  const dudas = await hasta(async () => { const l = (await web("/api/ai/questions")).data; return l[0]?.people.length === 2 && l; }, "dos personas con la misma duda", 30_000);
  assert.equal(dudas.length, 1);
  assert.equal(dudas[0].text, "¿Se puede pagar a plazos?");
  const contestar = { do: "answer", ids: dudas[0].ids, question: dudas[0].text, answer: "Sí, en dos veces." };
  assert.equal((await web("/api/ai/questions", "POST", contestar)).estado, 200);
  assert.equal((await web("/api/ai/questions", "POST", contestar)).estado, 409);
  assert.match((await web("/api/ai/settings")).data[0].settings.faq, /¿Hace falta programar\? No\.\n¿Se puede pagar a plazos\? Sí, en dos veces\.$/);
  assert.deepEqual((await web("/api/ai/questions")).data, []);
  await escribir("persona_ia6", "y hay parking?", "ia_q9");
  await hasta(async () => (await web("/api/ai/questions")).data.length === 1, "otra duda para la captura", 30_000);
  const { results } = (await web(`/api/flows/${flujo.id}`)).data;
  assert.ok(results.started >= 5 && results.answered >= 4 && results.opened === 1 && results.handedOver >= 2, JSON.stringify(results));
  assert.deepEqual(results.choices[0].options.map((o) => o.count), [1, 1]);
  // Una foto suelta llega a la IA como lo que es, y no a las campañas.
  await escribir("persona_ia6", undefined, "ia_foto", { attachments: [{ type: "image", payload: { url: "https://ejemplo.test/foto" } }] });
  await hasta(async () => (await textos()).at(-1) === "La foto no la puedo abrir, me lo cuentas?", "respuesta a la foto", 30_000);
  // Guardar un ajuste no toca lo demás, y una caja de antes se abre igual en el editor.
  // Los tiempos de prueba están por debajo del mínimo de la página: se ponen los de verdad antes de guardar.
  await q(`update "AiSettings" set "minDelaySeconds"=45,"maxDelaySeconds"=150`);
  assert.equal((await web("/api/ai/settings", "PUT", { account: "a1", settings: { maxPerPersonDay: 11 } })).estado, 200);
  const { settings: guardados } = (await web("/api/ai/settings")).data[0];
  assert.ok(guardados.maxPerPersonDay === 11 && /en dos veces\.$/.test(guardados.faq));
  assert.equal((await web("/api/ai/settings", "PUT", { account: "a1", settings: { intro: "Hola" } })).estado, 400);
  const { steps: deAhora } = (await web(`/api/flows/${flujo.id}`)).data;
  await q(`update "Flow" set steps=$1::jsonb where id=$2`, [JSON.stringify(deAhora.map((caja) => ({ ...caja, ask: undefined }))), flujo.id]);
  assert.deepEqual((await web(`/api/flows/${flujo.id}`)).data.steps.find((caja) => caja.type === "ai").ask, []);
  await q(`update "Flow" set steps=$1::jsonb where id=$2`, [JSON.stringify(deAhora), flujo.id]);
  await q(`update "AiSettings" set "autoSend"=false`);
  ok("guarda lo que no sabe contestar, lo aprende con la respuesta y cuenta los resultados de la conversación");

  // Algo que ver en las capturas: una respuesta pendiente de aprobar.
  await q(`update "AiSettings" set "minDelaySeconds"=1,"maxDelaySeconds"=1`);
  await escribir("persona_ia4", "hablamos", "ia_10");
  await hasta(async () => (await web("/api/ai/turns")).data[0], "propuesta para la captura", 30_000);
  await q(`update "AiSettings" set "minDelaySeconds"=45,"maxDelaySeconds"=150`);
  for (const p of ["/ai", "/contacts", "/contacts/a1/persona_ia1", `/flows/${flujo.id}`]) {
    const r = await fetch(`${BASE}${p}`, { headers: { cookie: "authjs.session-token=sesion-de-prueba" }, redirect: "manual" });
    assert.equal(r.status, 200, p);
  }
  // Nombres inventados, para que las capturas se entiendan.
  await q(`update "FlowRun" set "contactName"=case "contactId" when 'persona_ia1' then 'laura.gestoria' when 'persona_ia4' then 'marcos.reformas' when 'persona_ia6' then 'nuria.fisio' else 'persona.' || right("contactId",2) end`);
  const estado = JSON.parse(readFileSync(ESTADO, "utf8"));
  writeFileSync(ESTADO, JSON.stringify({ ...estado, ids: { ...estado.ids, conIa: flujo.id } }));
}

// Adónde lleva el enlace propio de un botón, mirado como un robot: no cuenta.
async function destino(url, agente = "curl") {
  if (!url) return url;
  assert.match(url, /\/c\/[\w-]{12}$/);
  const r = await fetch(url.replace("localhost", "127.0.0.1"), { redirect: "manual", headers: { "user-agent": agente } });
  assert.equal(r.status, 302);
  return r.headers.get("location");
}

// Un audio de dos segundos, como el que sale del editor.
function wav(segundos = 2) {
  const datos = Buffer.alloc(24_000 * 2 * segundos);
  for (let i = 0; i < datos.length / 2; i += 1) datos.writeInt16LE(Math.round(9000 * Math.sin(i / 9)), i * 2);
  const cabecera = Buffer.alloc(44);
  cabecera.write("RIFF", 0); cabecera.writeUInt32LE(36 + datos.length, 4); cabecera.write("WAVEfmt ", 8);
  cabecera.writeUInt32LE(16, 16); cabecera.writeUInt16LE(1, 20); cabecera.writeUInt16LE(1, 22);
  cabecera.writeUInt32LE(24_000, 24); cabecera.writeUInt32LE(48_000, 28); cabecera.writeUInt16LE(2, 32); cabecera.writeUInt16LE(16, 34);
  cabecera.write("data", 36); cabecera.writeUInt32LE(datos.length, 40);
  return Buffer.concat([cabecera, datos]);
}

// Audios grabados, y conversaciones que empiezan tras el recurso de una
// campaña o al contestar a una historia.
async function audiosYArranques(e) {
  const cookie = "authjs.session-token=sesion-de-prueba";
  const web = async (ruta, metodo = "GET", dato) => {
    const r = await fetch(`${BASE}/api/flows${ruta}`, { method: metodo, headers: { cookie, "content-type": "application/json" }, body: dato && JSON.stringify(dato) });
    return { estado: r.status, ...(await r.json()) };
  };
  const mensajes = async () => (await enviados()).filter((l) => l.borde === "messages").map((l) => l.enviado.message);
  const subir = (cuerpo, cabeceras = { cookie }) => fetch(`${BASE}/api/audios`, { method: "POST", headers: cabeceras, body: cuerpo, redirect: "manual" });

  const sonido = wav();
  assert.equal((await subir(sonido, {})).status, 401);
  assert.equal((await subir(Buffer.from("<script>".repeat(40)))).status, 400);
  assert.equal((await subir(Buffer.alloc(7_000_000))).status, 413);
  const subido = await subir(sonido);
  assert.equal(subido.status, 201);
  const audio = (await subido.json()).data;
  assert.equal(audio.seconds, 2);
  const publico = `${BASE}/api/audios/${audio.id}.wav`;
  const entero = await fetch(publico);
  assert.equal(entero.headers.get("content-type"), "audio/wav");
  assert.ok(Buffer.from(await entero.arrayBuffer()).equals(sonido));
  const trozo = await fetch(publico, { headers: { range: "bytes=0-1" } });
  assert.deepEqual([trozo.status, trozo.headers.get("content-range"), (await trozo.arrayBuffer()).byteLength], [206, `bytes 0-1/${sonido.length}`, 2]);
  assert.equal((await fetch(`${BASE}/api/audios/${"x".repeat(32)}.wav`)).status, 404);
  ok("los audios se guardan con sesión, se escuchan por su dirección secreta y nada que no sea un audio entra");

  const campanas = (await web("/campaigns?account=a1")).data;
  assert.equal(campanas.find((c) => c.id === e.ids.apertura).canTalk, true);
  assert.equal(campanas.find((c) => c.id === e.ids.botones).canTalk, false);
  assert.deepEqual((await web("/campaigns?account=otra")).data, []);
  const pasosAudio = (id) => [
    { id: "v", type: "question", text: "Qué te trae por aquí", audio: { id, seconds: 2 }, saveAs: "Qué busca", options: [], next: "g" },
    { id: "g", type: "message", text: "Gracias, te leo", links: [], next: null },
  ];
  const base = { instagramAccountId: "a1", keywords: [], wholeWordMatch: true };
  assert.equal((await web("", "POST", { ...base, name: "x", trigger: "RESOURCE", steps: pasosAudio("x".repeat(32)) , matchAll: true })).estado, 409);
  assert.equal((await web("", "POST", { ...base, name: "x", trigger: "RESOURCE", steps: pasosAudio(audio.id) })).estado, 400);
  const tras = await web("", "POST", { ...base, name: "Después del recurso", trigger: "RESOURCE", campaignIds: [e.ids.apertura], startDelayMinutes: 0, steps: pasosAudio(audio.id) });
  assert.equal(tras.estado, 201, JSON.stringify(tras));

  // Apagada, la campaña hace lo de siempre: recurso y mensaje de después.
  const pedir = async (n) => {
    await falso("/__vaciar");
    await comentar(`c_t${n}`, "m_apertura", "nod", `persona_t${n}`);
    await hasta(async () => (await mensajes()).length === 1, "apertura");
    await falso("/__vaciar");
    await pulsar(`persona_t${n}`, `reveal:${e.ids.apertura}:open`, `t_toque${n}`);
    await hasta(async () => (await mensajes()).length >= 2, "recurso y lo que va detrás");
    await espera(2500);
    return mensajes();
  };
  const apagada = await pedir(1);
  assert.equal(apagada.length, 2);
  assert.equal(apagada[1].text, "Gracias por escribir");
  assert.equal((await web(`/${tras.data.id}`, "PATCH", { isActive: true })).estado, 200);
  const encendida = await pedir(2);
  assert.equal(encendida.length, 2, "el audio va en lugar del mensaje de después");
  assert.match(JSON.stringify(encendida[0]), /El recurso/);
  assert.equal(encendida[1].attachment.type, "audio");
  assert.deepEqual(Object.keys(encendida[1]), ["attachment"]);
  const bajado = await fetch(encendida[1].attachment.payload.url.replace("localhost", "127.0.0.1"));
  assert.ok(Buffer.from(await bajado.arrayBuffer()).equals(sonido), "Instagram se baja el mismo audio");
  ok("tras el recurso de la campaña elegida empieza la conversación con el audio, en vez del mensaje de después");

  const pausa = async () => (await q(`select "pausedUntil" p from "FlowContact" where "contactId"='persona_t2'`))[0]?.p ?? null;
  const ecoAudio = (mid) => webhook({ messaging: [{ sender: { id: IG }, recipient: { id: "persona_t2" }, message: { mid, is_echo: true, attachments: [{ type: "audio", payload: { url: "https://ejemplo.test/a" } }] } }] });
  const { m: suyo } = (await q(`select s."messageId" m from "FlowSend" s join "FlowRun" r on r.id=s."runId" where r."contactId"='persona_t2'`))[0];
  await ecoAudio(suyo);
  await espera(1500);
  assert.equal(await pausa(), null, "su propio audio no cuenta como una persona");
  await falso("/__vaciar");
  await escribir("persona_t2", "quiero montar una web", "t_respuesta");
  await hasta(async () => (await mensajes())[0]?.text === "Gracias, te leo", "sigue tras contestar al audio");
  // Pasados los dos minutos del aviso, otro audio lo ha grabado alguien.
  await espera(1000);
  await q(`update "FlowRun" set status='DONE' where "contactId"='persona_t2'`);
  await falso("/__vaciar");
  await escribir("persona_t2", "08", "t_otra_vez");
  await hasta(async () => /El recurso/.test(JSON.stringify(await mensajes())), "el recurso otra vez");
  await espera(4000);
  assert.ok(!(await mensajes()).some((m) => m.attachment?.type === "audio"), "una vez cada 30 días");
  ok("contestar al audio sigue la conversación, su propio aviso no la pausa y no se repite");

  const historia = await web("", "POST", { ...base, name: "Contestan a una historia", trigger: "STORY", matchAll: true, steps: [{ id: "h", type: "message", text: "Me alegro de que te guste", links: [], next: null }] });
  assert.equal(historia.estado, 201, JSON.stringify(historia));
  const deHistoria = { reply_to: { story: { id: "h1", url: "https://ejemplo.test/h" } } };
  await falso("/__vaciar");
  await escribir("persona_h1", "qué chulo", "h_0", deHistoria);
  await espera(2500);
  assert.equal((await mensajes()).length, 0, "apagada no contesta");
  await web(`/${historia.data.id}`, "PATCH", { isActive: true });
  await escribir("persona_h1", "😍😍", "h_1", deHistoria);
  await escribir("persona_h1", "qué chulo", "h_2");
  await espera(2500);
  assert.equal((await mensajes()).length, 0, "ni a emojis ni a mensajes normales");
  await Promise.all([1, 2].map(() => escribir("persona_h1", "qué chulo", "h_3", deHistoria)));
  await hasta(async () => (await mensajes()).length === 1, "respuesta a la historia");
  await escribir("persona_h1", "y esta también", "h_4", deHistoria);
  await espera(2500);
  assert.deepEqual((await mensajes()).map((m) => m.text), ["Me alegro de que te guste"]);
  await falso("/__vaciar");
  await escribir("persona_h2", "08", "h_5", deHistoria);
  assert.match(JSON.stringify(await hasta(async () => (await mensajes())[0], "la campaña manda")), /El recurso/);
  ok("contestar a una historia empieza su conversación una vez, sin pisar a las campañas");

  for (const id of [tras.data.id, historia.data.id]) {
    await web(`/${id}`, "PATCH", { isActive: false });
    assert.equal((await fetch(`${BASE}/flows/${id}`, { headers: { cookie }, redirect: "manual" })).status, 200);
  }
  const estado = JSON.parse(readFileSync(ESTADO, "utf8"));
  writeFileSync(ESTADO, JSON.stringify({ ...estado, ids: { ...estado.ids, conAudio: tras.data.id, deHistoria: historia.data.id } }));
}

// Audios que manda la gente: se escuchan en el servidor y siguen como un texto.
async function audiosRecibidos() {
  const mensajes = async () => (await enviados()).filter((l) => l.borde === "messages").map((l) => l.enviado.message);
  const hablar = (persona, dice, mid, host = "lookaside.fbsbx.com") =>
    webhook({ messaging: [{ sender: { id: persona }, recipient: { id: IG }, timestamp: Date.now(), message: { mid, attachments: [{ type: "audio", payload: { url: `https://${host}/ig_messaging_cdn/?dice=${encodeURIComponent(dice)}` } }] } }] });
  const run = async (persona) => (await q(`select status s, answers a from "FlowRun" where "contactId"=$1 order by "createdAt" desc`, [persona]))[0];

  await falso("/__vaciar");
  await Promise.all([1, 2, 3].map(() => hablar("persona_o1", "Empezar.", "o_1")));
  await hasta(async () => (await run("persona_o1"))?.s === "WAITING", "la palabra dicha en un audio empieza la conversación");
  await espera(2000);
  assert.equal((await mensajes()).length, 1, "el mismo audio repetido, una sola vez");
  assert.match((await falso("/__log")).pistas.at(-1), /EMPEZAR/, "se escucha sabiendo las palabras de las campañas");
  await falso("/__vaciar");
  await hablar("persona_o1", "ruido", "o_2");
  await hasta(async () => (await run("persona_o1"))?.s === "HUMAN", "lo que no se entiende pasa a una persona");
  await espera(1500);
  assert.equal((await mensajes()).length, 0, "y no se inventa nada");
  await hablar("persona_o1", "hola, sigo aquí", "o_3");
  await falso("/__vaciar");
  await hablar("persona_o2", "08", "o_4");
  assert.match(JSON.stringify(await hasta(async () => (await mensajes())[0], "la campaña contesta a un audio")), /El recurso/);
  await hablar("persona_o3", "empezar", "o_5", "ejemplo.test");
  await espera(2500);
  assert.equal(await run("persona_o3"), undefined, "nada que no esté en Instagram se descarga");
  assert.equal((await q(`select count(*)::int n from "VoiceNote" where "contactId"='persona_o1'`))[0].n, 2, "con una persona contestando no se escucha");
  const ficha = await (await fetch(`${BASE}/api/contacts/a1/persona_o1`, { headers: { cookie: "authjs.session-token=sesion-de-prueba" } })).json();
  const historia = JSON.stringify(ficha);
  assert.match(historia, /🎤 Audio: Empezar"/);
  assert.match(historia, /🎤 Audio que no se ha podido pasar a texto/);
  await q(`update "FlowRun" set "contactName"='carla.estudio' where "contactId"='persona_o1'`);
  const estado = JSON.parse(readFileSync(ESTADO, "utf8"));
  writeFileSync(ESTADO, JSON.stringify({ ...estado, ids: { ...estado.ids, habla: "persona_o1" } }));
  ok("los audios que manda la gente se escuchan, siguen como un texto y salen en su ficha; los que no se entienden pasan a una persona");
}

// Un formulario de principio a fin: botón, respuestas, plan escrito por Claude y llamada.
async function formularios() {
  const cookie = "authjs.session-token=sesion-de-prueba";
  const web = async (ruta, metodo = "GET", dato, cabeceras = { cookie }) => {
    const r = await fetch(`${BASE}${ruta}`, { method: metodo, headers: { ...cabeceras, "content-type": "application/json" }, body: dato && (typeof dato === "string" ? dato : JSON.stringify(dato)) });
    return { estado: r.status, ...(await r.json()) };
  };
  const mensajes = async () => (await enviados()).filter((l) => l.borde === "messages").map((l) => l.enviado.message);
  const id = "formdeprueba";
  const pregunta = (id, type, title, name, resto = {}) => ({ id, type, title, name, ...resto });
  const contenido = {
    title: "Tu plan para meter la IA en tu negocio", intro: "Cuéntame cómo trabajas y te digo por dónde empezar.",
    questions: [
      pregunta("negocio", "text", "¿A qué se dedica tu negocio?", "A qué se dedica"),
      pregunta("horas", "one", "¿Cuántas horas a la semana se te van?", "Horas a la semana", { options: [{ label: "De 5 a 10", hours: [5, 10] }, { label: "Más de 20", hours: [20, null] }] }),
      pregunta("herramientas", "many", "¿Con qué trabajas cada día?", "Con qué trabaja", { options: [{ label: "WhatsApp" }, { label: "Excel" }], other: true }),
      pregunta("cuando", "one", "¿Para cuándo lo quieres?", "Para cuándo", { options: [{ label: "Cuanto antes" }, { label: "Solo estoy mirando" }] }),
      pregunta("nombre", "name", "Tu nombre", "Nombre"),
      pregunta("correo", "email", "Tu correo", "Correo"),
    ],
    fit: [{ question: "cuando", answers: ["Cuanto antes"] }],
    accept: { text: "Acepto que guardes estas respuestas.", url: "https://ejemplo.test/privacidad" },
    calendar: { title: "¿Lo vemos con tu caso delante?", text: "Elige un hueco.", url: "" },
    otherwise: { title: "¿Quieres hacerlo tú?", text: "Lo vemos en directo.", button: "Ver las mentorías", url: "https://ejemplo.test/mentorias" },
  };
  await q(`insert into "LeadForm"(id,"instagramAccountId",name,content,playbook,"updatedAt") values($1,'a1','Tu plan',$2,'Primero lo que más se repite',now())`, [id, JSON.stringify(contenido)]);
  const sinSesion = await fetch(`${BASE}/api/forms`, { redirect: "manual" });
  assert.ok(sinSesion.status >= 300 && sinSesion.status < 500, `formularios sin sesión: ${sinSesion.status}`);
  assert.equal((await web(`/api/forms/${id}`, "PATCH", { isActive: true, calendarUrl: "https://cal.com/prueba/llamada" })).estado, 200);
  const { secret } = (await web(`/api/forms/${id}`, "PATCH", { newCalendarSecret: true })).data;
  const flujo = await web("/api/flows", "POST", {
    instagramAccountId: "a1", name: "Con formulario", trigger: "KEYWORD", keywords: ["MIPLAN"], wholeWordMatch: true,
    steps: [{ id: "p", type: "question", text: "Te preparo un plan?", saveAs: "Plan", options: [{ title: "Hacer mi plan", url: `http://localhost:3000/f/${id}`, next: null }], next: null }],
  });
  assert.equal(flujo.estado, 201, JSON.stringify(flujo));
  await web(`/api/flows/${flujo.data.id}`, "PATCH", { isActive: true });

  const abrir = async (persona) => {
    await falso("/__vaciar");
    await escribir(persona, "miplan", `${persona}_1`);
    const boton = JSON.stringify(await hasta(async () => (await mensajes())[0], "el botón del formulario")).match(/http[^"\\]*\/c\/[^"\\]+/)[0];
    const [una, otra] = await Promise.all([1, 2].map(async () => destino(boton, "Mozilla/5.0 (iPhone) Instagram")));
    assert.equal(una, otra, "abrirlo dos veces a la vez da el mismo");
    assert.match(una, /\/plan\/[\w-]{32}$/);
    return una.split("/").at(-1);
  };
  const respuestas = { negocio: "Una clínica dental", horas: "De 5 a 10", herramientas: ["WhatsApp", "Dentalink"], cuando: "Cuanto antes", nombre: "Laura Gil", correo: "laura@ejemplo.test" };
  const token = await abrir("persona_p1");
  const suyo = `/api/plan/${token}`;
  assert.equal((await fetch(`${BASE}/plan/${token}`)).status, 200);
  assert.equal((await web(suyo, "PUT", { answers: { negocio: "Una clínica dental" } })).estado, 200);
  assert.equal((await web(suyo)).data.answers.negocio, "Una clínica dental", "se guarda a medias");
  assert.equal((await web(suyo, "POST", { answers: respuestas, accepted: false, marketing: false })).estado, 400, "sin aceptar no se guarda");
  const envios = await Promise.all([1, 2, 3].map(() => web(suyo, "POST", { answers: respuestas, accepted: true, marketing: false })));
  assert.ok(envios.some((r) => r.estado === 200), JSON.stringify(envios));
  const listo = await hasta(async () => { const { data } = await web(suyo); return data.status === "READY" && data; }, "el plan");
  assert.deepEqual([listo.plan.steps.length, listo.hours, listo.name, listo.next.kind], [3, [20, 40], "Laura", "calendar"]);
  assert.match(listo.next.url, /^https:\/\/cal\.com\/prueba\/llamada\?/);
  assert.deepEqual(listo.answers, {}, "sus datos no vuelven a salir");
  const { planes } = await falso("/__log");
  assert.equal(planes.length, 1, "tres envíos a la vez, un plan");
  assert.match(planes[0], /Una clínica dental/);
  assert.doesNotMatch(planes[0], /Laura|laura@/, "a Claude no le llega quién es");
  ok("un botón abre a cada persona su formulario, y al enviarlo Claude le escribe un plan y le sale el calendario");

  const { r: ref } = (await q(`select id r from "LeadResponse" where token=$1`, [token]))[0];
  const aviso = JSON.stringify({ triggerEvent: "BOOKING_CREATED", createdAt: new Date().toISOString(), payload: { uid: "cal_1", startTime: new Date(Date.now() + 3 * 86_400_000).toISOString(), metadata: { ref } } });
  const firma = createHmac("sha256", secret).update(aviso).digest("hex");
  assert.equal((await web(`/api/forms/${id}/calendar`, "POST", aviso, { "x-cal-signature-256": "0".repeat(64) })).estado, 401);
  assert.equal((await web(`/api/forms/${id}/calendar`, "POST", aviso, { "x-cal-signature-256": firma })).estado, 200);
  assert.ok((await web(suyo)).data.next.bookedFor);
  const mira = await abrir("persona_p2");
  assert.equal((await web(`/api/plan/${mira}`, "POST", { answers: { ...respuestas, nombre: "Andrés", cuando: "Solo estoy mirando" }, accepted: true, marketing: false })).estado, 200);
  assert.equal((await hasta(async () => { const { data } = await web(`/api/plan/${mira}`); return data.status === "READY" && data; }, "el segundo plan")).next.kind, "link");
  const nuevo = await abrir("persona_p3");
  await q(`update "FlowRun" set "contactName"=case "contactId" when 'persona_p1' then 'laura.dental' when 'persona_p2' then 'andres.reformas' else 'nuria.fisio' end where "contactId" like 'persona_p_'`);
  await q(`update "LeadResponse" set "contactName"=case "contactId" when 'persona_p1' then 'laura.dental' when 'persona_p2' then 'andres.reformas' else 'nuria.fisio' end`);
  const { data: panel } = await web("/api/forms");
  assert.deepEqual(panel[0].counts, { opened: 3, finished: 2, fit: 1, booked: 1 });
  assert.match(JSON.stringify((await web("/api/contacts/a1/persona_p1")).data), /Que ninguna cita/);
  await web(`/api/flows/${flujo.data.id}`, "PATCH", { isActive: false });
  await web(`/api/forms/${id}`, "PATCH", { isActive: false });
  assert.equal((await web(`/api/plan/${nuevo}`)).data.status, "CLOSED", "apagado no se puede empezar");
  assert.equal((await web(suyo)).data.status, "READY", "y los planes hechos se siguen viendo");
  await web(`/api/forms/${id}`, "PATCH", { isActive: true });
  const estado = JSON.parse(readFileSync(ESTADO, "utf8"));
  writeFileSync(ESTADO, JSON.stringify({ ...estado, ids: { ...estado.ids, plan: token, planOtro: mira, planNuevo: nuevo } }));
  ok("la llamada reservada llega firmada, quien solo mira no ve el calendario y todo sale en su ficha");
}

if (fase === "preparar") {
  await q(`insert into "User"(id,email,"updatedAt") values('u1','prueba@ejemplo.test',now())`);
  await q(`insert into "Workspace"(id,name,"ownerId","updatedAt") values('w1','Espacio de prueba','u1',now())`);
  await q(`insert into "WorkspaceMember"(id,"workspaceId","userId",role,"updatedAt") values('wm1','w1','u1','OWNER',now())`).catch(() =>
    q(`insert into "WorkspaceMember"(id,"workspaceId","userId",role) values('wm1','w1','u1','OWNER')`));
  await q(`insert into "Session"(id,"sessionToken","userId",expires) values('s1','sesion-de-prueba','u1',now()+interval '30 days')`);
  await q(`insert into "InstagramAccount"(id,"workspaceId","instagramId",username,"accessToken","tokenExpiresAt","webhookSubscribed","updatedAt") values('a1','w1',$1,'cuentaprueba',$2,now()+interval '50 days',true,now())`, [IG, cifrar("token-de-prueba")]);
  await sano();
  const viejos = [reel("m_simple", "Comenta GUIA", 500), reel("m_botones", "Comenta DUO", 400), reel("m_apertura", "Comenta NOD", 300)];
  await falso("/__config", { reeles: viejos });

  const ids = {};
  for (const [k, c] of Object.entries(CAMPANAS)) {
    const r = await crear(k, c);
    assert.equal(r.estado, 201, JSON.stringify(r));
    ids[k] = r.data.id;
  }
  const pendiente = await crear("espera", { keywords: ["ESPERA"], dmMessage: "Llegó", links: [{ url: "https://ejemplo.test/e", label: "Ver" }] });
  assert.equal(pendiente.estado, 201);
  ids.espera = pendiente.data.id;
  const referencia = await disparar(ids, "v1");
  const formaApi = await (await api("/api/external/automations?days=90")).json();
  const diagnostico = await (await api("/api/external/automations?diagnostico=1")).json();
  writeFileSync(ESTADO, JSON.stringify({ ids, referencia, viejos, formaApi, diagnostico }));
  console.log(JSON.stringify(referencia, null, 1));
  ok("versión actual: referencia guardada");
}

if (fase === "verificar") {
  const e = JSON.parse(readFileSync(ESTADO, "utf8"));
  const salud = await sano();
  ok(`salud correcta tras migrar: ${JSON.stringify(salud.checks.queue)}`);

  assert.deepEqual(await disparar(e.ids, "v2"), e.referencia);
  ok("las campañas creadas por la versión anterior mandan exactamente lo mismo");

  const posiciones = await q(`select l.position, l."destinationUrl" d from "TrackedLink" l where "automationId"=$1 order by 1`, [e.ids.botones]);
  assert.deepEqual(posiciones.map((p) => [p.position, p.d]), [1, 2, 3].map((n) => [n - 1, `https://ejemplo.test/${n}`]));
  ok("la migración numera los botones en su orden");

  // Una campaña con tres botones creada ya por la API nueva, sobre otro post.
  await falso("/__config", { reeles: [...e.viejos, reel("m_nueva", "Comenta TRIO", 5)] });
  const nueva = await crear("nueva", { ...CAMPANAS.botones, keywords: ["TRIO"], postUrl: "https://www.instagram.com/p/m_nueva/?x=1" });
  assert.equal(nueva.estado, 201, JSON.stringify(nueva));
  assert.deepEqual(nueva.data.trackedUrls.map((t) => t.label), ["Uno", "Dos", "Tres"]);
  await falso("/__vaciar");
  await comentar("c_n_1", "m_nueva", "trio");
  const dmNueva = await normalizar(await hasta(async () => { const l = await enviados(); return l.length && l; }, "DM de la campaña nueva"));
  assert.deepEqual(dmNueva, e.referencia.botones);
  ok("una campaña creada por la API nueva manda los botones igual que antes");

  // Forma de la API que consumen los scripts y Jarvis.
  const forma = await (await api("/api/external/automations?days=90")).json();
  assert.deepEqual(Object.keys(forma.data.campanas[0]).sort(), Object.keys(e.formaApi.data.campanas[0]).sort());
  const diag = await (await api("/api/external/automations?diagnostico=1")).json();
  assert.deepEqual(Object.keys(diag.data).sort(), Object.keys(e.diagnostico.data).sort());
  assert.equal((await fetch(`${BASE}/api/external/automations`)).status, 401);
  ok("la API externa conserva su forma y exige el token");

  const segunda = await crear("otra-espera", { keywords: ["OTRA"], dmMessage: "x" });
  assert.equal(segunda.estado, 409);
  const forzada = await crear("otra-espera", { keywords: ["OTRA"], dmMessage: "Otra", permitirVariasPendientes: true });
  assert.equal(forzada.estado, 201);
  ok("dos campañas esperando reel: 409, salvo permiso expreso");

  // Reel de valor sin palabra clave en medio: no debe robar la campaña.
  await espera(1200);
  const ahora = (id, cap) => ({ ...reel(id, cap, 0), timestamp: new Date().toISOString() });
  await falso("/__config", { reeles: [...e.viejos, ahora("m_valor", "Un consejo sin llamada"), ahora("m_otra", "Comenta OTRA"), ahora("m_espera", "Comenta ESPERA")] });
  const [uno, dos] = await Promise.all([cron("attach-next-reel"), cron("attach-next-reel")]);
  assert.equal(uno.estado, 200); assert.equal(dos.estado, 200);
  const enganches = await q(`select name,"postId","pendingNextReel" p from "Automation" where id = any($1) order by name`, [[e.ids.espera, forzada.data.id]]);
  assert.deepEqual(enganches, [{ name: "espera", postId: "m_espera", p: false }, { name: "otra-espera", postId: "m_otra", p: false }]);
  ok("cada campaña pendiente se engancha a su reel, con dos pasadas a la vez");
  await falso("/__vaciar");
  await comentar("c_e_1", "m_espera", "espera");
  await hasta(async () => (await enviados()).length >= 1, "DM de la campaña recién enganchada");
  ok("la campaña enganchada responde");

  // Repetidos: el mismo comentario entregado cinco veces a la vez es un DM.
  await falso("/__vaciar");
  await Promise.all(Array.from({ length: 5 }, () => comentar("c_rep", "m_botones", "duo")));
  await espera(4000);
  assert.equal((await enviados()).filter((l) => l.borde === "messages").length, 1);
  await falso("/__vaciar");
  await comentar("c_a_dup", "m_apertura", "nod");
  await hasta(async () => (await enviados()).length >= 1, "apertura");
  await falso("/__vaciar");
  await Promise.all(Array.from({ length: 4 }, () => pulsar("persona_c_a_dup", `reveal:${e.ids.apertura}:open`, "mid_mismo_toque")));
  await espera(4000);
  assert.equal((await enviados()).filter((l) => l.borde === "messages").length, 2, "recurso y mensaje posterior, una vez cada uno");
  ok("comentario y pulsación repetidos: un solo envío");

  await falso("/__vaciar");
  await comentar("c_no", "m_botones", "qué chulo");
  await comentar("c_no2", "m_ajeno", "duo");
  assert.equal((await comentar("c_firma", "m_botones", "duo", "x")).status, 200);
  assert.equal((await webhook({ changes: [] }, { firma: "sha256=00" })).status, 401);
  await espera(3000);
  assert.equal((await enviados()).filter((l) => l.borde === "messages").length, 1);
  ok("sin palabra clave o en otro post no envía; firma falsa, 401");

  // Un rechazo confirmado de Meta queda como FAILED y no se pierde en silencio.
  await falso("/__config", { fallar: { codigo: 100, veces: 50 } });
  await comentar("c_falla", "m_botones", "duo");
  await hasta(async () => (await q(`select status from "DmLog" where "commentId"='c_falla'`))[0]?.status === "FAILED", "registro FAILED");
  await falso("/__config", { fallar: null });
  const vig = await cron("vigilancia-dm");
  assert.equal(vig.estado, 200); assert.equal(vig.fallos, 1);
  ok("un fallo de Meta se registra y la vigilancia lo ve");
  await q(`update "DmLog" set status='PENDING',"createdAt"=now()-interval '2 hours' where "commentId"='c_falla'`);
  assert.equal((await cron("vigilancia-dm")).retenidos, 1);
  await q(`update "DmLog" set status='FAILED',attempts=3 where "commentId"='c_falla'`);
  ok("la vigilancia ve los DMs que se quedan sin salir");

  // Comentario que el webhook perdió: lo rescata el barrido del worker.
  await falso("/__vaciar");
  await falso("/__config", { comentarios: { m_botones: [{ id: "c_perdido", text: "duo", from: { id: "persona_perdida", username: "persona_perdida" }, timestamp: new Date().toISOString() }] } });
  await hasta(async () => (await enviados()).some((l) => l.enviado?.recipient?.comment_id === "c_perdido"), "rescate por barrido", 60_000);
  ok("el barrido del worker rescata un comentario perdido");

  // Caducidad: la apaga el cron (web), nunca el worker.
  const vieja = await crear("vieja", { keywords: ["VIEJA"], dmMessage: "x" });
  await q(`update "Automation" set "createdAt"=now()-interval '60 hours' where id=$1`, [vieja.data.id]);
  await espera(12_000);
  const estadoVieja = async () => (await q(`select "isActive" a,"pendingNextReel" p from "Automation" where id=$1`, [vieja.data.id]))[0];
  assert.deepEqual(await estadoVieja(), { a: true, p: true });
  await q(`update "Automation" set "createdAt"=now()-interval '200 hours' where id=$1`, [vieja.data.id]);
  const cad = await cron("attach-next-reel");
  assert.equal(cad.data.expired, 1);
  assert.deepEqual(await estadoVieja(), { a: false, p: false });
  ok("la caducidad respeta el plazo de web y la aplica solo el cron");

  for (const ruta of ["refresh-tokens", "snapshot-followers", "vigilancia-dm?diario=1"]) assert.equal((await cron(ruta)).estado, 200, ruta);
  assert.equal((await fetch(`${BASE}/api/cron/attach-next-reel`)).status, 401);
  ok("tareas diarias correctas y protegidas");

  const enlace = (await q(`select slug from "TrackedLink" where "destinationUrl"='https://ejemplo.test/1' limit 1`))[0].slug;
  const salto = await fetch(`${BASE}/r/${enlace}`, { redirect: "manual" });
  assert.ok([302, 303, 307, 308].includes(salto.status)); assert.equal(salto.headers.get("location"), "https://ejemplo.test/1");
  ok("los enlaces con seguimiento redirigen");

  for (const cookie of ["authjs.session-token=sesion-de-prueba"]) {
    for (const p of ["/dashboard", "/overview", "/inbox", "/campaigns", "/campaigns/new", "/campaigns/import", `/campaigns/${e.ids.botones}`, `/campaigns/${e.ids.botones}/edit`, "/logs", "/settings", "/integrations", "/diagnostics"]) {
      const r = await fetch(`${BASE}${p}`, { headers: { cookie }, redirect: "manual" });
      assert.equal(r.status, 200, `${p} ${r.status} ${r.headers.get("location")}`);
      assert.match(await r.text(), /lang="es"/);
    }
  }
  for (const p of ["/api/zernio/settings", "/api/integrations/keys", "/api/mcp", "/api/v1/campaigns", "/api/automations"]) {
    const r = await fetch(`${BASE}${p}`, { redirect: "manual" });
    assert.ok(r.status >= 300 && r.status < 500, `${p} sin sesión: ${r.status}`);
  }
  ok("todas las pantallas cargan en español y las APIs piden sesión");

  await conversaciones(e);
  await inteligencia(e);
  await audiosYArranques(e);
  await audiosRecibidos();
  await formularios();

  const { salidas } = await falso("/__log");
  console.log("  intentos de salida fuera de Instagram:", JSON.stringify([...new Set(salidas.map((s) => s.host))]));
  assert.deepEqual(salidas.filter((s) => /zernio/.test(s.host)), []);
  ok("nada sale hacia Zernio sin haberlo configurado");
}

if (fase === "rollback") {
  const e = JSON.parse(readFileSync(ESTADO, "utf8"));
  await falso("/__config", { reeles: e.viejos, comentarios: {}, fallar: null });
  await sano();
  // NOD la contesta la conversación mientras esté encendida: aquí se miran solo
  // las campañas, y después las conversaciones.
  await q(`update "Flow" set "isActive"=false`);
  assert.deepEqual(await disparar(e.ids, "v3", ":open"), e.referencia);
  await q(`update "Flow" set "isActive"=true where id=any($1)`, [[e.ids.conversacion, e.ids.conIa]]);
  const mensajes = async () => (await enviados()).filter((l) => l.borde === "messages");
  await falso("/__vaciar");
  await escribir("persona_v1", "empezar", "v_1");
  await hasta(async () => (await mensajes()).length === 1, "conversación sin IA tras volver");
  // La versión de antes no conoce la caja de la IA: calla y no estorba.
  await falso("/__vaciar");
  await escribir("persona_v2", "hablamos", "v_2");
  await espera(3000);
  assert.equal((await mensajes()).length, 0);
  const r = await crear("tras-volver", { ...CAMPANAS.simple, keywords: ["VUELTA"] });
  assert.equal(r.estado, 201);
  // Las que empiezan por un recurso o una historia no las entiende: apagadas no
  // estorban, y con el SQL del README dejan de romper su lista.
  await q(`update "Flow" set trigger='KEYWORD', keywords='{}' where trigger in ('RESOURCE','STORY')`);
  const lista = await fetch(`${BASE}/api/flows`, { headers: { cookie: "authjs.session-token=sesion-de-prueba" } });
  assert.equal(lista.status, 200);
  ok("la versión de vuelta atrás funciona con la base migrada y con los botones de la nueva");
}

await db.end();
console.log(`${fase}: ${pasos} comprobaciones superadas`);
