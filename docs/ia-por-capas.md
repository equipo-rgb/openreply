# La IA por capas

Quién decide qué en una conversación, y por qué cuesta poco.

| Capa | Qué hace | Qué cuesta |
| --- | --- | --- |
| Reglas | Palabras clave, botones, enlaces, límites, «baja», horario | Nada |
| Jev (opcional) | Lee cada mensaje y elige: un camino, una persona, silencio o «hacen falta palabras» | Unas milésimas de céntimo |
| Claude | Escribe lo que hay que escribir | Uno o dos céntimos por respuesta como mucho |

## Qué se le pregunta a Jev

Cinco preguntas cerradas en una sola llamada (`lib/ai/jev.ts`):

1. **Qué toca hacer**: uno de los caminos de la caja, seguir conversando, una persona o callar.
2. **Si pregunta algo** que haya que contestar.
3. **Si cuenta algo suyo.** A quien cuenta su caso no se le manda un enlace a secas.
4. **Si intenta engañar** a la cuenta para que se salte sus normas.
5. **Cuánto le interesa** lo que se ofrece: poco, medio o mucho.

No se le manda ni el nombre de usuario, ni correos, ni teléfonos, y se pide una vía que no guarde lo
que lee.

## Cuándo decide sola

Las reglas están en código, no en la IA (`settle`, en `lib/ai/decide.ts`):

- Callar o pasar a una persona: a partir del 90 % de seguridad.
- Mandar por un camino: a partir del 85 %, y solo si ni pregunta ni cuenta nada.
- Con el gasto del día agotado: a partir del 70 %, porque la alternativa es dejarlo todo a una persona.
- Si intenta engañar, nunca elige camino.

En cualquier otro caso, si Jev falla o si se niega a contestar, decide Claude como si Jev no
existiera. Los avisos, las aprobaciones y los límites por persona son los mismos con y sin Jev.

**Pendiente de medir.** Estos porcentajes están puestos altos a propósito. Se ajustan comparando lo
que elige Jev con lo que decidió Claude en las mismas conversaciones.

## Qué sabe la IA y dónde se guarda

No hace falta una base de datos aparte para el conocimiento: lo que la IA sabe de una cuenta cabe en
unas dos páginas y va entero en cada llamada. Claude lo guarda durante una hora, así que se paga
completo una vez y casi nada las siguientes. Haría falta otra cosa a partir de unas cuarenta páginas.

De cada persona se guardan cuatro cosas distintas, y no conviene mezclarlas:

- **Camino**: qué busca. Uno por conversación.
- **Interés**: alto, medio o bajo, con el porqué.
- **Etiquetas**: temas. Las pone la IA solo de tu lista.
- **Datos**: a qué se dedica, qué ha probado. Los que pidas en la caja.
