# OpenReply en D-IA

Fork de diwenne/openreply. Al día con el original hasta `553bd17` (26 de
noviembre de 2026), fusionado y auditado el 28 de diciembre de 2026.

## Qué se queda nuestro al fusionar

- **Diseño y español.** Las pantallas usan nuestras clases con el `t()` del
  original; los textos viven en `lib/i18n/es.json` y el idioma por defecto es el
  español (`DEFAULT_LOCALE` en `lib/i18n/index.ts`). El inglés del original es la
  clave: todos los catálogos deben tener las mismas.
- **La portada pública** (`app/page.tsx`): la que había antes de diciembre de 2026, sin
  publicidad de Zernio. La nueva del original no se usa.
- **La API externa** (`app/api/external/automations`), que usan los scripts de
  contenido y Jarvis. Su forma no puede cambiar.
- **La asignación de reels** (`lib/automation/asignar-reel.ts` y
  `attach-next-reel.ts`). El original también engancha desde el worker; aquí el
  worker engancha pero **no caduca** (`caducar: false`), porque el plazo
  (`PENDING_NEXT_REEL_EXPIRY_HOURS`) y Slack solo están configurados en `web`.
- **Reintentos** (`lib/instagram/delivery-errors.ts`): si no llegó ni a conectar
  con Instagram, se reintenta. El original lo da por perdido.
- **Vigilancia**: avisa también de los DMs retenidos por el límite de Instagram.
- **Diez conexiones a Postgres** por proceso (`lib/db/client.ts`); el original, 3.
- **Testigo de los enlaces** firmado con `ENCRYPTION_KEY` si falta
  `NEXTAUTH_SECRET`, que es el caso del worker.

## Qué cambia en el comportamiento desde diciembre de 2026

- Si Instagram contesta con un error dudoso (código 1 o 2, 5xx, corte a mitad) el
  DM queda como fallido y **no se reintenta**: podría haber llegado. Sale en Slack.
- Cada comentario tiene tres intentos de envío en total. Tras una caída larga (por
  ejemplo, un token caducado) hay que poner `attempts` a 0 en las filas de `DmLog`
  afectadas, y solo en las que tengan `dmDeliveryUnconfirmed = false`.
- Si Instagram bloquea conversaciones nuevas, los envíos se pausan entre 15 y 30
  minutos y salen después, en vez de gastarse los intentos.
- **Zernio** es una conexión opcional en Ajustes. Sin clave no se hace ninguna
  llamada a Zernio. Las cuentas actuales van por Meta (`provider = META`).

## Conversaciones por pasos

Propio de D-IA (`lib/flows/`, pantallas en `/flows`). Una conversación arranca con
una palabra escrita por DM, después del recurso de una campaña, al contestar a una
historia, o como bienvenida a quien empieza a seguir la cuenta. Nace apagada y se
enciende con su interruptor.

