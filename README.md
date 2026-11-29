# Parte de nieve automático con n8n (Formigal-Panticosa)

![CI](https://github.com/diegolasherasGit/n8n-parte-nieve/actions/workflows/test.yml/badge.svg)

![Parte de nieve con datos reales de Open-Meteo](captura.png)

Proyecto de **automatización con n8n + API REST + Docker**: genera cada día un parte de nieve con alertas operativas para una estación de esquí.

## Qué hace
1. Se dispara **cada día a las 07:30** (Schedule Trigger) o **bajo demanda** por webhook.
2. Consulta la **API pública Open-Meteo** (sin clave): temperaturas, nieve y rachas de viento a 3 días.
3. Un nodo **Code (JavaScript)** genera el parte con **alertas** (umbrales [configurables](#configuración)):
   - Nevada fuerte: >= 10 cm
   - Viento fuerte (posible cierre de remontes): rachas >= 70 km/h
   - Frío intenso: <= -10 °C
4. **Resumen redactado con IA (opcional):** si hay clave de la API de Anthropic, Claude redacta el parte en lenguaje natural con **salida estructurada**, y el código lo **valida** antes de publicarlo. Si no hay clave o algo falla, el parte sale igual, sin el resumen ([detalles](#resumen-con-ia)).
5. **Siempre devuelve datos**: cada vez que la API del tiempo responde bien, el flujo guarda esa previsión como **datos de respaldo**. Si Open-Meteo falla (3 intentos, de 10 s como mucho cada uno), muestra los datos de respaldo e indica de cuándo son.
   - Solo se muestran los días de hoy en adelante: los **días ya pasados se quitan**.
   - Si los datos de respaldo tienen **más de 24 h**, la página avisa de que pueden no estar actualizados (en el JSON, `"caducado": true`).
   - Si todavía no hay datos de respaldo, responde con **HTTP 503**: la página web muestra un aviso de "parte no disponible" y el JSON devuelve `{ "error": "..." }`, en lugar de un error de n8n.
6. Cuatro salidas:
   - `GET /webhook/parte-nieve` → **JSON** (para integrarlo con otros sistemas).
   - `GET /webhook/parte-nieve-web` → **página web** con el parte (la de la imagen).
   - **Aviso por correo** en la ejecución de las 07:30, solo si hay alertas.
   - `GET /webhook/parte-nieve-probar-correo` → envía el correo **al momento** (aunque no haya alertas, marcado como `[Prueba]`), para poder verlo sin esperar.

```
Cada dia 07:30 ─────────┐
Webhook JSON ───────────┤
Webhook web ────────────┼─► Configuracion ─► Open-Meteo API ─► Generar parte ─► Preparar IA ─► ¿Llamar a Claude?
Webhook probar correo ──┘                                                                       sí │        │ no
                                                                                        Claude API ─► Validar IA
                                                                                                          │
                                                        ┌─► Preparar correo ─► Enviar correo              │
                                      Generar respuesta ┤                                     ◄───────────┘
                                                        └─► Responder
```
Todos los disparadores comparten la misma cadena. *Preparar correo* solo deja pasar la ejecución de las 07:30 con alertas o el webhook de prueba: visitar la web o el JSON nunca envía correos. *Responder* envía JSON o HTML según el webhook que se llamó; en la ejecución de las 07:30 no hay nadie esperando y no hace nada (sirve para refrescar los datos de respaldo).

## Ejecutarlo
Solo hace falta Docker. Sin cuentas, sin claves y sin pasos manuales:
```bash
docker compose up -d
```
En unos segundos está todo listo:

| Qué | Dónde |
|---|---|
| Parte de nieve (página web) | http://localhost:5678/webhook/parte-nieve-web |
| Parte de nieve (JSON) | http://localhost:5678/webhook/parte-nieve |
| Enviar un correo de prueba | http://localhost:5678/webhook/parte-nieve-probar-correo |
| Ver los correos enviados (Mailpit) | http://localhost:8025 |
| Editor de n8n, para ver el flujo | http://localhost:5678 · usuario `demo@example.com` · contraseña `ParteNieve-demo1` |

Qué hace `docker compose up -d` (`docker-compose.yml`):
- **mailpit**: servidor de correo de pruebas. Recibe los correos del flujo y los muestra en una web, sin entregarlos a nadie.
- **n8n-init**: se ejecuta antes de n8n en cada arranque (`docker/init.sh`). Crea la credencial SMTP, importa `workflow_parte_nieve.json` y lo publica. El flujo tiene un id fijo, así que en cada arranque se actualiza en lugar de duplicarse.
- **n8n**: arranca con la cuenta del editor ya creada (`N8N_INSTANCE_OWNER_*`) y el flujo publicado.

Para pararlo: `docker compose down` (con `-v` borra también los datos de n8n).

## Decisiones técnicas
- **El código de los nodos vive en `src/`, no solo dentro de n8n.** Así se versiona como código normal, los cambios se ven en los diffs y la lógica se prueba con `node --test` sin levantar n8n. `build_workflow.js` genera el flujo a partir de `src/`, y el CI falla si el JSON exportado no coincide con el código.
- **Una sola cadena para todos los disparadores.** La ejecución diaria y los webhooks comparten la llamada a la API y la lógica de alertas; solo cambia la salida (*Responder* o *Preparar correo*). No hay dos copias de la lógica que puedan desincronizarse.
- **Ante un fallo, responder con lo que se sabe.** Reintentos con tiempo límite (si la API se cuelga, se responde en unos 35 s y no en 15 min), validación de los datos de la API, datos de respaldo que avisan cuando tienen más de 24 h y un 503 explícito cuando no hay nada. La respuesta siempre indica de dónde salen los datos.
- **Configuración por variables de entorno, con valores por defecto.** El mismo flujo sirve para otra estación u otros umbrales sin tocarlo, y no hay que configurar nada para probarlo.
- **Arranque reproducible y sin pasos manuales.** Versión de n8n fijada, flujo con id fijo que `n8n-init` importa y publica en cada arranque (sin duplicarlo) y Mailpit para probar el correo sin cuentas reales. La prueba de extremo a extremo lo comprueba en cada push.
- **La IA redacta, el sistema decide.** Las alertas y las cifras las calcula el código; el modelo solo las explica. Su respuesta tiene un formato fijo (salida estructurada) y se valida en código (formato, coherencia con las alertas y que no invente cifras) antes de publicarla. Si no pasa, el parte sale igual sin el resumen.
- **Los secretos, fuera del repositorio y del flujo.** La contraseña del correo y la clave de la API de Anthropic solo están en el `.env` (ignorado por git) y en `n8n-init`, que crea las credenciales cifradas; el servicio `n8n` no las recibe. El webhook que envía correos sin contraseña viene desactivado por defecto en el código.

## Configuración
Todo tiene un valor por defecto. Para cambiar algo, copia `.env.example` como `.env`, cambia lo que quieras y vuelve a lanzar `docker compose up -d`. El `.env` no se sube a git.

| Variable | Por defecto | Qué es |
|---|---|---|
| `ESTACION` | `Formigal-Panticosa` | Nombre que aparece en el parte |
| `LATITUD`, `LONGITUD` | `42.7656`, `-0.3694` | Punto de la previsión |
| `ALTITUD` | `1800` | Altitud en metros para la previsión |
| `UMBRAL_NIEVE_CM` | `10` | Alerta de nevada si nieve >= valor |
| `UMBRAL_RACHA_KMH` | `70` | Alerta de viento si rachas >= valor |
| `UMBRAL_FRIO_C` | `-10` | Alerta de frío si mínima <= valor |
| `CORREO_DESTINO` | `operaciones@example.com` | A quién se envía el aviso |
| `CORREO_REMITENTE` | `Parte de nieve <avisos@example.com>` | Quién lo envía |
| `PERMITIR_PRUEBA_CORREO` | `true` | Activa el webhook "probar correo" (ver [seguridad](#seguridad)) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SSL`, `SMTP_USER`, `SMTP_PASSWORD` | Mailpit (`mailpit`, `1025`, `false`) | Servidor de correo ([enviar de verdad](#enviar-correos-de-verdad)) |
| `ANTHROPIC_API_KEY` | (vacía) | Activa el [resumen con IA](#resumen-con-ia) |
| `IA_MODELO` | `claude-opus-5-5` | Modelo de Claude que redacta el resumen |
| `N8N_USUARIO`, `N8N_CONTRASENA_HASH` | `demo@example.com`, hash de `ParteNieve-demo1` | Cuenta del editor de n8n |

El nodo *Configuracion* lee las variables del parte con `$env`, por eso el compose incluye `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`. Si una tiene un valor que no es un número, el flujo falla con un mensaje que lo indica. Si cambias las coordenadas, los datos de respaldo del punto anterior no se usan.

La versión de n8n está fijada en `docker-compose.yml` (`2.49.7`); para actualizar, cámbiala ahí.

## Aviso por correo
Cuando la ejecución de las 07:30 encuentra alertas, se envía un correo con las alertas de cada día y la previsión completa (si se usan datos de respaldo, también lo indica). Sin alertas no se envía nada.

Para verlo sin esperar, abre http://localhost:5678/webhook/parte-nieve-probar-correo y después http://localhost:8025.

![Aviso por correo con una alerta de viento](captura_correo.png)
*Ejemplo: correo enviado con el webhook de prueba, con la previsión real de Open-Meteo y el umbral de viento bajado a 40 km/h para forzar una alerta. Recibido en el servidor de correo de pruebas (Mailpit).*

### Enviar correos de verdad
Pon los datos de tu servidor de correo en el `.env` y vuelve a lanzar `docker compose up -d`; `n8n-init` actualiza la credencial. Con **Gmail**:
```
CORREO_DESTINO=tu.direccion@gmail.com
CORREO_REMITENTE=tu.direccion@gmail.com
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SSL=true
SMTP_USER=tu.direccion@gmail.com
SMTP_PASSWORD=la contraseña de aplicación
```
La contraseña tiene que ser una **contraseña de aplicación** (cuenta de Google → Seguridad → Verificación en 2 pasos → Contraseñas de aplicaciones), no la normal.

## Resumen con IA
Con una clave de la API de Anthropic en el `.env` (`ANTHROPIC_API_KEY=...`, y `docker compose up -d`), el parte incluye un resumen redactado por Claude: titular, 2 o 3 frases, recomendaciones y un nivel (tranquilo / precaución / peligro). Sale en la página web, en el JSON (campo `ia`) y en el correo.

Cómo está hecho:
- **Preparar IA** (`src/preparar_ia.js`) envía a Claude solo los datos ya calculados, con las alertas que ha decidido el sistema, y pide una **salida estructurada** (`output_config.format` con un esquema JSON). Si los datos no han cambiado desde la última vez, reutiliza el texto guardado: no hay coste ni espera.
- **Claude API** es un nodo HTTP con una credencial de n8n. La clave solo la tiene esa credencial: los nodos de código solo saben si hay clave (`IA_ACTIVA`).
- **Validar IA** (`src/validar_ia.js`) no se fía de la respuesta. Comprueba:
  - el formato y las longitudes;
  - que el nivel cuadre con las alertas;
  - que **cada cifra del texto esté en los datos**.

  Si algo falla, el parte se publica sin el resumen e indica el motivo: sin clave, clave no válida, API caída o lenta (más de 30 s), modelo que rechaza la petición, respuesta cortada, formato incorrecto o cifras inventadas.

Qué está probado y qué no:
- **Probado:**
  - Tests con respuestas simuladas de la API: la correcta y cada uno de los fallos anteriores.
  - En n8n, el caso sin clave.
  - Una llamada real a la API con una clave falsa: la API responde `401 authentication_error`, lo que confirma que n8n llega a Anthropic y manda la clave en la cabecera correcta, y el parte sale sin resumen.
  - La API colgada: la página responde en unos 30 s con el parte completo.
- **No probado:** la redacción real del modelo, porque requiere una clave con crédito (la API se paga por uso). Con una clave, `docker compose up -d && bash tests/e2e.sh` lo comprueba.

## Seguridad
Este `docker-compose.yml` está pensado para probar el proyecto en local. Antes de dejar n8n accesible desde fuera:
- **Cambia la cuenta del editor.** La de demo (`demo@example.com` / `ParteNieve-demo1`) es pública. En el `.env`, pon `N8N_USUARIO` y en `N8N_CONTRASENA_HASH` tu contraseña cifrada con bcrypt (entre comillas simples), que puedes generar así:
  ```bash
  docker run --rm --entrypoint node docker.n8n.io/n8nio/n8n:2.49.7 -e "console.log(require('/usr/local/lib/node_modules/n8n/node_modules/bcryptjs').hashSync(process.argv[1], 10))" 'TuContraseña'
  ```
- **La cuenta del editor se gestiona solo desde el `.env`.** n8n la vuelve a aplicar en cada arranque, así que si cambias la contraseña desde el editor, se pierde al reiniciar.
- **Desactiva el webhook de prueba** (`PERMITIR_PRUEBA_CORREO=false`): no pide contraseña, así que cualquiera podría hacer que se envíen correos.
- **Sirve n8n por HTTPS** y quita `N8N_SECURE_COOKIE=false`.

Lo que ya está resuelto: la contraseña del correo solo está en el `.env` (fuera de git) y en el servicio `n8n-init`, que la guarda cifrada en n8n; el servicio `n8n` no la recibe como variable de entorno, así que los nodos *Code* (que pueden leer `$env`) no tienen acceso a ella.

## Control de calidad de datos
Antes de usar la respuesta de la API se valida: series completas, misma longitud y valores plausibles (p. ej. temperatura entre -50 y 45 °C). Si algo no cuadra, el flujo no lo usa y recurre a los datos de respaldo, indicándolo en la página.

## Nota sobre los datos de respaldo
Se guardan en el *static data* del flujo, que n8n solo conserva en las ejecuciones del flujo **publicado** (webhooks de producción y ejecución diaria), no en las de prueba manual (*Execute workflow*).

## Tests
El código de todos los nodos tiene tests automáticos (`tests/parte.test.js`, sin dependencias): alertas y sus valores límite, configuración, datos de respaldo (caducidad, días pasados, coordenadas), resumen con IA (petición, validación y cada caso de fallo), página web, correo y la estructura del flujo exportado.
```bash
node --test
```
Se ejecutan también en **GitHub Actions** en cada push (`.github/workflows/test.yml`), que además comprueba que el workflow exportado está sincronizado con el código de `src/`.

Además hay una **prueba de extremo a extremo** (`tests/e2e.sh`): con el proyecto levantado, comprueba la web, el JSON, que visitarlos no envía correos, que el webhook de prueba envía uno y llega a Mailpit, y la cuenta del editor. En GitHub Actions se ejecuta tras un `docker compose up -d` desde cero, sin `.env`; en local:
```bash
docker compose up -d && bash tests/e2e.sh
```

## Estructura
```
src/configuracion.js    lee la configuración de variables de entorno (nodo Code)
src/generar_parte.js    lógica de alertas (nodo Code)
src/generar_respuesta.js  respuesta JSON y página web del parte (nodo Code)
src/preparar_correo.js  aviso por correo cuando hay alertas (nodo Code)
src/preparar_ia.js      petición a Claude con salida estructurada y caché (nodo Code)
src/validar_ia.js       validación de la respuesta de Claude (nodo Code)
tests/parte.test.js     tests (node:test)
tests/e2e.sh            prueba de extremo a extremo con docker compose
build_workflow.js       genera workflow_parte_nieve.json desde src/
workflow_parte_nieve.json   flujo para importar en n8n
docker-compose.yml      n8n + Mailpit + n8n-init, todo con un comando
docker/init.sh          credenciales (SMTP y Anthropic), importa y publica el flujo al arrancar
.env.example            plantilla del .env (todo opcional)
```
Si cambias el código de `src/`, regenera el flujo y reinicia: `node build_workflow.js && docker compose up -d` (`n8n-init` importa la versión nueva).

## Ampliaciones posibles
- Enviar la alerta también por **Telegram**.
- Guardar el histórico en **PostgreSQL/MySQL**.

## Stack
n8n · Docker / Docker Compose · API REST (Open-Meteo) · API de Claude (salida estructurada) · JavaScript · GitHub Actions
