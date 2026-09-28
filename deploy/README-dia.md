# OpenReply en D-IA

Fork de diwenne/openreply fijado al commit 15ba231 (auditado 2026-09-08).

Estado de upstream a 2026-09-28: `5760181`, 19 commits por delante de `15ba231`
(118 ficheros, +7390/-1688). El grueso es la abstracción de proveedores
Instagram/Zernio (`lib/instagram/provider`) más una traducción al chino
tradicional: un merge completo es un proyecto aparte. Recogidos aquí por
cherry-pick: `9b06fd7` (el hueco de DM reservado se devuelve cuando el envío
falla, si no el límite por hora se agota con envíos que nunca salieron) y
`4df3218` (la O de una palabra clave numérica se lee como 0).

Pendiente de valorar: `0d723ef` arregla que los botones del DM se intercambien
al guardar, y nos toca porque las campañas del reel espejo mandan varios
enlaces con etiqueta, pero lleva migración de Prisma y toca doce ficheros.
`fc94438` mueve el enganche de reeles al worker y **no** arregla la fuga de
repartir el mismo reel dos veces: eso está resuelto aquí en
`lib/automation/asignar-reel.ts`, con el mismo nombre de fichero que upstream
para que el conflicto sea pequeño.

Rama de trabajo: `dia`. Cambios respecto al original:

- Sin Vercel Analytics.
- `deploy/easypanel.compose.yml`: stack completo para easypanel (web, worker, cron, higiene, postgres, redis).
- `scripts/higiene.mjs` + `scripts/higiene.sql`: apaga campañas de reels muertos (60 días sin vida, 30 sin DMs) y el trigger por DM de stories efímeras (48 h).
- `app/api/external/automations`: endpoint con Bearer para que Jarvis cree campañas (ver Task 8).

Convenciones de campañas:
- `goal = "permanente"`: palabras fijas de DM (mentoría, comunidad). Nunca se apagan.
- `goal = "story-efimera"`: stories puntuales. El trigger por DM se apaga solo a las 48 h.
- Resto: campañas de reel. Una por pieza, atadas a su post.

Para actualizar desde upstream: auditar el nuevo commit con /audita-herramienta antes de hacer merge.

## Como se despliega en el VPS

El VPS (Hetzner, `dia-chatwoot-01`) corre easypanel sobre Docker Swarm. En Swarm
no se ejecuta `build:` y se ignora `depends_on`, asi que el stack NO se despliega
con el compose de `deploy/`. Ese fichero es solo para probar en local.

En produccion:

1. GitHub Actions (`.github/workflows/docker-publish.yml`) construye la imagen en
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
