# Pruebas
El código de todos los nodos tiene tests automáticos, sin dependencias, en `tests/`: un archivo por tema (`parte`, `respuesta`, `correo`, `ia`, `historico`, `aemet`, `vigilancia`, `flujo` y `comun`), con las utilidades compartidas en `tests/ayuda.js`. Cubren: alertas y sus valores límite, configuración, datos de respaldo (caducidad, días pasados, coordenadas), resumen con IA (petición, validación y cada caso de fallo), página web, correo y la estructura del flujo exportado.
```bash
npm test        # o: node --test
```
Se ejecutan también en **GitHub Actions** en cada push (`.github/workflows/test.yml`), que además comprueba que el workflow exportado está sincronizado con el código de `src/`.

Además hay una **prueba de extremo a extremo** (`tests/e2e.sh`): con el proyecto levantado, comprueba la web, el JSON, que visitarlos no envía correos, que el webhook de prueba envía uno y llega a Mailpit, el histórico en PostgreSQL (JSON con 30 días o más y página con gráfico), el estado de cada parte y la cuenta del editor. En GitHub Actions se ejecuta tras un `docker compose up -d` desde cero, sin `.env`; en local:
```bash
docker compose up -d && npm run e2e
```

[← Volver al README](../README.md)
