# Parte de nieve automático con n8n (Formigal-Panticosa)

![CI](https://github.com/diegolasherasGit/n8n-parte-nieve/actions/workflows/test.yml/badge.svg)

[![Parte de nieve con datos reales de Open-Meteo](docs/img/parte.png)](docs/img/parte.png?raw=true)

Flujo de **n8n** que cada mañana consulta la previsión de **Open-Meteo**, calcula las alertas de una estación de esquí (nevada fuerte, viento que puede cerrar remontes, frío intenso) y publica el parte como **página web**, **JSON** y **aviso por correo**.

Y además: un resumen redactado con **IA** (opcional), un **histórico en PostgreSQL** con gráfico y mediciones reales de **AEMET**, y un flujo de **vigilancia** que avisa si algo falla.

## Qué demuestra este proyecto
- **Funciona con un solo comando**, sin cuentas ni pasos manuales. → [Ejecutarlo](#ejecutarlo)
- **IA con salida estructurada y validada en código:** la IA solo explica las alertas, no las decide, y la página nunca la espera. → [Resumen con IA](docs/ia.md)
- **Datos validados:** cada cifra indica si es medida (AEMET) o estimada por el modelo. → [Histórico](docs/funcionamiento.md#histórico-en-postgresql)
- **Aguanta los fallos y avisa de ellos:** datos de respaldo, tiempos límite y vigilancia por correo. → [Vigilancia](docs/funcionamiento.md#vigilancia)
- **Lógica como código:** `src/` genera los flujos de n8n, con 100+ tests y una prueba de extremo a extremo en cada push. → [Pruebas](docs/pruebas.md)
- **Secretos fuera del repositorio y del alcance de los nodos de código.** → [Seguridad](docs/seguridad.md)

## Ejecutarlo
Hace falta Docker y tener libres los puertos 5678 y 8025.
```bash
docker compose up -d
```
La primera vez descarga unos 1,6 GB (sobre todo la imagen de n8n), así que tarda unos minutos; las siguientes, segundos.

| Qué | Dónde |
|---|---|
| Parte de nieve (página web) | http://localhost:5678/webhook/parte-nieve-web |
| Parte de nieve (JSON) | http://localhost:5678/webhook/parte-nieve |
| Histórico con gráfico (y en JSON) | http://localhost:5678/webhook/parte-nieve-historico-web · [JSON](http://localhost:5678/webhook/parte-nieve-historico) |
| Enviar un correo de prueba | http://localhost:5678/webhook/parte-nieve-probar-correo |
| Estado de cada parte (JSON) | http://localhost:5678/webhook/parte-nieve-estado |
| Ver los correos enviados (Mailpit) | http://localhost:8025 |
| Editor de n8n, para ver el flujo | http://localhost:5678 · usuario `demo@example.com` · contraseña `ParteNieve-demo1` |

Para pararlo: `docker compose down` (con `-v` borra también los datos).

Todo es opcional y se activa en un `.env` (ver [Configuración](docs/configuracion.md)): la IA con Claude (`ANTHROPIC_API_KEY`) o gratis y en local con Ollama (`IA_PROVEEDOR=ollama` y `COMPOSE_PROFILES=ia-local`), las mediciones de AEMET (`AEMET_API_KEY`) y el envío de correos de verdad.

## Cómo funciona
El flujo en el editor de n8n, organizado por carriles con notas ([ver el flujo completo](docs/img/flujo_n8n.png?raw=true)):

[![Carril 1 del flujo: disparadores, Open-Meteo, generar parte y respuesta](docs/img/flujo_1_parte.png)](docs/img/flujo_1_parte.png?raw=true)
[![Carriles 2 y 3: histórico y AEMET; resumen con IA y correo, después de responder](docs/img/flujo_2_despues.png)](docs/img/flujo_2_despues.png?raw=true)

1. **El parte.** Cada día a las 07:30, o por webhook, consulta Open-Meteo, calcula las alertas y **responde al momento**.
2. **Histórico y AEMET.** Después de responder, guarda los días en PostgreSQL y, si hay clave, las mediciones de la estación de AEMET de Formigal.
3. **IA y correo.** También después de responder, la IA redacta el resumen, se valida y, si hay alertas, sale el correo.
4. **Consulta del histórico:** página con gráfico y JSON.
5. **Estado:** cómo está cada parte, para la vigilancia (un segundo flujo que avisa por correo si algo falla).

[![Histórico con gráfico de nieve, rachas y temperaturas](docs/img/historico.png)](docs/img/historico.png?raw=true)
*Histórico con mediciones de la estación de AEMET de Formigal (Fuente: AEMET). Sin clave de AEMET, los días pasados son una estimación del modelo de Open-Meteo.*

## Documentación
- [Cómo funciona](docs/funcionamiento.md): paso a paso, histórico, AEMET, vigilancia, decisiones técnicas y estructura del código.
- [Resumen con IA](docs/ia.md): proveedores (Claude u Ollama), validación, coste y cómo se prueba.
- [Aviso por correo](docs/correo.md): cuándo se envía y cómo enviar correos de verdad (Gmail).
- [Configuración](docs/configuracion.md): todas las variables del `.env`.
- [Seguridad](docs/seguridad.md): qué cambiar antes de exponerlo fuera de local.
- [Pruebas](docs/pruebas.md): tests y prueba de extremo a extremo.

## Stack
n8n · Docker / Docker Compose · PostgreSQL · API REST (Open-Meteo, AEMET OpenData) · API de Claude y Ollama (salida estructurada) · JavaScript · SVG · GitHub Actions
