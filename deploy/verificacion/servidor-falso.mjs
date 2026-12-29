// Instagram falso: responde lo mínimo que la app necesita de la Graph API y
// apunta todo lo que se envía. Solo para la verificación, solo en loopback.

import { createPublicKey, verify } from "node:crypto";
import { createServer } from "node:http";

let llamadas = [];
let salidas = [];
let reeles = [];
let comentarios = {};
let fallar = null; // { codigo, veces }
let sigue = true;
let n = 0;

const leer = (req) =>
  new Promise((ok) => {
    let cuerpo = "";
    req.on("data", (c) => (cuerpo += c));
    req.on("end", () => ok(cuerpo));
  });

// El permiso que daría el dueño en la consola de Claude.
const PERMISO = {
  regla: "fdrl_prueba", organizacion: "11111111-2222-4333-8444-555555555555",
  iss: "http://localhost:3000", sub: "openreply:a1", aud: "https://api.anthropic.com",
};
const usados = new Set();
let pases = 0;
let pistas = [];
// Lo que se le ha pedido a Claude para escribir cada plan.
const planes = [];

// Cambia la nota firmada por OpenReply por un pase, comprobándola como lo hace
// Claude: con la clave pública que sirve la propia web.
async function entrar(cuerpo) {
  const p = JSON.parse(cuerpo);
  const no = [401, { type: "error", error: { type: "authentication_error", message: "Authentication failed" } }];
  const [cabecera, datos, firma] = p.assertion.split(".");
  const leido = (parte) => JSON.parse(Buffer.from(parte, "base64url"));
  const { alg, kid } = leido(cabecera);
  const nota = leido(datos);
  const ahora = Date.now() / 1000;
  if (p.grant_type !== "urn:ietf:params:oauth:grant-type:jwt-bearer" || p.federation_rule_id !== PERMISO.regla || p.organization_id !== PERMISO.organizacion) return no;
  if (nota.iss !== PERMISO.iss || nota.sub !== PERMISO.sub || nota.aud !== PERMISO.aud) return no;
  if (nota.iat > ahora + 5 || nota.exp < ahora || nota.exp - nota.iat > 3600 || usados.has(nota.jti)) return no;
  const { jwks_uri } = await (await fetch(`${PERMISO.iss}/.well-known/openid-configuration`)).json();
  const clave = (await (await fetch(jwks_uri)).json()).keys.find((k) => k.kid === kid);
  if (alg !== "ES256" || !clave || clave.d) return no;
  const buena = verify("sha256", Buffer.from(`${cabecera}.${datos}`), { key: createPublicKey({ key: clave, format: "jwk" }), dsaEncoding: "ieee-p1363" }, Buffer.from(firma, "base64url"));
  if (!buena) return no;
  usados.add(nota.jti);
  pases += 1;
  return [200, { access_token: "sk-ant-oat01-prueba", token_type: "Bearer", expires_in: 600 }];
}

// El plan que devuelve el Claude falso, siempre el mismo.
const PLAN = {
  title: "Que ninguna cita se quede sin contestar",
  summary: "En tu clínica las citas se contestan a mano por WhatsApp y algunas quedan para el día siguiente.",
  first: { task: "Contestar a quien pide cita", why: "Es lo que más se repite y lo que menos te necesita.", now: "Se contesta uno a uno entre pacientes.", then: "La IA prepara la respuesta y una persona la aprueba." },
  steps: ["Esta semana", "Este mes", "En tres meses"].map((when) => ({ when, title: "Dejar escritas las respuestas", what: "Mira los últimos veinte mensajes y apunta qué se contesta en cada caso.", done: "Hay una hoja con los casos de siempre." })),
  today: { title: "Escribe tus cinco respuestas", how: "Pega el texto en ChatGPT o Claude y rellena los corchetes.", prompt: "Ayúdame a contestar los WhatsApp de mi clínica dental. ".repeat(10) + "Mensajes: [pega aquí]" },
  avoid: [{ mistake: "Pegar datos de pacientes en una IA gratuita.", instead: "Bórralos antes." }, { mistake: "Dejar que conteste sola el primer día.", instead: "Que alguien lo revise." }],
  decide: ["¿Quién aprueba las respuestas?", "¿Dónde está la agenda buena?"],
};

