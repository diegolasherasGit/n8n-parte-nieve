// Nodos "Configuracion fallo" y "Configuracion estado diario" (Code, Run Once for All Items) - vigilancia
// Solo lo necesario para avisar: a quién y desde dónde. No usa configuracion.js a propósito: si la
// configuración del parte está mal (p. ej. un umbral que no es un número), el parte falla, y la
// vigilancia tiene que poder avisar de ello en vez de fallar por lo mismo.
let env = {};
try { env = $env || {}; } catch (e) { env = {}; }
const destino = String(env.CORREO_DESTINO || '').trim();
return [{
  json: {
    estacion: env.ESTACION || 'Formigal-Panticosa',
    correo: { destino, remitente: String(env.CORREO_REMITENTE || destino).trim() },
  },
}];
