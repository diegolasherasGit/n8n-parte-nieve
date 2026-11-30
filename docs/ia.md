# Resumen con IA
El parte puede incluir un resumen redactado con IA: titular, 2 o 3 frases, recomendaciones y un nivel (tranquilo / precaución / peligro). Sale en la página web, en el JSON (campo `ia`) y en el correo. Se elige el proveedor con `IA_PROVEEDOR` en el `.env`:

| Proveedor | Cómo activarlo | Coste | Redactar un resumen |
|---|---|---|---|
| `anthropic` (por defecto) | `ANTHROPIC_API_KEY=sk-ant-...` | ~1 céntimo por resumen con Claude Opus 5.5 | unos segundos |
| `ollama` (local) | `IA_PROVEEDOR=ollama` y `COMPOSE_PROFILES=ia-local` | gratis, sin cuenta; descarga unos GB la primera vez | sin tarjeta gráfica, de 20 s a 1 min |

En los dos casos la página responde al momento: el tiempo de la tabla es lo que tarda el resumen en estar listo.

Sin ninguno de los dos, el parte sale igual con la nota "resumen con IA no disponible".

Ollama sirve para probarlo todo gratis, pero el modelo por defecto (`qwen2.5:3b`) es pequeño. En las pruebas acertó las cifras y el nivel, pero a veces se salta instrucciones: comentó la disponibilidad de las pistas aunque no está en los datos. La validación detecta cifras inventadas, niveles incoherentes y palabras de alerta en días sin alertas (esa comprobación se añadió tras ver a Ollama titular "Alerta de nieve" un día sin alertas), pero no entiende cada matiz del texto; para producción, Claude.

[![Parte con el resumen redactado por un modelo local (Ollama)](img/resumen_ia.png)](img/resumen_ia.png?raw=true)
*Salida real de `qwen2.5:3b` en local (Ollama, sin tarjeta gráfica). Cifras y nivel correctos, validados. Pero dice "no se esperan rachas de viento" con rachas de 41,5 km/h (por debajo del umbral de 70) y habla de las pistas: es el límite de un modelo pequeño descrito arriba.*

Cómo está hecho:
- **Preparar IA** (`src/preparar_ia.js`) envía al modelo solo los datos ya calculados, con las alertas que ha decidido el sistema, y pide una **salida estructurada**: el mismo esquema JSON para los dos proveedores (`output_config.format` en Claude, `format` en Ollama). Si los datos no han cambiado, reutiliza el texto guardado, sin coste ni espera.
- **La página no espera a la IA.** *Generar respuesta* y *Responder* van antes. Si hay un resumen guardado para la situación actual, sale; si no, sale el parte con la nota "el resumen se está redactando". Después de responder, la IA lo redacta y se guarda para la siguiente visita. La ejecución de las 07:30 lo deja listo cada mañana, y el correo sale después de la IA, así que lo incluye.
- **Situación, no cifras exactas.** El modelo recibe los grados y la nieve redondeados a enteros y las rachas de 5 en 5 km/h. Así, que Open-Meteo actualice 41,5 a 41,6 km/h no genera un resumen nuevo: menos coste y menos espera. Las alertas se calculan con los valores exactos, y las cifras exactas están en las tarjetas.
- **Claude API** y **Ollama local** son nodos HTTP. La clave de Anthropic solo la tiene la credencial de n8n: los nodos de código solo saben si hay clave (`ANTHROPIC_CONFIGURADA`).
- **Validar IA** (`src/validar_ia.js`) no se fía de la respuesta, venga del modelo que venga. Comprueba:
  - el formato y las longitudes;
  - que el nivel cuadre con las alertas;
  - que, si no hay alertas, el texto no hable de alertas, peligro ni cierres (salvo en negativo: "sin alertas");
  - que **cada cifra del texto esté en los datos**.

  Si algo falla, el parte se publica sin el resumen e indica el motivo: sin clave, clave no válida, servicio caído o lento, modelo que rechaza la petición, respuesta cortada, formato incorrecto o cifras inventadas.

Cómo se prueba:
- **Tests** de la petición y de la validación para los dos proveedores, con respuestas simuladas: la correcta y cada uno de los fallos anteriores.
- **Con Ollama, de extremo a extremo y sin coste:** `IA_PROVEEDOR=ollama COMPOSE_PROFILES=ia-local docker compose up -d && bash tests/e2e.sh`.
- **Con Claude:** con una clave en el `.env`, `docker compose up -d && bash tests/e2e.sh`.

[← Volver al README](../README.md)
