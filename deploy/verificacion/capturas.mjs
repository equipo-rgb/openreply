// Capturas de todas las pantallas, en escritorio y móvil, con datos ficticios.
//   node capturas.mjs <carpeta>
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright";

const carpeta = process.argv[2];
mkdirSync(carpeta, { recursive: true });
const { ids } = JSON.parse(readFileSync(process.env.ESTADO_VERIFICACION ?? "/tmp/verificacion-estado.json", "utf8"));
const BASE = "http://localhost:3000";
const PANTALLAS = {
  panel: "/dashboard", resumen: "/overview", bandeja: "/inbox", campanas: "/campaigns",
  nueva: "/campaigns/new", importar: "/campaigns/import", detalle: `/campaigns/${ids.botones}`,
  editar: `/campaigns/${ids.apertura}/edit`, registro: "/logs", ajustes: "/settings",
  integraciones: "/integrations", diagnostico: "/diagnostics",
};
if (ids.conversacion)
  Object.assign(PANTALLAS, { conversaciones: "/flows", "conversacion-nueva": "/flows/new", conversacion: `/flows/${ids.conversacion}` });
if (ids.conIa)
  Object.assign(PANTALLAS, { ia: "/ai", contactos: "/contacts", contacto: "/contacts/a1/persona_ia1", "conversacion-ia": `/flows/${ids.conIa}` });
if (ids.conAudio)
  Object.assign(PANTALLAS, { "conversacion-audio": `/flows/${ids.conAudio}`, "conversacion-historia": `/flows/${ids.deHistoria}` });
