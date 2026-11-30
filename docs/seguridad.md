# Seguridad
Este `docker-compose.yml` está pensado para probar el proyecto en local. Antes de dejar n8n accesible desde fuera:
- **Cambia la cuenta del editor.** La de demo (`demo@example.com` / `ParteNieve-demo1`) es pública. En el `.env`, pon `N8N_USUARIO` y en `N8N_CONTRASENA_HASH` tu contraseña cifrada con bcrypt (entre comillas simples), que puedes generar así:
  ```bash
  docker run --rm --entrypoint node docker.n8n.io/n8nio/n8n:2.49.7 -e "console.log(require('/usr/local/lib/node_modules/n8n/node_modules/bcryptjs').hashSync(process.argv[1], 10))" 'TuContraseña'
  ```
- **La cuenta del editor se gestiona solo desde el `.env`.** n8n la vuelve a aplicar en cada arranque, así que si cambias la contraseña desde el editor, se pierde al reiniciar.
- **Desactiva el webhook de prueba** (`PERMITIR_PRUEBA_CORREO=false`): no pide contraseña, así que cualquiera podría hacer que se envíen correos.
- **Cambia la contraseña de PostgreSQL** (`POSTGRES_PASSWORD`). La base de datos no abre ningún puerto fuera de Docker, pero la contraseña de demo es pública. Si la cambias después del primer arranque, borra antes el volumen (`docker compose down -v`), porque PostgreSQL solo la aplica al crear la base de datos.
- **Sirve n8n por HTTPS** y quita `N8N_SECURE_COOKIE=false`.

Lo que ya está resuelto: la contraseña del correo y las claves de Anthropic y AEMET solo están en el `.env` (fuera de git; mejor con permisos `600`) y en el servicio `n8n-init`, que las guarda cifradas como credenciales de n8n. El servicio `n8n` no las recibe como variables de entorno (solo si existen, `ANTHROPIC_CONFIGURADA` / `AEMET_CONFIGURADA`), así que los nodos *Code*, que pueden leer `$env`, no tienen acceso a ellas.

[← Volver al README](../README.md)
