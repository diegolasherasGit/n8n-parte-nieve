# Configuración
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
| `PERMITIR_PRUEBA_CORREO` | `true` | Activa el webhook "probar correo" (ver [seguridad](seguridad.md)) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SSL`, `SMTP_USER`, `SMTP_PASSWORD` | Mailpit (`mailpit`, `1025`, `false`) | Servidor de correo ([enviar de verdad](correo.md#enviar-correos-de-verdad)) |
| `IA_PROVEEDOR` | `anthropic` | `anthropic` (Claude) u `ollama` (local y gratis) para el [resumen con IA](ia.md) |
| `ANTHROPIC_API_KEY` | (vacía) | Clave de la API de Anthropic |
| `IA_MODELO` | `claude-opus-5-5` | Modelo de Claude |
| `OLLAMA_MODELO` | `qwen2.5:3b` | Modelo local de Ollama |
| `AEMET_API_KEY` | (vacía) | Clave de AEMET OpenData: [mediciones reales](funcionamiento.md#mediciones-de-aemet-opcional) de la estación para los días pasados |
| `AEMET_ESTACION` | `9445L` | Estación de AEMET (Formigal, Sarrios, 1800 m) |
| `POSTGRES_PASSWORD` | `parte-nieve-demo` | Contraseña de la base de datos del histórico (solo accesible dentro de Docker) |
| `N8N_USUARIO`, `N8N_CONTRASENA_HASH` | `demo@example.com`, hash de `ParteNieve-demo1` | Cuenta del editor de n8n |

El nodo *Configuracion* lee las variables del parte con `$env`, por eso el compose incluye `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`. Si una tiene un valor que no es un número, el flujo falla con un mensaje que lo indica. Si cambias las coordenadas, los datos de respaldo del punto anterior no se usan.

La versión de n8n está fijada en `docker-compose.yml` (`2.49.7`); para actualizar, cámbiala ahí.

[← Volver al README](../README.md)
