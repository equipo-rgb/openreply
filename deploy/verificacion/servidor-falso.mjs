// Instagram falso: responde lo mínimo que la app necesita de la Graph API y
// apunta todo lo que se envía. Solo para la verificación, solo en loopback.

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

createServer(async (req, res) => {
  const url = new URL(req.url, "http://falso");
  const cuerpo = await leer(req);
  const json = (estado, dato) => {
    res.writeHead(estado, { "content-type": "application/json" });
    res.end(JSON.stringify(dato));
  };

  if (url.pathname === "/__log") return json(200, { llamadas, salidas });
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
