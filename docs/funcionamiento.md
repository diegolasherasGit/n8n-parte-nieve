# Cómo funciona
1. Se dispara **cada día a las 07:30** (Schedule Trigger) o **bajo demanda** por webhook.
2. Consulta la **API pública Open-Meteo** (sin clave): temperaturas, nieve y rachas de viento a 3 días.
3. Un nodo **Code (JavaScript)** genera el parte con **alertas** (umbrales [configurables](configuracion.md)):
   - Nevada fuerte: >= 10 cm
   - Viento fuerte (posible cierre de remontes): rachas >= 70 km/h
   - Frío intenso: <= -10 °C
4. **Resumen redactado con IA (opcional):** Claude (API de Anthropic) o un modelo local y gratuito (Ollama) redacta el parte en lenguaje natural con **salida estructurada**, y el código lo **valida** antes de publicarlo. Sin IA, o si algo falla, el parte sale igual, sin el resumen ([detalles](ia.md)).
5. **Siempre devuelve datos**: cada vez que la API del tiempo responde bien, el flujo guarda esa previsión como **datos de respaldo**. Si Open-Meteo falla (3 intentos, de 10 s como mucho cada uno), muestra los datos de respaldo e indica de cuándo son.
   - Solo se muestran los días de hoy en adelante: los **días ya pasados se quitan**.
   - Si los datos de respaldo tienen **más de 24 h**, la página avisa de que pueden no estar actualizados (en el JSON, `"caducado": true`).
   - Si todavía no hay datos de respaldo, responde con **HTTP 503**: la página web muestra un aviso de "parte no disponible" y el JSON devuelve `{ "error": "..." }`, en lugar de un error de n8n.
6. Cuatro salidas:
   - `GET /webhook/parte-nieve` → **JSON** (para integrarlo con otros sistemas).
   - `GET /webhook/parte-nieve-web` → **página web** con el parte (la de la captura del README).
   - **Aviso por correo** en la ejecución de las 07:30, solo si hay alertas.
   - `GET /webhook/parte-nieve-probar-correo` → envía el correo **al momento** (aunque no haya alertas, marcado como `[Prueba]`), para poder verlo sin esperar.

```
Cada dia 07:30 · Webhook JSON · Webhook web · Webhook probar correo
 └─► Configuracion ─► Open-Meteo API ─► Generar parte ─► Preparar IA ─► Generar respuesta
       ├─► Responder                                   (1.º la página contesta ya)
       └─► ¿Llamar a la IA? ─► Claude API / Ollama local ─► Validar IA ─► Preparar correo ─► Enviar correo
                                                                         (2.º la IA, y el correo con el resumen)
```
Todos los disparadores comparten la misma cadena. La página **no espera a la IA**: *Responder* va antes y la IA trabaja después ([detalles](ia.md)). *Preparar correo* solo deja pasar la ejecución de las 07:30 con alertas o el webhook de prueba: visitar la web o el JSON nunca envía correos. *Responder* envía JSON o HTML según el webhook que se llamó; en la ejecución de las 07:30 no hay nadie esperando y no hace nada (sirve para refrescar los datos de respaldo).

## Qué arranca `docker compose up -d`
- **mailpit**: servidor de correo de pruebas. Recibe los correos del flujo y los muestra en http://localhost:8025, sin entregarlos a nadie.
- **n8n-init**: se ejecuta antes de n8n en cada arranque (`docker/init.sh`). Crea las credenciales (SMTP, Anthropic, PostgreSQL y AEMET), importa `workflow_vigilancia.json` y `workflow_parte_nieve.json` y los publica. Los flujos tienen un id fijo, así que en cada arranque se actualizan en lugar de duplicarse.
- **postgres**: base de datos del histórico (tabla `dia_meteo`).
- **postgres-esquema**: aplica `docker/postgres/esquema.sql` en cada arranque. Es idempotente: crea la tabla si no existe y aplica las migraciones, así que sirve igual para una instalación nueva que para actualizar una existente. No abre ningún puerto fuera de Docker; para consultarla: `docker compose exec postgres psql -U parte_nieve parte_nieve`.
- **n8n**: arranca con la cuenta del editor ya creada (`N8N_INSTANCE_OWNER_*`) y el flujo publicado.
- **ollama** y **ollama-modelo** (solo con el perfil `ia-local`): el modelo de IA local y la descarga del modelo la primera vez.

