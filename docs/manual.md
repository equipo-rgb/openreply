# Manual de uso

Este manual es para quien usa el sistema cada día, sin saber programar. La parte de
servidores está en [setup.md](setup.md) y en [deploy/README-dia.md](../deploy/README-dia.md).

Si solo vas a leer una cosa, lee [Tu primera campaña](#3-tu-primera-campaña) y
[Qué hacer cuando algo falla](#9-qué-hacer-cuando-algo-falla).

## 1. Qué hace

Cuatro cosas, y puedes usar solo las que quieras:

| Pieza | Qué hace | Ejemplo |
| --- | --- | --- |
| **Campañas** | Alguien comenta una palabra en tu reel y recibe un mensaje privado con tu recurso | Comentan GUIA y les llega la guía |
| **Conversaciones** | Un camino de mensajes y botones que sigue cada persona | Te escriben EMPEZAR y les preguntas qué buscan |
| **IA** | Contesta con tus palabras, entiende lo que le cuentan y decide por dónde seguir | «Tengo una clínica y pierdo la tarde con las citas» |
| **Contactos** | Una ficha por persona: qué ha pedido, qué te ha contado y cuánto interés tiene | Ver a quien ha pedido tres recursos este mes |

Todo se queda en tu servidor. Instagram se usa por su vía oficial, sin contraseñas y sin
programas que hagan de ti.

## 2. Ponerlo en marcha

Necesitas:

- Una cuenta de Instagram **profesional** (empresa o creador). Las personales no se pueden conectar.
- Un servidor que esté siempre encendido. Los pasos están en [setup.md](setup.md).
- Una forma de conectar Instagram. Hay dos:
  - **Tu propia aplicación de Meta.** Gratis, con más pasos. Es la que usamos nosotros.
  - **[Zernio](zernio.md).** De pago, con menos pasos. Con ella no funcionan los audios ni la
    pausa automática cuando contestas tú a mano.
- Un correo para entrar: no hay contraseñas, te llega un enlace.

Lo que más tiempo hace perder, por orden:

1. **No aceptar la invitación de prueba.** Al añadir tu Instagram a la aplicación de Meta, tienes
   que aceptarla después dentro de Instagram, en Ajustes, Aplicaciones y sitios web, Invitaciones
   de prueba.
2. **Dejar la aplicación de Meta sin publicar.** Sin publicar, los comentarios de verdad no llegan.
3. **Tener ManyChat u otra herramienta conectada a la vez.** El primer mensaje sale y los botones
   fallan. Se quita en Meta Business Suite, Configuración, Integraciones, Enrutamiento de
   conversaciones.

## 3. Tu primera campaña

1. Entra en **Campañas** y pulsa **Crear campaña**.
2. Elige dónde escucha: un reel concreto, cualquiera, o **Tu próximo reel**, que se engancha solo
   al siguiente que publiques.
3. Escribe la **palabra clave**. Una por reel. Si dos reels comparten palabra, la persona puede
   recibir el recurso que no es.
4. Escribe el **mensaje inicial** con un botón, y después el mensaje con el enlace. El botón hace
   falta: hasta que la persona lo pulsa o contesta, Instagram solo deja mandarle un mensaje.
5. Si quieres, pide que te sigan antes. Se comprueba solo.
6. Actívala, comenta la palabra **desde otra cuenta** y mira que llega.

En **Registro de DMs** ves cada mensaje enviado, y el motivo de los que no han salido.

## 4. Conversaciones

En **Conversaciones**, **Nueva conversación**. Primero eliges cuándo empieza:

- Te escriben una palabra por privado.
- Reciben un recurso de una campaña.
- Contestan a una historia.
- Empiezan a seguirte. Aquí Instagram pone un límite: solo se puede escribir a quien te haya
  escrito o pulsado un botón en las últimas 24 horas. A los demás seguidores nuevos no les llega.

Después la montas con cuatro cajas:

| Caja | Para qué |
| --- | --- |
| **Mensaje** | Un texto tuyo, con hasta tres botones o un enlace |
| **Audio** | Una nota de voz tuya, de hasta dos minutos |
| **IA** | Habla con la persona hasta saber por dónde llevarla |
| **Te toca a ti** | Se para todo y te llega un aviso para que sigas tú |

Las conversaciones nacen **apagadas**. Pruébalas en la vista previa y enciéndelas cuando estén.

Tres reglas que ya vienen puestas:

- Si contestas tú a mano, lo automático se calla 24 horas con esa persona.
- Si alguien escribe «baja», «stop» o «para», se le deja de escribir.
- Puede salir un recordatorio a quien se queda a medias: uno por conversación y nunca de noche.

## 5. La IA

### Conectarla

En **IA**, **Configurar**, paso 1. Se le da permiso desde tu cuenta de Claude, sin copiar claves, y
se lo puedes quitar allí cuando quieras. Gasta saldo de Claude, que se paga aparte del uso normal.
Los planes Max, Ultra y Team traen saldo cada mes y hay que activarlo en Claude, en Ajustes,
Facturación.

### Lo que sabe

Solo puede contar lo que tú escribas. Son cuatro cuadros:

1. **Quién eres y qué ofreces.** Lo que harías que se aprendiera alguien en su primer día.
2. **Preguntas que te hacen y qué contestas.** Copia las diez que más te repiten.
3. **Cómo hablas.** Dos o tres frases tuyas de verdad valen más que «cercano y profesional».
4. **Lo que nunca tiene que decir o hacer.**

Para que hable de precios, fechas o algo gratis, escríbelo en una frase completa, por ejemplo «La
mentoría del domingo es gratis.». Solo lo dirá así, palabra por palabra. Si intenta decirlo de otra
forma, el mensaje espera a que lo apruebes.

### Enseñarle sobre la marcha

Lo que le preguntan y no sabe aparece en **No supo contestar**. Lo contestas una vez y ya lo sabe
para siempre. Diez minutos a la semana aquí mejoran más la IA que cualquier otro ajuste.

### La caja de IA dentro de una conversación

- **Qué tiene que conseguir.** Una sola cosa. «Averigua si quiere aprender o es para su empresa.»
- **Caminos por los que puede seguir.** Escritos como los diría la persona. Que no se pisen.
- **Datos que tiene que averiguar.** De dos a cuatro. Con más, parece un formulario.

Los enlaces los mandan siempre las cajas fijas, nunca la IA. Así no puede inventarse ninguno.

### Aprobar o que vaya sola

Empieza con **Me lo enseña y yo le doy a enviar**. Cuando lleves una semana sin tocarle casi nada,
pasa a **Contesta sola**. Aun así te sigue consultando si va a hablar de dinero, números o promesas
que no hayas escrito tú.

La primera vez que habla con alguien cada día avisa de que es una IA. En Europa es obligatorio y no
se puede quitar.

### Gastar menos con Jev

En **IA**, **Configurar**, paso 5. Es opcional.

Jev es otra IA que no escribe: lee y elige entre opciones, y dice cuánto de segura está. Cuesta una
fracción de céntimo por mensaje. Con ella puesta, cada mensaje pasa por dos manos:

1. **Jev lo lee.** Si está claro y no hacen falta palabras, lo resuelve: lleva a la persona por su
   camino, te la pasa a ti, o no contesta si es publicidad o un insulto.
2. **Claude contesta lo demás.** Preguntas, dudas, gente que cuenta su caso, y todo lo que Jev no
   vea claro.

Se conecta con un botón: entras en OpenRouter, das permiso y vuelves. Hace falta algo de saldo allí;
lleva puesto un tope de 5 $. Si se acaba, si falla o si lo quitas, Claude sigue como siempre.

Cuando un vídeo se hace viral y se llega al tope diario, Jev sigue solo: lleva por su camino a quien
lo tiene claro y a los demás te los pasa.

## 6. Reenviar recursos sola

En **IA**, paso 4. Si alguien escribe «comenté y no me llega nada», busca la campaña y le manda su
mensaje. Si duda, pregunta una vez. Si la persona está molesta o habla de un pago, te avisa a ti.

## 7. Contactos

Cada persona tiene su ficha: qué ha pedido, qué enlaces ha abierto, qué ha contado, tus notas y sus
etiquetas. El **interés** se calcula solo:

- **Alto:** ha hecho varias cosas, o le ha contado a la IA un problema concreto que quiere resolver.
- **Medio:** ha pedido o abierto algo.
- **Bajo:** solo pasaba por aquí, o hace más de 45 días que no dice nada.

Si no estás de acuerdo, lo cambias a mano y manda lo tuyo. Puedes filtrar y descargar la lista para
Excel.

Una costumbre útil: los lunes, filtra por **Interés alto** y escribe a mano a los cinco primeros.

## 8. Cuánto cuesta

- **Las campañas y las conversaciones con botones no gastan IA.** Solo pagas tu servidor.
- **La IA** gasta en cada mensaje que contesta. En nuestras pruebas del 30 de diciembre de 2026, 34
  conversaciones seguidas con el modelo recomendado costaron 0,50 $: céntimo y medio cada una. Con
  la gente llegando suelta sale más caro, porque Claude vuelve a leer tus instrucciones desde cero:
  calcula unos 3 o 4 céntimos por conversación.
- **Con Jev delante** gastas menos: lee cada mensaje por una fracción de céntimo y Claude solo entra
  cuando hay que escribir. Está en [La IA](#5-la-ia).
- **Tope diario.** Se pone en **IA**, paso 3. Al llegar, la IA para y te avisa. Con varias
  conversaciones a la vez puede pasarse un poco.

## 9. Qué hacer cuando algo falla

| Qué pasa | Qué mirar |
| --- | --- |
| Comentan y no llega nada | ¿La campaña está activa y en ese reel? ¿La palabra está bien escrita? Después, **Registro de DMs** |
| No llega ningún comentario de nadie | La aplicación de Meta sin publicar, o el permiso de Instagram caducado. Vuelve a conectar en **Ajustes** |
| Llega el primer mensaje y el botón no hace nada | Otra herramienta sigue conectada. Mira el punto 3 de [Ponerlo en marcha](#2-ponerlo-en-marcha) |
| Una persona dice que no le llega y a los demás sí | Que mire en Solicitudes de mensajes, o tiene cerrados los mensajes |
| La IA no contesta | **IA**, arriba, dice qué falta. Lo normal: sin saldo en Claude o tope del día alcanzado |
| La IA dice algo que no debe | Escríbelo en «Lo que nunca tiene que decir». Si es un dato, corrígelo en «Quién eres» |
| Se han disparado los comentarios | No hagas nada: salen en cola, al ritmo que permite Instagram |

Si conectas Slack, los fallos te llegan solos: mensajes que no salen, permisos a punto de caducar y
el más traicionero, que Instagram haya dejado de avisar y nada dé error.

## 10. Lo que Instagram no deja hacer

Le pasa a cualquier herramienta, también a las de pago:

- Escribir a quien no te ha escrito, comentado o pulsado un botón.
- Escribir pasadas 24 horas desde su último mensaje. Desde la aplicación de Instagram, a mano, sí puedes.
- Mandar más de un mensaje privado por comentario hasta que la persona responda.

## 11. Datos de la gente

- Guarda solo lo que te haga falta para atenderla.
- La IA tiene orden de no apuntar nada de salud, religión, política ni vida íntima.
- Si alguien pide que borres lo suyo, hay que hacerlo. Hoy no hay un botón para eso: se borra en la
  base de datos, con ayuda técnica.
- El sistema trae dos páginas públicas, `/privacy` y `/data-deletion`. Rellena `LEGAL_OWNER`,
  `LEGAL_EMAIL` y, si la tienes, `LEGAL_POLICY_URL` para que salgan con tus datos. Léelas antes de
  encender la IA y que las revise quien te lleve lo legal: cuentan qué se guarda y quién lo lee.

## 12. De dónde sale

Está construido sobre [OpenReply](https://github.com/diwenne/openreply), un proyecto libre con
licencia MIT. Las conversaciones, la IA, los contactos, los audios, el reenvío de recursos, los
avisos y la versión en español son desarrollo de D-IA. La licencia permite usarlo, cambiarlo,
ponerle otro nombre y repartirlo, siempre que cada copia conserve el archivo [LICENSE](../LICENSE).
