#!/bin/sh
# Servicio "n8n-init" de docker-compose: deja n8n listo antes de arrancarlo, sin pasos manuales.
#   1. Crea/actualiza las credenciales: SMTP (variables SMTP_*, por defecto Mailpit), Anthropic
#      (ANTHROPIC_API_KEY; sin clave se crea igualmente y el flujo no llama a la API), PostgreSQL y
#      AEMET (AEMET_API_KEY, igual: sin clave no se usa).
#   2. Importa los flujos (siempre con el mismo id, asi que se actualizan en vez de duplicarse):
#      primero la vigilancia, porque el parte la nombra como su flujo de errores.
#   3. Los publica, para que funcionen los webhooks y las ejecuciones programadas.
# Se ejecuta en cada "docker compose up": si cambias el flujo o el .env, basta con volver a lanzarlo.
set -e

FLUJOS="/proyecto/workflow_vigilancia.json /proyecto/workflow_parte_nieve.json"

# La credencial se genera con node para escapar bien la contrasena en el JSON.
node -e "
const e = process.env;
const cred = [{
  id: 'SmtpParteNieve01', name: 'SMTP parte de nieve', type: 'smtp',
  data: {
    host: e.SMTP_HOST, port: Number(e.SMTP_PORT), secure: e.SMTP_SSL === 'true',
    user: e.SMTP_USER || '', password: e.SMTP_PASSWORD || '',
  },
}, {
  id: 'AnthropicParte01', name: 'Anthropic parte de nieve', type: 'anthropicApi',
  data: { apiKey: e.ANTHROPIC_API_KEY || 'sin-clave', url: 'https://api.anthropic.com' },
}, {
  id: 'PostgresParte001', name: 'PostgreSQL parte de nieve', type: 'postgres',
  data: { host: 'postgres', port: 5432, database: 'parte_nieve', user: 'parte_nieve',
          password: e.POSTGRES_PASSWORD, ssl: 'disable', allowUnauthorizedCerts: false },
}, {
  // AEMET OpenData pide la clave en la cabecera "api_key"
  id: 'AemetParteNieve1', name: 'AEMET OpenData', type: 'httpHeaderAuth',
  data: { name: 'api_key', value: e.AEMET_API_KEY || 'sin-clave' },
}];
require('fs').writeFileSync('/tmp/credencial.json', JSON.stringify(cred));
"

# La primera vez n8n crea la base de datos; si un comando falla por eso, se reintenta.
reintentar() {
  for intento in 1 2 3 4 5; do
    if "$@"; then return 0; fi
    echo "Fallo ($intento/5), reintentando en 3 s..."
    sleep 3
  done
  return 1
}

echo "==> Credenciales: SMTP (${SMTP_HOST}:${SMTP_PORT}), Anthropic ($([ -n "${ANTHROPIC_API_KEY:-}" ] && echo 'con clave' || echo 'sin clave')), PostgreSQL, AEMET ($([ -n "${AEMET_API_KEY:-}" ] && echo 'con clave' || echo 'sin clave'))"
reintentar n8n import:credentials --input=/tmp/credencial.json
rm -f /tmp/credencial.json

for FLUJO in $FLUJOS; do
  ID_FLUJO=$(node -e "console.log(require('$FLUJO').id)")
  echo "==> Importando y publicando ${ID_FLUJO} ($(basename "$FLUJO"))"
  reintentar n8n import:workflow --input="$FLUJO"
  reintentar n8n publish:workflow --id="$ID_FLUJO"
done

echo "==> Listo"