En ordenador se edita como un lienzo de cajas y flechas (`components/flow-canvas.tsx`,
con [React Flow](https://reactflow.dev), licencia MIT); en móvil, como una lista. En
pantalla solo hay cuatro cajas, «Mensaje», «Audio», «IA» y «Te toca a ti»: si un
mensaje espera respuesta o no sale de sus botones (`lib/flows/edit.ts`).

- **Quién contesta.** La palabra sola siempre abre la conversación. Si hay una
  pregunta abierta, lo que escriba la persona es la respuesta, salvo que sea la
  palabra exacta de una campaña por DM. Sin conversaciones encendidas, las campañas
  funcionan como siempre.
- **Pausa.** Si alguien contesta a mano, la conversación se calla 24 horas con esa
  persona. Se sabe porque el worker apunta en Redis cada texto antes de mandarlo.
  Con Zernio no funciona: sus avisos de mensajes enviados se descartan.
- **Baja.** «Baja», «stop» o «para» cortan los mensajes automáticos de las
  conversaciones. Escribir la palabra sola los vuelve a abrir.
- **Bienvenida.** Meta no avisa a esta app de los seguidores nuevos (el campo
  `follow` responde `success: false`). Se pregunta por quien ya ha escrito o tocado
  un botón, cinco veces en 24 horas. Quien solo sigue no recibe nada.
- **Después de un recurso** (`lib/flows/after-resource.ts`). Cuelga de la campaña y no
  del comentario porque Instagram solo permite un mensaje privado por comentario
  hasta que la persona contesta o pulsa. Por eso la campaña necesita botón de apertura
  o palabra por DM. Empieza a los minutos elegidos, sustituye al mensaje de después de
  la campaña y le llega a cada persona una vez cada 30 días. No empieza si está
  hablando con alguien, si hay otra conversación abierta o si pidió la baja.
- **Contestan a una historia.** Con una palabra, o con cualquier respuesta escrita (una
  vez cada 30 días, nunca a emojis sueltos). Las palabras de las campañas por DM y las
  preguntas abiertas van antes.
- **Audios** (`lib/flows/audios.ts`, `components/audio-field.tsx`). Se graban en el
  editor o se suben, hasta dos minutos. El navegador los convierte a WAV, se guardan en
  la tabla `FlowAudio` e Instagram se los baja de `/api/audios/<id>.wav`, que es pública
  y no se puede adivinar. Los que no usa ninguna conversación se borran solos a los dos
  días. No funcionan con Zernio.
- **Audios que manda la gente** (`lib/voice/`). Se convierten en texto con Whisper en
  el propio servidor y siguen como si los hubieran escrito: palabras clave, respuestas,
  IA y «no me llega». El audio no se guarda ni sale a otra empresa; lo dicho queda en la
  tabla `VoiceNote` y se ve en la ficha de la persona. Si no se entiende (ruido, otro
  idioma, más de dos minutos) no se inventa nada: la conversación abierta pasa a una
  persona. No se escuchan los de quien ya habla con una persona, ni más de diez por hora
  de la misma: si manda más con una conversación abierta, también pasa a una persona. Van en su propia cola, de uno en uno, para que las campañas no esperen.
- **Aviso.** Cuando alguien queda esperando a una persona, sale en Slack con lo que
  ha contestado.
- **Instalación.** Parar `worker` antes de desplegar `web`: la versión nueva del
  worker necesita las tablas nuevas. La versión anterior las ignora.

## La IA y los contactos

Propio de D-IA: `lib/ai/`, `lib/contacts/`, `lib/flows/ai-*.ts`, pantallas `/ai` y
`/contacts`. La migración `20261229180000_contacts_ai` solo añade tablas y columnas,
así que la versión anterior sigue funcionando sobre la misma base.

- **Se conecta con Claude sin claves** (`lib/ai/claude.ts`), con lo que Anthropic llama
  [Workload Identity Federation](https://platform.claude.com/docs/en/manage-claude/workload-identity-federation).
  OpenReply firma una nota de cinco minutos, Claude comprueba la firma con la clave
  pública de `/.well-known/jwks.json` y devuelve un pase temporal que se renueva solo.
  - Un administrador de la organización da el permiso una vez en la consola de Claude
    (Conectar carga de trabajo, Custom OIDC) con los datos que enseña `/ai`, y lo puede
    retirar allí. Basta el ámbito `workspace:inference`. El sujeto es distinto para cada cuenta de Instagram y tiene que
    copiarse entero: es lo que impide que otra cuenta use ese permiso.
  - `NEXTAUTH_URL` tiene que ser la dirección pública con https, la misma en `web` y en
    `worker`. Si cambia, hay que volver a conectar.
  - La clave privada se guarda cifrada con `ENCRYPTION_KEY` en la tabla `AiIdentity`.
- **Quién lo paga.** El saldo de API de esa organización. Los planes Max, Ultra y Team
  incluyen [saldo mensual](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers)
  que hay que activar. Entrar con el usuario de la suscripción para contestar a otras
  personas no está permitido por Anthropic, así que no se ofrece.
- **Cómo contesta.** Espera un rato al azar entre el mínimo y el máximo elegidos (de
  45 a 150 segundos de fábrica) y responde de una vez a todo lo que se haya escrito
  mientras. Solo puede hacer cuatro cosas: contestar, elegir un camino de la caja,
  dejárselo a una persona o callarse. Los enlaces los mandan siempre las cajas fijas.
- **Avisa de que es una IA**, una vez al día por persona. Lo pone el programa y no se
  puede quitar: el artículo 50 del reglamento europeo de IA obliga desde el 2 de
  agosto de 2026.
- **Visto bueno.** De fábrica cada respuesta espera en `/ai`. Aunque se active que
  conteste sola, siempre esperan las que lleven enlaces, teléfonos o cuentas
  desconocidas, las que no parezcan español y cualquier frase con dinero, números o
  promesas que no esté escrita igual, palabra por palabra, en lo que se le ha contado
  (`findProblem` en `lib/ai/think.ts`). Para que pueda hablar sola de un precio hay que
  escribirle la frase completa, por ejemplo «La mentoría del domingo es gratis.». El
  filtro reduce el riesgo, no lo elimina: funciona con listas de palabras.
- **Topes.** Mensajes por caja, mensajes por persona al día y gasto diario por cuenta,
  en céntimos de dólar. Al llegar a uno, o si Claude falla, la conversación sale por
  la flecha «si no lo consigue» o pasa a una persona. Con varias respuestas a la vez el
  gasto puede pasarse del tope lo que cuesten las que ya estaban en marcha.
- **Avisos.** Slack dice cuántas respuestas esperan y de qué cuenta, nunca lo que se ha
  escrito, porque el canal es común a toda la instalación.
- **Datos que tiene que averiguar.** Se escriben en la caja «Contesta la IA», hasta seis.
  Los pregunta de uno en uno, los apunta en la ficha y no vuelve a preguntar lo que la
  persona ya contó, ni en esa conversación ni en las siguientes.
- **Memoria.** Quien contesta hasta unos siete días después sigue donde lo dejó. Si vuelve
  con la palabra de otro recurso, gana el recurso.
- **Fotos, vídeos y publicaciones.** La IA no los ve: se le dice que ha llegado uno y pide
  que se lo cuenten o lo deja en manos de una persona. Fuera de una conversación con la IA
  no hacen nada.
- **Recordatorio** (`lib/flows/nudge.ts`). Uno por conversación, a quien se queda a medias.
  Nunca de 22:00 a 9:00 (hora de `QUIET_HOURS_TIMEZONE`, `Europe/Madrid` si no se pone)
  ni fuera de las 24 horas de Instagram. No sale si la persona ha mandado algo después,
  aunque sea una foto.
- **«No supo contestar».** Lo que le preguntan y no sabe se guarda en `OpenQuestion`, sin
  repetir, y al contestarlo una vez pasa a las preguntas frecuentes. Lo que pregunta una
  persona no entra nunca en la conversación de otra.
- **Interés.** Alto, medio o bajo, con el motivo (`lib/contacts/interest.ts`). Lo que elija
  el dueño manda sobre lo que diga la IA. La lista de contactos se filtra por interés y por
  veces que han contactado, y se descarga en un archivo para Excel.
- **Enlaces medidos.** Los de las conversaciones pasan por `/c/<id>` (`lib/flows/links.ts`)
  para saber quién los abre. No se cuentan los robots.
- **Contactos.** Juntan campañas, conversaciones, clics y respuestas de cada persona,
  también lo anterior a esta versión. Los clics por persona solo existen desde el 29 de
  diciembre de 2026: antes no se guardaba quién pulsaba.

### Formularios que acaban en un plan

Un formulario (`LeadForm`) hace 15 o 20 preguntas y, al terminarlo, Claude escribe un plan de acción
para el negocio de esa persona. Se ve en la misma página. A quien encaja le sale debajo el calendario
de Cal.com; a los demás, otro botón.

- **Cómo se llega.** Un botón de una conversación con la dirección del formulario (`/f/<id>`). Al
  abrirlo, `openLink` le da a cada persona su copia (`/plan/<token>`), con lo que ya contó por mensaje
  puesto. Esa dirección es la llave: quien la tiene ve ese plan y ningún otro.
- **Dónde está cada cosa.** `lib/forms/definition.ts` (preguntas y quién encaja), `plan.ts` (lo que se
  le pide a Claude y lo que se revisa antes de enseñarlo), `store.ts` (guardar, enviar, escribir),
  `calendar.ts` (avisos de Cal.com), `share.ts` (envío al CRM), `reminder.ts` (qué se recuerda).
- **Los planes tienen su propia cola** (`lead-plans`, dentro del mismo worker): tardan un par de
  minutos y ningún mensaje espera por ellos. Cuentan para el gasto diario de la IA y tienen además un
  tope de planes al día. Si se llega, se escriben al día siguiente.
- **Qué no sale de aquí.** El nombre, el correo y el teléfono no se le mandan a Claude. Al CRM solo va
  quien termina y acepta, y solo si en la página Formularios hay una dirección puesta.
- **Un plan no se enseña** si lleva enlaces, teléfonos, promesas o dinero que la persona no ha dicho.
  Se reescribe una vez; si tampoco vale tras varios intentos, avisa por Slack y se puede volver a pedir.
- **Cal.com.** El enlace y la clave de los avisos se ponen en la página Formularios. Los avisos llegan
  firmados a `/api/forms/<id>/calendar`.

### Montar una cuenta desde un archivo

`scripts/setter.ts` monta de una vez lo que sabe la IA y sus conversaciones, y la examina.
El archivo tiene datos del negocio y no se guarda en este repositorio, que es público. Su
forma está en `lib/setup/plan.ts`.

```bash
npx tsx scripts/setter.ts montar < plan.json             # dice qué cambiaría, sin tocar nada
npx tsx scripts/setter.ts montar --guardar < plan.json   # lo guarda, todo o nada
npx tsx scripts/setter.ts examen < plan.json             # conversaciones de prueba con la IA de verdad
npx tsx scripts/setter.ts planes < plan.json             # escribe el plan de cada persona inventada de `examples`
```

No enciende nada: eso se hace siempre en pantalla. Se niega a tocar una conversación
encendida si no se añade `--en-marcha`. El examen no escribe a nadie; gasta saldo de Claude
de la cuenta, alrededor de un céntimo por conversación.

## El servicio que escucha los audios

[whisper.cpp](https://github.com/ggml-org/whisper.cpp) (MIT) con el modelo `small`, sin
claves ni cuotas. Ocupa unos 850 MB de memoria y, con dos núcleos, tarda unos 12 segundos
en un audio corto y 35 en uno de medio minuto largo. No se publica a internet: solo lo ve
el worker, en `http://openreply_voz:8080` (se cambia con `VOICE_URL`). Se crea una vez, por
SSH, y EasyPanel no lo toca:

```bash
IMG=ghcr.io/ggml-org/whisper.cpp:main   # mejor fijada por su sha256
docker volume create openreply_voz_modelos
docker run --rm -v openreply_voz_modelos:/models $IMG "/app/models/download-ggml-model.sh small /models"
docker service create --name openreply_voz --network easypanel-openreply \
  --user 65534:65534 --read-only --cap-drop ALL --limit-cpu 2 --limit-memory 1500M \
  --mount type=volume,source=openreply_voz_modelos,destination=/models,readonly \
  --mount type=tmpfs,destination=/tmp,tmpfs-size=67108864 \
  $IMG "cd /tmp && exec whisper-server --host 0.0.0.0 --port 8080 -m /models/ggml-small.bin -t 2 --convert"
```

Sin este servicio todo lo demás funciona igual y cada audio cuenta como uno que no se
entiende. Para dejar de escuchar: `docker service rm openreply_voz`.

## Cómo actualizar desde el original

1. Copia de trabajo aparte: `git worktree add ../openreply-upgrade -b dia-<nombre> dia`
   y ahí `git merge upstream/main`. Auditar antes el diff del original.
2. Subir la rama `dia-<nombre>`. La action **Verificación D-IA** pasa tipos, lint y
   todos los tests con Postgres y Redis, y hace el recorrido de
   `deploy/verificacion/`: la versión en producción manda sus DMs a un Instagram
   falso, se migra la base y la nueva tiene que mandar exactamente lo mismo. Deja
   capturas de todas las pantallas, antes y después.
3. Copia de la base en el servidor y ensayo de la migración sobre ella.
4. Llevar la rama a `dia`, esperar la imagen y desplegar en este orden: parar
   `worker`, Deploy en `web`, esperar a que migre, Deploy en `worker`, `cron` e
   `higiene`. Dos workers de versiones distintas a la vez pueden perder botones.

## Volver atrás

La imagen `ghcr.io/equipo-rgb/openreply:dia-vuelta-atras` es la versión anterior a
esta actualización más un arreglo: entiende los botones que manda la nueva
(`reveal:<id>:open`). Poner esa imagen en los cuatro servicios y Deploy. No hace
falta deshacer la migración. La imagen previa sin ese arreglo ignora esos botones.

Desde los audios y los arranques nuevos (migración `20261231090000_audios_and_starts`)
hay un paso previo obligatorio: las versiones anteriores no conocen las conversaciones
que empiezan después de un recurso o de una historia, y si encuentran una encendida
dejan de contestar DMs. Antes de volver a una imagen anterior:

```sql
UPDATE "Flow" SET "isActive" = false, trigger = 'KEYWORD', keywords = '{}'
WHERE trigger IN ('RESOURCE', 'STORY');
```

Las que tengan audios también hay que apagarlas: la versión anterior no sabe mandarlos.

Desde los enlaces medidos (migración `20270102090000_setter_data`), los botones que mandan
las conversaciones pasan por `/c/<id>`, que las versiones anteriores no tienen: los ya
enviados dejarían de abrirse. Antes de volver atrás, mirar a cuánta gente afecta:

```sql
SELECT count(*) FROM "FlowLink" l JOIN "FlowRun" r ON r.id = l."runId"
WHERE r."createdAt" > now() - interval '3 days';
```

Si son más de unos pocos, mejor arreglar hacia delante. La migración no hay que deshacerla.

## El fork

Rama de trabajo: `dia`. Cambios respecto al original:

- Sin Vercel Analytics.
- `deploy/easypanel.compose.yml`: stack completo para easypanel (web, worker, cron, higiene, postgres, redis).
- `scripts/higiene.mjs` + `scripts/higiene.sql`: apaga campañas de reels muertos (60 días sin vida, 30 sin DMs) y el trigger por DM de stories efímeras (48 h).
- `app/api/external/automations`: endpoint con Bearer para que Jarvis cree campañas (ver Task 8).

Convenciones de campañas:
- `goal = "permanente"`: palabras fijas de DM (mentoría, comunidad). Nunca se apagan.
- `goal = "story-efimera"`: stories puntuales. El trigger por DM se apaga solo a las 48 h.
- Resto: campañas de reel. Una por pieza, atadas a su post.

## Como se despliega en el VPS

El VPS (Hetzner, `dia-chatwoot-01`) corre easypanel sobre Docker Swarm. En Swarm
no se ejecuta `build:` y se ignora `depends_on`, asi que el stack NO se despliega
con el compose de `deploy/`. Ese fichero es solo para probar en local.

En produccion:

1. GitHub Actions (`.github/workflows/ghcr-dia.yml`) construye la imagen en
   cada push a la rama `dia` y la sube a `ghcr.io/equipo-rgb/openreply:dia`.
2. En easypanel, proyecto `openreply`, seis servicios:

   | Servicio | Origen | Comando | Notas |
   |---|---|---|---|
   | `postgres` | plantilla Postgres de easypanel | - | base `openreply`, usuario `postgres`; la contrasena la genera el panel |
   | `redis` | plantilla Redis 7 de easypanel | - | |
   | `web` | `ghcr.io/equipo-rgb/openreply:dia` | `sh -c "npx prisma migrate deploy && npm run start"` | dominio `dm.d-ia.es` apuntando al **puerto 80** |
   | `worker` | misma imagen | `npm run worker` | |
   | `cron` | misma imagen | `sh scripts/cron.sh` | `CRON_BASE_URL=http://openreply_web:80` |
   | `higiene` | misma imagen | `node scripts/higiene.mjs` | solo necesita `DATABASE_URL` |

3. Traefik y el certificado de Let's Encrypt los gestiona easypanel al asignar el
   dominio. Traefik enruta por fichero generado (`/etc/easypanel/traefik/config/main.yaml`),
   no por labels de Docker: no vale montar el stack a mano con `docker compose`.
4. `ENCRYPTION_KEY`, `DATABASE_URL` y `REDIS_URL` tienen que ser identicos en
   `web`, `worker` y `cron`.

Para desplegar una version nueva: push a `dia`, esperar a la action y pulsar
Deploy en `web`, `worker` y `cron`.

## Notas de despliegue verificadas en local (2026-09-08)

- `worker` y `cron` dependen de `web` con `condition: service_started`, no
  `service_healthy`: `/api/health` devuelve 503 mientras el worker no late, así
  que esperar a "healthy" dejaría al worker sin arrancar nunca.
- `deploy/openreply.env` guarda los secretos en local y está ignorado por
  `deploy/*.env` en `.gitignore`. El patrón `.env*` del repo original no lo cubre.
- El compose no publica puertos al host: `web` se sirve por Traefik en easypanel.
  Para comprobar la salud en local: `docker exec <contenedor-web> node -e
  "fetch('http://localhost:3000/api/health').then(r=>r.text()).then(console.log)"`.
- El SQL de higiene se puede probar a mano sin esperar a las 04:30 UTC, con la
  imagen de la app: `docker run --rm --network easypanel-openreply -e DATABASE_URL=... \
  --entrypoint node ghcr.io/equipo-rgb/openreply:dia -e "...query(fs.readFileSync('scripts/higiene.sql','utf8'))..."`.

## Vigilancia de los DMs (2026-09-09)

Desde que ManyChat se apago no hay sistema de respaldo: si OpenReply deja de
enviar, nadie se entera hasta que alguien se queja. `app/api/cron/vigilancia-dm`
cubre ese hueco y lo llama el contenedor `cron`:

- **Cada 15 minutos**: DMs fallidos en los ultimos 20 minutos, agrupados por
  motivo. La ventana se solapa a proposito con el intervalo, porque perder un
  aviso es peor que repetirlo.
- **Una vez al dia** (`?diario=1`): tokens de Instagram que caduquen dentro de 7
  dias. Un token caducado es el fallo mas silencioso que hay: los DMs paran y
  nada da error.

**Detecta el silencio, que es el fallo que no hace ruido.** Si Meta deja de
entregar comentarios no falla ningun DM, no hay errores y todo se ve verde. Paso el
2026-09-09: 17 horas sin un solo evento, descubierto porque Martin tuvo que
responder comentarios a mano. Ahora avisa cuando lleva 4 horas sin recibir nada
**y** antes si recibia **y** es horario en el que se comenta (07:00 a 21:00 UTC, o
sea de nueve de la manana a once de la noche en España). Las tres condiciones
importan: sin la primera avisaria de un sistema recien montado, sin la tercera
avisaria de madrugada, y un aviso de madrugada entrena a ignorar los avisos.

**Ignora lo que no es problema nuestro.** Un DM que falla porque la persona tiene
los mensajes cerrados, porque la ventana de 24 horas ya cerro o porque la cuenta
ya no existe no genera aviso: no hay nada que arreglar. Esos casos se resumen en
una linea al final, y solo si ademas hay algo real que contar. Los patrones son
los mismos que el worker ya reconoce como rechazos irreparables.

Lo desconocido SI avisa: callarse un error que nadie ha visto antes es peor que
una linea de mas.

Solo habla cuando hay algo que contar, y **no repite**: mientras el problema siga
siendo el mismo, no vuelve a avisar antes de una hora (firma del aviso guardada en
Redis con caducidad). Si aparece un problema DISTINTO, la firma cambia y suena
enseguida, sin esperar. Asi un fallo persistente no revienta el canal, que es lo
que hace que estos avisos se acaben ignorando.

Si Redis no responde, avisa igualmente: repetir un aviso es menos grave que
callarse uno.

Para avisar necesita uno de los dos caminos, **en el servicio `web`** (no en
`cron`): el aviso lo manda el codigo de la ruta, y `scripts/cron.sh` solo hace un
`wget` contra ella. Si estas variables estan solo en `cron`, el aviso no sale y
queda un `console.error` en el log de `web`:

- `SLACK_WEBHOOK_URL`, un webhook entrante, o
- `SLACK_BOT_TOKEN` mas `SLACK_CHANNEL_ID`, reutilizando el bot que el equipo ya
  tiene. Canal de avisos de D-IA: `#avisos`, id `C0B9BBBCU49`. Con este camino
  hay que **invitar al bot al canal**, o Slack contesta `not_in_channel` (y la
  API devuelve 200 igualmente: el error viaja dentro del cuerpo).

Sin ninguno de los dos no falla: escribe el aviso en el log del contenedor `web`,
que es donde mira quien diagnostica. Esto vale para los dos avisos que existen: la
vigilancia de DMs y las campanas de reel que caducan sin engancharse.

## Trampas de easypanel que costaron tiempo (2026-09-08)

- easypanel inyecta `PORT=80` en los servicios App, asi que Next escucha en el 80
  aunque en local use el 3000. El dominio tiene que apuntar al **puerto 80**, o
  Traefik devuelve 502.
- El Postgres y el Redis de easypanel generan credenciales propias. Hay que copiar
  sus **cadenas de conexion internas** desde el panel: el Redis lleva contrasena
  (`redis://default:...@openreply_redis:6379`) y sin ella `/api/health` no
  responde, se queda colgado reintentando.
- Los hosts internos son `<proyecto>_<servicio>`: `openreply_postgres`,
  `openreply_redis`, `openreply_web`.
- Editar el Environment no basta: hay que Guardar y despues pulsar Deploy, o el
  contenedor sigue con las variables viejas.
