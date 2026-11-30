# Parte de nieve automático con n8n (Formigal-Panticosa)

![CI](https://github.com/diegolasherasGit/n8n-parte-nieve/actions/workflows/test.yml/badge.svg)

![Parte de nieve con datos reales de Open-Meteo](captura.png)

Flujo de **n8n** que cada mañana consulta la previsión de **Open-Meteo**, calcula alertas para una estación de esquí (nevada fuerte, viento que puede cerrar remontes, frío intenso) y publica el parte como **página web**, **JSON** y **aviso por correo**, con un **resumen redactado por IA** opcional. Guarda el **histórico en PostgreSQL**, con mediciones reales de la estación de **AEMET** de Formigal si hay clave, y lo muestra en una página con gráficos.

## Qué demuestra este proyecto
- **Funciona con un solo comando.** `docker compose up -d` deja n8n con el flujo publicado, la cuenta del editor creada y un servidor de correo de pruebas. Sin cuentas, claves ni pasos manuales. → [Ejecutarlo](#ejecutarlo)
- **IA integrada con cuidado.** Claude (API de Anthropic) o un modelo local y gratuito (Ollama) redacta el resumen con **salida estructurada**. El código lo **valida** antes de publicarlo: formato, coherencia con las alertas y que no invente cifras. La IA no decide las alertas, y la página **nunca la espera**. → [Resumen con IA](docs/ia.md)
- **Histórico en PostgreSQL con gráfico propio.** Cada consulta guarda los 30 días anteriores y la previsión con una sola consulta parametrizada (insertar o actualizar). El gráfico está hecho en SVG, sin librerías, y es interactivo y accesible: teclado, tabla de datos y modo oscuro. Los datos se validaron contra otras fuentes. Con clave de AEMET, los días pasados usan las **mediciones de la estación de Formigal**, y cada cifra indica si es medida o estimada; así apareció una alerta de viento real (81 km/h) que el modelo no daba. → [Cómo funciona](docs/funcionamiento.md#histórico-en-postgresql)
- **Aguanta los fallos y avisa de ellos.** Si Open-Meteo cae, se usan los datos de respaldo, avisando de su antigüedad. Si la IA o AEMET fallan, el parte sale igual. Todas las llamadas externas tienen tiempo límite. Un segundo flujo de **vigilancia** avisa por correo si una ejecución falla, y cada mañana si alguna parte lleva fallando (con `/webhook/parte-nieve-estado` para consultarlo). → [Cómo funciona](docs/funcionamiento.md#vigilancia)
- **La lógica es código con tests.** El código de los nodos vive en `src/`, tiene tests automáticos y genera el flujo de n8n; el CI comprueba que no se desincronizan. → [Pruebas](docs/pruebas.md)
- **Pruebas de extremo a extremo en cada push.** GitHub Actions levanta el proyecto desde cero y comprueba la web, el JSON, el correo y la cuenta del editor. → [Pruebas](docs/pruebas.md)
- **Secretos bien guardados.** Las contraseñas y la clave de la IA solo están en el `.env` (fuera de git) y en las credenciales cifradas de n8n; los nodos de código no las ven. → [Seguridad](docs/seguridad.md)

## Ejecutarlo
Solo hace falta Docker:
```bash
docker compose up -d
```
En unos segundos está todo listo:

| Qué | Dónde |
|---|---|
| Parte de nieve (página web) | http://localhost:5678/webhook/parte-nieve-web |
| Parte de nieve (JSON) | http://localhost:5678/webhook/parte-nieve |
| Histórico con gráfico (y en JSON) | http://localhost:5678/webhook/parte-nieve-historico-web · [JSON](http://localhost:5678/webhook/parte-nieve-historico) |
| Enviar un correo de prueba | http://localhost:5678/webhook/parte-nieve-probar-correo |
| Estado de cada parte (JSON) | http://localhost:5678/webhook/parte-nieve-estado |
| Ver los correos enviados (Mailpit) | http://localhost:8025 |
| Editor de n8n, para ver el flujo | http://localhost:5678 · usuario `demo@example.com` · contraseña `ParteNieve-demo1` |

Con el resumen con IA gratis y en local (descarga unos GB la primera vez):
```bash
IA_PROVEEDOR=ollama COMPOSE_PROFILES=ia-local docker compose up -d
```
Para pararlo: `docker compose down` (con `-v` borra también los datos de n8n).

## Cómo funciona
```
Cada dia 07:30 · Webhook JSON · Webhook web · Webhook probar correo
 └─► Configuracion ─► Open-Meteo API ─► Generar parte ─► Preparar IA ─► Generar respuesta
       ├─► Responder                                   (1.º la página contesta ya)
       ├─► Preparar histórico ─► Guardar histórico     (2.º PostgreSQL)
       └─► ¿Llamar a la IA? ─► Claude API / Ollama local ─► Validar IA ─► Preparar correo ─► Enviar correo
                                                                         (3.º la IA, y el correo con el resumen)
Webhook histórico · Webhook histórico web ─► Leer histórico (PostgreSQL) ─► Generar histórico ─► Responder
```
Los disparadores del parte comparten la misma cadena. Las alertas las calcula el código con umbrales configurables; la IA solo las explica, y lo hace después de responder. El correo se envía a las 07:30 cuando hay alertas.

![Histórico con gráfico de nieve, rachas y temperaturas](captura_historico.png)
*Histórico con mediciones de la estación de AEMET de Formigal (Fuente: AEMET). Sin clave de AEMET, los días pasados son una estimación del modelo de Open-Meteo.*

## Documentación
- [Cómo funciona](docs/funcionamiento.md): paso a paso, histórico en PostgreSQL, datos de respaldo, decisiones técnicas y estructura del código.
- [Resumen con IA](docs/ia.md): proveedores (Claude u Ollama), validación, coste y cómo se prueba.
- [Aviso por correo](docs/correo.md): cuándo se envía y cómo enviar correos de verdad (Gmail).
- [Configuración](docs/configuracion.md): todas las variables del `.env`.
- [Seguridad](docs/seguridad.md): qué cambiar antes de exponerlo fuera de local.
- [Pruebas](docs/pruebas.md): tests y prueba de extremo a extremo.

## Stack
n8n · Docker / Docker Compose · PostgreSQL · API REST (Open-Meteo, AEMET OpenData) · API de Claude y Ollama (salida estructurada) · JavaScript · SVG · GitHub Actions