## Histórico en PostgreSQL
La consulta a Open-Meteo pide también los **30 días anteriores** (`past_days=30`). El parte solo muestra de hoy en adelante; todos los días, pasados ("estimado") y previstos, se guardan en la tabla `dia_meteo` con sus alertas. Si un día ya existe se actualiza: un día previsto pasa a "estimado" cuando ya ha pasado. El tipo "medido" está reservado para datos de una estación meteorológica (AEMET).

- El guardado va **después de responder**: no hace esperar a nadie, y si la base de datos falla, el parte ya ha salido.
- Solo se guarda con datos en directo, nunca con los de respaldo.
- La consulta es **parametrizada**: los valores van como parámetros (`$1`, `$2`), nunca pegados al SQL, e inserta o actualiza todos los días en una sola sentencia (`jsonb_to_recordset` + `ON CONFLICT`).
- Los días pasados son una **estimación del modelo** de Open-Meteo, no mediciones: la página y el JSON lo indican.

### Validación de los datos
Se comprobó que el flujo guarda y muestra los datos sin errores: los 33 días × 4 valores coinciden con la respuesta de Open-Meteo, las alertas recalculadas coinciden y el JSON, la página y el parte cuadran con la base de datos. Pero, comparando los días pasados con **otra fuente**, el reanálisis ERA5 (archivo de Open-Meteo), del 31 de octubre al 24 de noviembre de 2026:

| | Este histórico (modelo de previsión) | ERA5 (reanálisis) |
|---|---|---|
| Temperaturas | diferencia media de 1 °C | |
| Nieve acumulada | 4,6 cm | 20,8 cm |
| Racha máxima | 58,7 km/h | 85,7 km/h (habría sido alerta) |

Los dos son modelos y en montaña discrepan sobre todo en nieve y viento. Por eso, sin mediciones, los días pasados se presentan como **estimación**.

Con las **mediciones reales** de la estación de AEMET de Formigal (9445L, 1800 m) se pudo comprobar:
- **Temperaturas:** los dos modelos aciertan bastante, con ~1 °C de error medio.
- **Viento:** el 18 de noviembre la estación midió una racha de **81 km/h, que es alerta de viento**, y el modelo de previsión había dado 58,7 km/h. Con mediciones, el histórico la recoge.
- **Nieve:** la estación no la mide. Mide la precipitación (268,7 mm en 28 días), pero con máximas de entre 5 y 11 °C esos días no se puede saber cuánta fue nieve.

