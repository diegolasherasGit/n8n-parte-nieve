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
4. **Siempre devuelve datos**: cada vez que la API responde bien, el flujo guarda esa previsión como **datos de respaldo**. Si la API falla (tras 3 reintentos), muestra los datos de respaldo e indica de cuándo son.
   - Solo se muestran los días de hoy en adelante: los **días ya pasados se quitan**.
   - Si los datos de respaldo tienen **más de 24 h**, la página avisa de que pueden no estar actualizados (en el JSON, `"caducado": true`).
   - Si todavía no hay datos de respaldo, responde con **HTTP 503**: la página web muestra un aviso de "parte no disponible" y el JSON devuelve `{ "error": "..." }`, en lugar de un error de n8n.
5. Dos salidas:
   - `GET /webhook/parte-nieve` → **JSON** (para integrarlo con otros sistemas).
   - `GET /webhook/parte-nieve-web` → **página web** con el parte (la de la imagen).

```
Cada dia 07:30 ──┐
Webhook JSON ────┼─► Configuracion ─► Open-Meteo API ─► Generar parte ─► Generar respuesta ─► Responder
Webhook web ─────┘
```
Los tres disparadores comparten la misma cadena. *Responder* envía JSON o HTML según el webhook que se llamó; en la ejecución de las 07:30 no hay nadie esperando y no hace nada (sirve para refrescar los datos de respaldo).

## Ejecutarlo
```bash
docker compose up -d        # n8n en http://localhost:5678
```
1. Crea el usuario local de n8n.
2. Menú ... → *Import from file* → `workflow_parte_nieve.json`.
3. Publica el flujo (*Publish*) para que funcionen los webhooks y la ejecución diaria.
4. Abre http://localhost:5678/webhook/parte-nieve-web

> Los webhooks llevan un `webhookId` fijo para que n8n conserve los *Path* al importar. Si aun así ves un código en lugar de `parte-nieve` / `parte-nieve-web`, vuelve a escribirlo en el nodo y guarda.

## Configuración
Se cambia en `docker-compose.yml` (luego `docker compose up -d` para aplicarla). No hace falta tocar el flujo.

| Variable | Por defecto | Qué es |
|---|---|---|
| `ESTACION` | `Formigal-Panticosa` | Nombre que aparece en el parte |
| `LATITUD`, `LONGITUD` | `42.7656`, `-0.3694` | Punto de la previsión |
| `ALTITUD` | `1800` | Altitud en metros para la previsión |
| `UMBRAL_NIEVE_CM` | `10` | Alerta de nevada si nieve >= valor |
| `UMBRAL_RACHA_KMH` | `70` | Alerta de viento si rachas >= valor |
| `UMBRAL_FRIO_C` | `-10` | Alerta de frío si mínima <= valor |

El nodo *Configuracion* las lee con `$env`, por eso el compose incluye `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`. Si falta una variable se usa el valor por defecto; si tiene un valor que no es un número, el flujo falla con un mensaje que lo indica. Si cambias las coordenadas, los datos de respaldo del punto anterior no se usan.

La versión de n8n está fijada en `docker-compose.yml` (`2.49.7`); para actualizar, cámbiala ahí.

## Control de calidad de datos
Antes de usar la respuesta de la API se valida: series completas, misma longitud y valores plausibles (p. ej. temperatura entre -50 y 45 °C). Si algo no cuadra, el flujo no lo usa y recurre a los datos de respaldo, indicándolo en la página.

## Nota sobre los datos de respaldo
Se guardan en el *static data* del flujo, que n8n solo conserva en las ejecuciones del flujo **publicado** (webhooks de producción y ejecución diaria), no en las de prueba manual (*Execute workflow*).

## Tests
La lógica de las alertas (incluidos los valores límite) tiene tests automáticos, sin dependencias:
```bash
node --test
```
Se ejecutan también en **GitHub Actions** en cada push (`.github/workflows/test.yml`), que además comprueba que el workflow exportado está sincronizado con el código de `src/`.

## Estructura
```
src/configuracion.js    lee la configuración de variables de entorno (nodo Code)
src/generar_parte.js    lógica de alertas (nodo Code)
src/generar_respuesta.js  respuesta JSON y página web del parte (nodo Code)
tests/parte.test.js     tests (node:test)
build_workflow.js       genera workflow_parte_nieve.json desde src/
workflow_parte_nieve.json   flujo para importar en n8n
docker-compose.yml      n8n en local
```
Si cambias el código de `src/`, regenera el flujo con `node build_workflow.js` y vuelve a importarlo.

## Ampliaciones posibles
- Enviar la alerta por **Telegram o correo** al responsable de operaciones.
- Nodo de **IA (LLM)** que redacte el parte en lenguaje natural.
- Guardar el histórico en **PostgreSQL/MySQL**.

## Stack
n8n · Docker / Docker Compose · API REST (Open-Meteo) · JavaScript · GitHub Actions