// Claude falso: decide por lo último que ha escrito la persona.
async function claude(req, url, cuerpo) {
  if (url.pathname === "/claude/v1/oauth/token") return entrar(cuerpo);
  if (req.headers.authorization !== "Bearer sk-ant-oat01-prueba" || req.headers["x-api-key"])
    return [401, { type: "error", error: { type: "authentication_error", message: "invalid token" } }];
  if (url.pathname === "/claude/v1/messages/count_tokens") return [200, { input_tokens: 8 }];
  const { model, messages } = JSON.parse(cuerpo);
  if (messages[0].content.startsWith("<respuestas>")) {
    planes.push(messages[0].content);
    return [200, {
      id: "msg_falso", type: "message", role: "assistant", model, stop_reason: "end_turn", stop_sequence: null,
      content: [{ type: "text", text: JSON.stringify(PLAN) }], usage: { input_tokens: 1800, output_tokens: 2500 },
    }];
  }
  const ultimo = messages[0].content.match(/<persona>[^<]*/g)?.at(-1) ?? "";
  const respuesta = { action: "reply", exit: 0, message: "¿Qué te gustaría montar?", learned: [], tags: [], reason: "Falta saber qué busca", interest: { level: "no se sabe", why: "" }, unknown: "" };
  // «No me llega»: elige el recurso cuya palabra ha escrito, o pregunta.
  const recursos = messages[0].content.match(/^\d+\. .*$/gm);
  if (messages[0].content.startsWith("Recursos:")) {
    const elegido = recursos.findIndex((linea) => /Palabras: duo/.test(linea));
    const dato = /duo/i.test(ultimo) ? { action: "send", resource: elegido + 1 } : { action: "ask", resource: 0 };
    return [200, {
      id: "msg_falso", type: "message", role: "assistant", model, stop_reason: "end_turn", stop_sequence: null,
      content: [{ type: "text", text: JSON.stringify(dato) }], usage: { input_tokens: 900, output_tokens: 20 },
    }];
  }
  if (/empresa/.test(ultimo))
    Object.assign(respuesta, { action: "exit", exit: 2, message: "Genial, te leemos", learned: [{ name: "a que se dedica", value: "clínica dental" }], tags: ["Tiene empresa"], interest: { level: "alto", why: "Tiene un problema concreto en su empresa" } });
  if (/aprender/.test(ultimo)) Object.assign(respuesta, { action: "exit", exit: 1, message: "Vale, te paso esto" });
  if (/precio/.test(ultimo)) respuesta.message = "Son 99 euros";
  if (/📎/.test(ultimo)) respuesta.message = "La foto no la puedo abrir, me lo cuentas?";
  if (/parking/.test(ultimo)) Object.assign(respuesta, { message: "Eso te lo miro", unknown: "¿Hay parking?" });
  if (/plazos/.test(ultimo)) Object.assign(respuesta, { message: "Eso te lo miro", unknown: "¿Se puede pagar a plazos?" });
  if (/spam/.test(ultimo)) Object.assign(respuesta, { action: "silence", message: "" });
  return [200, {
    id: "msg_falso", type: "message", role: "assistant", model, stop_reason: "end_turn", stop_sequence: null,
    content: [{ type: "text", text: JSON.stringify(respuesta) }], usage: { input_tokens: 1500, output_tokens: 120 },
  }];
}

createServer(async (req, res) => {
  const url = new URL(req.url, "http://falso");
  const cuerpo = await leer(req);
  const json = (estado, dato) => {
    res.writeHead(estado, { "content-type": "application/json" });
    res.end(JSON.stringify(dato));
  };

  if (url.pathname === "/__log") return json(200, { llamadas, salidas, pases, pistas, planes });
  if (url.pathname === "/__vaciar") {
    llamadas = [];
    return json(200, {});
  }
  if (url.pathname === "/__config") {
    const c = JSON.parse(cuerpo);
    if (c.reeles) reeles = c.reeles;
    if (c.comentarios) comentarios = c.comentarios;
    if ("fallar" in c) fallar = c.fallar;
    if ("sigue" in c) sigue = c.sigue;
    return json(200, {});
  }
  if (url.pathname === "/__salida") {
    salidas.push(JSON.parse(cuerpo));
    return json(200, {});
  }

  if (url.pathname.startsWith("/claude/")) return json(...(await claude(req, url, cuerpo)));

  // Un audio de mentira es lo que se dice en él, y el Whisper falso lo repite.
  if (url.pathname.startsWith("/lookaside.fbsbx.com/")) {
    if (!url.searchParams.has("ya")) {
      res.writeHead(302, { location: `https://lookaside.fbsbx.com${url.pathname.slice("/lookaside.fbsbx.com".length)}${url.search}&ya=1` });
      return res.end();
    }
    res.writeHead(200, { "content-type": "audio/mp4" });
    return res.end(`DICE[${url.searchParams.get("dice")}]`);
  }
  if (url.pathname === "/openreply_voz/inference") {
    const dicho = cuerpo.match(/DICE\[(.*?)\]/)?.[1] ?? "";
    pistas.push(cuerpo.match(/name="prompt"\s+([^\r]*)/)?.[1] ?? "");
    const ruido = dicho === "ruido";
    return json(200, {
      duration: 4, language_probabilities: ruido ? { nn: 0.78, es: 0.007 } : { es: 0.99 },
      segments: [{ text: ` ${ruido ? "Suscríbete" : dicho}`, avg_logprob: -0.2 }],
    });
  }

  // /graph.instagram.com/v25.0/<nodo>/<borde>
  const [host, ...resto] = url.pathname.split("/").filter(Boolean);
  if (/^v\d/.test(resto[0] ?? "")) resto.shift();
  const [nodo, borde] = resto;

  if (req.method === "POST" && (borde === "messages" || borde === "replies")) {
    const enviado = cuerpo.startsWith("{")
      ? JSON.parse(cuerpo)
      : Object.fromEntries(new URLSearchParams(cuerpo || url.search));
    if (fallar && fallar.veces > 0) {
      fallar.veces -= 1;
      llamadas.push({ host, nodo, borde, enviado, rechazado: fallar.codigo });
      return json(400, { error: { message: "fallo simulado", type: "OAuthException", code: fallar.codigo } });
    }
    llamadas.push({ host, nodo, borde, enviado });
    n += 1;
    return json(200, { recipient_id: "igsid_1", message_id: `mid_${n}`, id: `respuesta_${n}` });
  }
  if (borde === "media") return json(200, { data: reeles });
  if (borde === "comments") return json(200, { data: comentarios[nodo] ?? [] });
  if (borde === "subscribed_apps") return json(200, { success: true });
  if (borde === "conversations") return json(200, { data: [] });
  if (borde === "insights") return json(200, { data: [] });
  if (nodo === "refresh_access_token")
    return json(200, { access_token: "token-renovado", token_type: "bearer", expires_in: 5184000 });
  return json(200, {
    id: nodo, user_id: nodo, username: "cuentaprueba", name: "Cuenta de prueba",
    followers_count: 1234, is_user_follow_business: sigue,
  });
}).listen(4999, "127.0.0.1", () => console.log("[falso] escuchando en 4999"));
