#!/bin/sh
# Servicio "n8n-init" de docker-compose: deja n8n listo antes de arrancarlo, sin pasos manuales.
#   1. Crea/actualiza las credenciales: SMTP (variables SMTP_*, por defecto Mailpit), Anthropic
#      (ANTHROPIC_API_KEY; sin clave se crea igualmente y el flujo no llama a la API) y PostgreSQL.
#   2. Importa el flujo (siempre con el mismo id, asi que se actualiza en vez de duplicarse).
#   3. Lo publica, para que funcionen los webhooks y la ejecucion diaria.
# Se ejecuta en cada "docker compose up": si cambias el flujo o el .env, basta con volver a lanzarlo.
set -e

FLUJO=/proyecto/workflow_parte_nieve.json
ID_FLUJO=$(node -e "console.log(require('$FLUJO').id)")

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

echo "==> Credenciales: SMTP (${SMTP_HOST}:${SMTP_PORT}), Anthropic ($([ -n "${ANTHROPIC_API_KEY:-}" ] && echo 'con clave' || echo 'sin clave')), PostgreSQL"
reintentar n8n import:credentials --input=/tmp/credencial.json
rm -f /tmp/credencial.json

echo "==> Importando el flujo ${ID_FLUJO}"
reintentar n8n import:workflow --input="$FLUJO"

echo "==> Publicando el flujo"
reintentar n8n publish:workflow --id="$ID_FLUJO"

echo "==> Listo"