## Mediciones de AEMET (opcional)
Con una clave gratuita de AEMET OpenData en el `.env` (`AEMET_API_KEY=...`, se pide en https://opendata.aemet.es/centrodedescargas/altaUsuario), el flujo pide a la estación los últimos 31 días y los días medidos pasan a tipo **medido**:
- **Temperaturas y precipitación:** de la estación.
- **Racha:** de la estación cuando ese día la midió (AEMET la da en m/s; se pasa a km/h). Si no la midió, la del modelo. La estación de Formigal estuvo sin datos de viento hasta el 16 de noviembre de 2026.
- **Nieve:** siempre del modelo.
- **Fuente de cada valor:** queda guardada en la columna `fuentes`. La página la muestra en cada tarjeta ("medida 12 de 30 días") y en la tabla, y cita "Fuente: AEMET".
- **Alertas:** se recalculan con los valores medidos, y los datos del modelo **nunca sobrescriben** un día medido.
- **Cuándo se pide:** después de responder y de guardar el modelo, con 60 s de tiempo límite y 3 intentos. Se pide cada 6 h si la última vez salió bien, o a los 30 minutos si falló. AEMET publica los datos diarios con unos 3 días de retraso, así que los últimos días siguen siendo estimación.
- **Detalles de la API:** responde en dos pasos (primero da una dirección y luego los datos). Los datos llegan como texto (`text/plain`), con coma decimal y "Ip" para la precipitación inapreciable.
- **La clave**, como las demás, solo la tiene la credencial de n8n que crea `n8n-init`.

Se consulta en dos direcciones:
- `GET /webhook/parte-nieve-historico` → **JSON**: los días, un resumen (nieve acumulada, racha máxima, temperatura más baja, días con alerta) y los umbrales.
- `GET /webhook/parte-nieve-historico-web` → **página** con cuatro cifras clave y tres gráficos pequeños con el mismo eje de fechas: nieve (barras), racha máxima y temperaturas mínima y máxima (líneas). Cada gráfico tiene su escala y su umbral de alerta (nunca dos escalas en un mismo gráfico). La previsión va sombreada y los días con alerta llevan un icono ▲, no solo color.
  - Al pasar el ratón, o con las flechas del teclado, una línea vertical y un recuadro muestran todos los datos de ese día.
  - Debajo hay una tabla con todos los datos, y la página tiene modo oscuro.
  - El gráfico se genera en el propio flujo (`src/generar_historico.js`), en SVG y sin librerías. Los colores están validados para daltonismo, en claro y en oscuro.

La lectura (`Leer histórico`) devuelve todos los días en **una sola fila** (`json_agg`), para no depender de cuántas filas haya, con las fechas como texto para evitar conversiones de zona horaria. Si la base de datos no responde, la página muestra un aviso y responde 503.

## Vigilancia
[![El flujo de vigilancia en el editor de n8n](img/flujo_vigilancia.png)](img/flujo_vigilancia.png?raw=true)

Hay un segundo flujo, **Vigilancia del parte de nieve** (`workflow_vigilancia.json`), para que ningún fallo pase desapercibido:
- **Cuando una ejecución del parte falla de verdad**, por ejemplo porque no se puede enviar el correo de las 07:30 o porque una variable de configuración está mal, n8n lanza la vigilancia (`settings.errorWorkflow`). Esta manda un correo "[Fallo]" con el nodo que falló, el error y el enlace a la ejecución.
- **Cada día a las 08:00**, después del parte de las 07:30, consulta `/webhook/parte-nieve-estado`. Si alguna parte está fallando, manda un correo "[Aviso]" con los problemas. Si todo va bien, no manda nada.

El estado lo apunta cada nodo en la memoria del flujo (`anotarEstado`, en `src/comun.js`): si la última vez fue bien o mal, y por qué. Se vigilan Open-Meteo, la base de datos, la IA y AEMET; por ejemplo, el 401 de AEMET se explica como "puede haber caducado la clave" y el 429 como "limita las peticiones". Las partes sin clave salen como "desactivado".

La vigilancia **no usa la configuración del parte** (`configuracion.js`), sino solo lo necesario para avisar (`config_avisos.js`). Así, si la configuración del parte está mal, puede avisar de ello en lugar de fallar por lo mismo; se descubrió probándolo con un umbral no numérico. Lo que no puede hacer es avisar por correo si el que falla es el propio servidor de correo: eso queda en *Executions*.

## Control de calidad de datos
Antes de usar la respuesta de la API se valida: series completas, misma longitud y valores plausibles (p. ej. temperatura entre -50 y 45 °C). Si algo no cuadra, el flujo no lo usa y recurre a los datos de respaldo, indicándolo en la página.

## Nota sobre los datos de respaldo
Se guardan en el *static data* del flujo, que n8n solo conserva en las ejecuciones del flujo **publicado** (webhooks de producción y ejecución diaria), no en las de prueba manual (*Execute workflow*).

## Decisiones técnicas
- **El código de los nodos vive en `src/`, no solo dentro de n8n.** Así se versiona como código normal, los cambios se ven en los diffs y la lógica se prueba con `node --test` sin levantar n8n. `build_workflow.js` genera el flujo a partir de `src/`, y el CI falla si el JSON exportado no coincide con el código. Lo que comparten varios nodos (reglas de alerta, fechas, escapar HTML) está una sola vez, en `src/comun.js`, que se añade delante de cada nodo; un test impide que se vuelva a copiar.
- **Una sola cadena para todos los disparadores.** La ejecución diaria y los webhooks comparten la llamada a la API y la lógica de alertas; solo cambia la salida (*Responder* o *Preparar correo*). No hay dos copias de la lógica que puedan desincronizarse.
- **Ante un fallo, responder con lo que se sabe.** Reintentos con tiempo límite (si la API se cuelga, se responde en unos 35 s y no en 15 min), validación de los datos de la API, datos de respaldo que avisan cuando tienen más de 24 h y un 503 explícito cuando no hay nada. La respuesta siempre indica de dónde salen los datos.
- **Configuración por variables de entorno, con valores por defecto.** El mismo flujo sirve para otra estación u otros umbrales sin tocarlo, y no hay que configurar nada para probarlo.
- **Arranque reproducible y sin pasos manuales.** Versión de n8n fijada, flujo con id fijo que `n8n-init` importa y publica en cada arranque (sin duplicarlo) y Mailpit para probar el correo sin cuentas reales. La prueba de extremo a extremo lo comprueba en cada push.
- **La IA redacta, el sistema decide, y la página no la espera.** Las alertas y las cifras las calcula el código; el modelo solo las explica, y lo hace después de responder. Su respuesta tiene un formato fijo (salida estructurada) y se valida en código (formato, coherencia con las alertas y que no invente cifras) antes de publicarla. Si no pasa, el parte sale igual sin el resumen.
- **Los secretos, fuera del repositorio y del flujo.** La contraseña del correo y la clave de la API de Anthropic solo están en el `.env` (ignorado por git) y en `n8n-init`, que crea las credenciales cifradas; el servicio `n8n` no las recibe. El webhook que envía correos sin contraseña viene desactivado por defecto en el código.

## Estructura
```
src/comun.js            funciones comunes (reglas de alerta, fechas, escapar HTML): build_workflow.js las pone delante de cada nodo Code
src/configuracion.js    lee la configuración de variables de entorno (nodo Code)
src/generar_parte.js    lógica de alertas (nodo Code)
src/generar_respuesta.js  respuesta JSON y página web del parte (nodo Code)
src/preparar_correo.js  aviso por correo cuando hay alertas (nodo Code)
src/preparar_ia.js      petición a la IA (Claude u Ollama) con salida estructurada y caché (nodo Code)
src/validar_ia.js       validación de la respuesta de la IA (nodo Code)
src/preparar_historico.js  días que se guardan en PostgreSQL (nodo Code)
src/preparar_aemet.js      decide si pedir las mediciones de AEMET y prepara la petición (nodo Code)
src/combinar_aemet.js      une las mediciones de AEMET con el modelo (nodo Code)
src/generar_estado.js      estado de cada parte, para /webhook/parte-nieve-estado (nodo Code)
src/config_avisos.js       a quién avisar, sin depender de la configuración del parte (vigilancia)
src/aviso_fallo.js         correo cuando una ejecución del parte falla (vigilancia)
src/aviso_estado.js        correo diario si alguna parte está fallando (vigilancia)
src/generar_historico.js   página con gráfico (SVG) y JSON del histórico (nodo Code)
docker/postgres/esquema.sql  tabla dia_meteo y migraciones (se aplica en cada arranque)
tests/*.test.js         tests (node:test), un archivo por tema
tests/ayuda.js          simulador de nodos Code y datos de ejemplo para los tests
tests/e2e.sh            prueba de extremo a extremo con docker compose
build_workflow.js       genera los dos flujos (parte y vigilancia) desde src/
workflow_parte_nieve.json   flujo del parte (lo importa n8n-init)
workflow_vigilancia.json    flujo de vigilancia (lo importa n8n-init)
docker-compose.yml      n8n + Mailpit + n8n-init, todo con un comando (+ Ollama, opcional)
docker/init.sh          credenciales (SMTP y Anthropic), importa y publica el flujo al arrancar
.env.example            plantilla del .env (todo opcional)
package.json            comandos: npm test, npm run build, npm start, npm run e2e (sin dependencias)
LICENSE                 licencia MIT
docs/                   esta documentación
```
Si cambias el código de `src/`, regenera el flujo y reinicia: `node build_workflow.js && docker compose up -d` (`n8n-init` importa la versión nueva).

## Ampliaciones posibles
- Enviar la alerta también por **Telegram**.
- Guardar el histórico en **PostgreSQL/MySQL**.

[← Volver al README](../README.md)
