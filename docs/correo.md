# Aviso por correo
Cuando la ejecución de las 07:30 encuentra alertas, se envía un correo con las alertas de cada día y la previsión completa (si se usan datos de respaldo, también lo indica). Sin alertas no se envía nada.

Para verlo sin esperar, abre http://localhost:5678/webhook/parte-nieve-probar-correo y después http://localhost:8025.

[![Aviso por correo con una alerta de viento](img/correo.png)](img/correo.png?raw=true)
*Ejemplo: correo enviado con el webhook de prueba, con la previsión real de Open-Meteo y el umbral de viento bajado a 40 km/h para forzar una alerta. Recibido en el servidor de correo de pruebas (Mailpit).*

## Enviar correos de verdad
Pon los datos de tu servidor de correo en el `.env` y vuelve a lanzar `docker compose up -d`; `n8n-init` actualiza la credencial. Con **Gmail**:
```
CORREO_DESTINO=tu.direccion@gmail.com
CORREO_REMITENTE=tu.direccion@gmail.com
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SSL=true
SMTP_USER=tu.direccion@gmail.com
SMTP_PASSWORD=la contraseña de aplicación
```
La contraseña tiene que ser una **contraseña de aplicación** (cuenta de Google → Seguridad → Verificación en 2 pasos → Contraseñas de aplicaciones), no la normal.

[← Volver al README](../README.md)