if (ids.habla) PANTALLAS["contacto-audio"] = `/contacts/a1/${ids.habla}`;
// Con un micrófono de mentira que pita, para grabar de verdad en el editor.
const navegador = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
const errores = [];
await Promise.all(
  Object.entries({ escritorio: { width: 1440, height: 1000 }, movil: { width: 390, height: 844 } }).map(async ([tam, viewport]) => {
    const dentro = await navegador.newContext({ viewport, reducedMotion: "reduce" });
    await dentro.addCookies([{ name: "authjs.session-token", value: "sesion-de-prueba", url: BASE }]);
    const fuera = await navegador.newContext({ viewport });
    const lista = [
      ...Object.entries(PANTALLAS).map(([n, r]) => [dentro, n, r]),
      [fuera, "acceso", "/login"], [fuera, "correo", "/verify-request"], [fuera, "portada", "/"],
      [fuera, "privacidad", "/privacy"], [fuera, "borrar-datos", "/data-deletion"],
    ];
    for (const [contexto, nombre, ruta] of lista) {
      const pagina = await contexto.newPage();
      pagina.on("pageerror", (e) => errores.push(`${tam} ${ruta}: ${e.message}`));
      const r = await pagina.goto(BASE + ruta, { waitUntil: "load" }).catch((e) => ({ status: () => e.message }));
      if (!r || r.status() !== 200) errores.push(`${tam} ${ruta}: ${r?.status()}`);
      await pagina.waitForTimeout(1200);
      const desborda = await pagina.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
      if (desborda) errores.push(`${tam} ${ruta}: se sale por la derecha`);
      // El panel hace scroll por dentro: la página en sí no debe crecer ni
      // recortar contenido a lo ancho.
      const fallos = await pagina.evaluate(() => {
        const main = document.querySelector("#main-content");
        if (!main) return [];
        const lista = [];
        if (document.documentElement.scrollHeight > innerHeight + 1) lista.push("deja un hueco debajo del panel");
        if (main.scrollWidth > main.clientWidth + 1) lista.push("contenido más ancho que el panel");
        return lista;
      });
      for (const f of fallos) errores.push(`${tam} ${ruta}: ${f}`);
      // El panel hace scroll por dentro: se estira para ver la pantalla entera.
      const alto = await pagina.evaluate(() => { const m = document.querySelector("#main-content"); return m ? m.scrollHeight + 160 : 0; });
      if (alto > viewport.height) await pagina.setViewportSize({ width: viewport.width, height: Math.min(alto, 4000) });
      // Sin este respiro, lo que queda por debajo del primer pantallazo sale en blanco.
      if (alto > viewport.height) await pagina.waitForTimeout(500);
      await pagina.screenshot({ path: `${carpeta}/${tam}-${nombre}.png` });
      await pagina.close();
    }
    if (!ids.conIa) return;
    const ajustes = await dentro.newPage();
    await ajustes.setViewportSize({ width: viewport.width, height: 3200 });
    await ajustes.goto(`${BASE}/ai`, { waitUntil: "load" });
    await ajustes.getByRole("button", { name: /^No supo contestar/ }).click({ timeout: 15_000 });
    await ajustes.getByText("¿Hay parking?").first().waitFor({ timeout: 15_000 });
    await ajustes.waitForTimeout(500);
    await ajustes.screenshot({ path: `${carpeta}/${tam}-ia-no-supo.png` });
    await ajustes.getByRole("button", { name: "Configurar" }).click({ timeout: 15_000 });
    await ajustes.getByText("1. Conéctala con Claude").waitFor({ timeout: 15_000 });
    await ajustes.waitForTimeout(500);
    await ajustes.screenshot({ path: `${carpeta}/${tam}-ia-configurar.png` });
    const reenvio = ajustes.locator("section", { hasText: "4. Si a alguien no le llega un recurso" }).last();
    await reenvio.getByLabel("Pruébalo, no se manda nada").fill("comenté DUO y no me llega nada");
    await reenvio.getByRole("button", { name: "Ver qué haría" }).click();
    await reenvio.getByText("Le mandaría el mensaje de tu campaña «").waitFor({ timeout: 15_000 });
    await reenvio.screenshot({ path: `${carpeta}/${tam}-reenvio.png` });
    const jev = ajustes.locator("section", { hasText: "5. Gastar menos con Jev" }).last();
    if (await jev.count()) {
      await jev.screenshot({ path: `${carpeta}/${tam}-jev-conectado.png` });
      // Como se ve antes de conectarlo, sin tocar los datos.
      const sinJev = await dentro.newPage();
      await sinJev.setViewportSize({ width: viewport.width, height: 3200 });
      await sinJev.route("**/api/ai/settings", async (ruta) => {
        const respuesta = await ruta.fetch();
        const cuerpo = await respuesta.json();
        for (const cuenta of cuerpo.data ?? []) cuenta.reader = { connected: false, reads: 0, settled: 0, spentCents: 0 };
        await ruta.fulfill({ response: respuesta, json: cuerpo });
      });
      await sinJev.goto(`${BASE}/ai?lector=no`, { waitUntil: "load" });
      await sinJev.getByRole("button", { name: "Configurar" }).click({ timeout: 15_000 });
      const boton = sinJev.locator("section", { hasText: "5. Gastar menos con Jev" }).last();
      await boton.getByRole("button", { name: "Conectar con OpenRouter" }).waitFor({ timeout: 15_000 });
      await boton.screenshot({ path: `${carpeta}/${tam}-jev-sin-conectar.png` });
      await sinJev.screenshot({ path: `${carpeta}/${tam}-jev-aviso.png` });
      await sinJev.close();
    }
    await ajustes.getByText("Volver a conectarla").click();
    await ajustes.getByRole("button", { name: "Copiar Claim de sujeto (sub)" }).waitFor({ timeout: 5000 });
    await ajustes.screenshot({ path: `${carpeta}/${tam}-ia-conectar.png` });
    await ajustes.close();
    // La caja de la IA abierta y una prueba hablando con ella.
    const pagina = await dentro.newPage();
    let consultas = 0;
    pagina.on("request", (r) => (consultas += r.url().endsWith("/api/ai/try") ? 1 : 0));
    await pagina.goto(`${BASE}/flows/${ids.conIa}`, { waitUntil: "load" });
    await pagina.waitForTimeout(1500);
    if (consultas) errores.push(`${tam}: abrir la conversación ya gasta IA`);
    if (tam === "escritorio") {
      await pagina.getByRole("button", { name: "Resultados", exact: true }).click();
      await pagina.waitForTimeout(500);
      await pagina.screenshot({ path: `${carpeta}/${tam}-resultados.png` });
      await pagina.getByText("Averigua si quiere aprender o si tiene una empresa").first().click();
      await pagina.getByLabel("Qué tiene que conseguir").waitFor();
      await pagina.waitForTimeout(500);
      await pagina.screenshot({ path: `${carpeta}/${tam}-ia-caja.png` });
      await pagina.getByRole("button", { name: "Probar", exact: true }).click();
    } else await pagina.getByRole("button", { name: "Empezar a hablar con la IA" }).click();
    const campo = pagina.getByLabel("Escribe como si fueras la otra persona");
    await campo.fill("tengo una empresa", { timeout: 15_000 });
    await campo.press("Enter");
    await pagina.getByText("En un rato te contestamos").last().waitFor({ timeout: 15_000 });
    await pagina.waitForTimeout(500);
    await pagina.screenshot({ path: `${carpeta}/${tam}-ia-probar.png` });
    await pagina.close();
    if (!ids.conAudio) return;
    // Una conversación nueva de principio a fin: después de un recurso y con un
    // audio grabado ahí mismo.
    const nueva = await dentro.newPage();
    nueva.on("pageerror", (e) => errores.push(`${tam} audio: ${e.message}`));
    const foto = async (nombre) => { await nueva.waitForTimeout(500); await nueva.screenshot({ path: `${carpeta}/${tam}-${nombre}.png` }); };
    if (tam === "movil") await nueva.setViewportSize({ width: 390, height: 2600 });
    await nueva.goto(`${BASE}/flows/new`, { waitUntil: "load" });
    // El ejemplo trae un botón sin enlace: no deja crearla y dice dónde falta.
    await nueva.getByRole("button", { name: "Crear conversación" }).click({ timeout: 15_000 });
    await nueva.getByText("Mensaje 2: falta el enlace de un botón.").waitFor({ timeout: 15_000 });
    await foto("falta-enlace");
    await nueva.getByLabel("Enlace del botón 1").first().fill("https://ejemplo.test/curso", { timeout: 15_000 });
    if (tam === "escritorio") {
      // El lienzo se ha ido a la caja que fallaba.
      await nueva.getByRole("button", { name: "Listo" }).click();
      await nueva.getByRole("button", { name: "Ver todo" }).click();
      await nueva.waitForTimeout(600);
      await nueva.getByText("Empieza aquí").click({ timeout: 15_000 });
    }
    await nueva.getByLabel("Contesta a una historia").click({ timeout: 15_000 });
    await foto("empieza-historia");
    await nueva.getByLabel("Comenta un reel y recibe el recurso").click();
    await nueva.getByLabel("Solo las que elija").click();
    await nueva.getByRole("list", { name: "Campañas" }).getByLabel("apertura").check({ timeout: 15_000 });
    await foto("empieza-reel");
    if (tam === "escritorio") {
      await nueva.locator(".react-flow__node-step").first().click();
    }
    const caja = tam === "escritorio" ? nueva.locator("aside") : nueva;
    await caja.getByLabel(/^(Si escribe otra cosa|Cuando conteste|Después de este mensaje)/).first().selectOption("audio", { timeout: 15_000 });
    await nueva.getByRole("button", { name: "Grabar", exact: true }).scrollIntoViewIfNeeded();
    await foto("audio-vacio");
    await nueva.getByRole("button", { name: "Grabar", exact: true }).click();
    await nueva.getByRole("button", { name: /Parar/ }).waitFor({ timeout: 15_000 });
    await nueva.waitForTimeout(2500);
    await foto("audio-grabando");
    await nueva.getByRole("button", { name: /Parar/ }).click();
    const suena = nueva.locator('audio[aria-label^="Tu audio"]');
    await suena.waitFor({ timeout: 15_000 });
    await nueva.waitForTimeout(1000);
    const dura = await suena.evaluate((a) => a.duration);
    if (!(dura > 1.5 && dura < 6)) errores.push(`${tam}: el audio grabado dura ${dura}`);
    await foto("audio-grabado");
    await nueva.getByRole("button", { name: "Crear conversación" }).click();
    await nueva.waitForURL(/\/flows\/(?!new)/, { timeout: 15_000 }).catch(() => errores.push(`${tam}: no se crea la conversación con audio`));
    await nueva.waitForTimeout(1500);
    const nombre = await nueva.getByLabel("Nombre de la conversación").inputValue();
    if (nombre !== "Después de recibir el recurso de 1 campaña") errores.push(`${tam}: nombre puesto «${nombre}»`);
    await foto("audio-creada");
    await nueva.close();
  })
);
await navegador.close();
console.log(errores.length ? `Avisos:\n${errores.join("\n")}` : "Sin errores de página");
// Con la versión nueva un aviso es un fallo; la de antes ya está instalada.
if (errores.length && ids.conAudio) process.exit(1);
