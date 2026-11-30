#!/usr/bin/env bash
# Prueba de extremo a extremo contra el proyecto levantado con "docker compose up -d".
# Uso: bash tests/e2e.sh   (lo ejecuta también GitHub Actions)
# Comprueba que, sin configurar nada, funcionan la web, el JSON, el correo de prueba y la cuenta del editor.
set -u
N8N=${N8N:-http://localhost:5678}
MAILPIT=${MAILPIT:-http://localhost:8025}
fallos=0

ok()    { echo "  OK    $1"; }
falla() { echo "  FALLA $1"; fallos=$((fallos + 1)); }
correos() { curl -s --max-time 10 "$MAILPIT/api/v1/messages" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>console.log(JSON.parse(d).total))"; }

# Cada curl tiene --max-time: si algo se cuelga, la prueba falla en vez de quedarse esperando.
# Se espera a que el webhook del parte responda DE VERDAD (su JSON, con "estacion"), no a cualquier 200:
# mientras arranca, n8n puede devolver su propia página (HTML, 200) antes de registrar los webhooks.
echo "Esperando a n8n ($N8N)..."
listo=no
for i in $(seq 1 60); do
  r=$(curl -s -w '\n%{content_type}' --max-time 60 "$N8N/webhook/parte-nieve" || true)
  if [[ "$(tail -n1 <<<"$r")" == application/json* && "$r" == *'"estacion"'* ]]; then listo=si; break; fi
  sleep 3
done
[ "$listo" = si ] || echo "  (el webhook del parte no respondió con su JSON en 3 minutos)"

echo "Parte de nieve"
web=$(curl -s -w '\n%{http_code} %{content_type}' --max-time 60 "$N8N/webhook/parte-nieve-web")
[[ "$web" == *"200 text/html"* && "$web" == *"<h1>Parte de nieve"* ]] && ok "página web (200, HTML)" || falla "página web: $(tail -n1 <<<"$web")"
json=$(curl -s -w '\n%{http_code} %{content_type}' --max-time 60 "$N8N/webhook/parte-nieve")
[[ "$json" == *"200 application/json"* && "$json" == *'"dias"'* ]] && ok "JSON (200, con días)" || falla "JSON: $(tail -n1 <<<"$json")"

echo "Resumen con IA"
ia=$(curl -s --max-time 60 "$N8N/webhook/parte-nieve" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const ia=JSON.parse(d).ia;console.log(ia?(ia.disponible?'disponible':'no disponible: '+ia.motivo):'falta')})")
[[ "$ia" == "disponible" || "$ia" == "no disponible: "* ]] && ok "el JSON incluye el resumen o el motivo ($ia)" || falla "el JSON no incluye el campo ia ($ia)"
[[ "$web" == *"Resumen redactado con IA"* || "$web" == *"Resumen con IA no disponible"* ]] && ok "la página muestra el resumen o el motivo" || falla "la página no muestra nada del resumen con IA"

echo "Correo"
antes=$(correos)
curl -s -o /dev/null --max-time 60 "$N8N/webhook/parte-nieve-web"
curl -s -o /dev/null --max-time 60 "$N8N/webhook/parte-nieve"
[ "$(correos)" = "$antes" ] && ok "visitar la web y el JSON no envía correos" || falla "se han enviado correos al visitar la web o el JSON"

prueba=$(curl -s --max-time 60 "$N8N/webhook/parte-nieve-probar-correo")
[[ "$prueba" == *'"correo": "enviándose a'* ]] && ok "webhook de prueba: responde que lo envía" || falla "webhook de prueba: $(grep '"correo"' <<<"$prueba" | xargs)"
# El correo sale después de responder (y después de la IA, si la hay): hasta 4 min con un modelo local
for i in $(seq 1 240); do [ "$(correos)" -gt "$antes" ] && break; sleep 1; done
nuevos=$(( $(correos) - antes ))
asunto=$(curl -s --max-time 10 "$MAILPIT/api/v1/messages" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>console.log((JSON.parse(d).messages[0]||{}).Subject||''))")
[[ "$nuevos" -eq 1 && "$asunto" == "[Prueba] Parte de nieve "* ]] && ok "Mailpit lo ha recibido: $asunto" || falla "Mailpit no ha recibido el correo ($nuevos nuevos)"

echo "Histórico (PostgreSQL)"
# El histórico se guarda después de responder al parte: se espera un poco a que esté
for i in $(seq 1 20); do
  hist=$(curl -s -w '\n%{http_code} %{content_type}' --max-time 30 "$N8N/webhook/parte-nieve-historico")
  n=$(head -n -1 <<<"$hist" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(JSON.parse(d).dias.length)}catch(e){console.log(0)}})")
  [ "$n" -gt 0 ] && break; sleep 2
done
[[ "$hist" == *"200 application/json"* && "$n" -ge 30 ]] && ok "JSON del histórico con $n días (30 anteriores + previsión)" || falla "histórico JSON: $n días, $(tail -n1 <<<"$hist")"
histweb=$(curl -s -w '\n%{http_code} %{content_type}' --max-time 30 "$N8N/webhook/parte-nieve-historico-web")
[[ "$histweb" == *"200 text/html"* && "$histweb" == *'<svg id="grafico"'* ]] && ok "página del histórico con gráfico" || falla "página del histórico: $(tail -n1 <<<"$histweb")"

echo "Vigilancia"
est=$(curl -s -w '\n%{http_code}' --max-time 30 "$N8N/webhook/parte-nieve-estado")
resumen=$(head -n -1 <<<"$est" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const e=JSON.parse(d);console.log(e.componentes.map(c=>c.id+'='+c.estado).join(', '))}catch(x){console.log('')}})")
[[ "$(tail -n1 <<<"$est")" == 200 && "$resumen" == *"openMeteo=ok"* ]] && ok "estado de cada parte: $resumen" || falla "estado: $(tail -n1 <<<"$est") $resumen"

echo "Editor de n8n"
login() { curl -s -o /dev/null -w '%{http_code}' --max-time 10 -H 'Content-Type: application/json' -d "{\"emailOrLdapLoginId\":\"demo@example.com\",\"password\":\"$1\"}" "$N8N/rest/login"; }
[ "$(login ParteNieve-demo1)" = 200 ] && ok "entra con la cuenta de demo" || falla "no entra con la cuenta de demo"
[ "$(login otra-cosa)" = 401 ] && ok "rechaza una contraseña incorrecta" || falla "acepta una contraseña incorrecta"

echo
if [ "$fallos" -eq 0 ]; then echo "Todo correcto"; else echo "$fallos comprobaciones fallidas"; exit 1; fi
