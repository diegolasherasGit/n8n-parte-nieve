// Nodo "Configuracion" (Code, Run Once for All Items)
// Lee la configuracion de variables de entorno (docker-compose.yml); si no estan, usa los valores por defecto.
// Requiere N8N_BLOCK_ENV_ACCESS_IN_NODE=false; si n8n bloquea el acceso, se usan los valores por defecto.
let env = {};
try { env = $env || {}; } catch (e) { env = {}; }

const POR_DEFECTO = {
  ESTACION: 'Formigal-Panticosa',
  LATITUD: 42.7656,
  LONGITUD: -0.3694,
  ALTITUD: 1800,
  UMBRAL_NIEVE_CM: 10,
  UMBRAL_RACHA_KMH: 70,
  UMBRAL_FRIO_C: -10,
};

const PROVEEDORES_IA = ['anthropic', 'ollama'];
const proveedorIa = (env.IA_PROVEEDOR || 'anthropic').trim();
if (!PROVEEDORES_IA.includes(proveedorIa)) {
  throw new Error(`La variable IA_PROVEEDOR debe ser "anthropic" u "ollama" y vale "${proveedorIa}"`);
}

function numero(nombre) {
  const valor = env[nombre];
  if (valor === undefined || valor === '') return POR_DEFECTO[nombre];
  const n = Number(valor);
  if (!Number.isFinite(n)) throw new Error(`La variable ${nombre} debe ser un número y vale "${valor}"`);
  return n;
}

return [{
  json: {
    estacion: env.ESTACION || POR_DEFECTO.ESTACION,
    latitud: numero('LATITUD'),
    longitud: numero('LONGITUD'),
    altitud: numero('ALTITUD'),
    umbrales: {
      nieve_cm: numero('UMBRAL_NIEVE_CM'),
      racha_kmh: numero('UMBRAL_RACHA_KMH'),
      frio_c: numero('UMBRAL_FRIO_C'),
    },
    // Aviso por correo: si no hay destinatario, no se envía nada. El remitente por defecto es el destinatario.
    correo: {
      destino: (env.CORREO_DESTINO || '').trim(),
      remitente: (env.CORREO_REMITENTE || env.CORREO_DESTINO || '').trim(),
      // El webhook "probar correo" no pide contraseña: solo funciona si se activa a propósito.
      permitirPrueba: env.PERMITIR_PRUEBA_CORREO === 'true',
    },
    // Resumen redactado con IA, con dos proveedores:
    //   anthropic: API de Claude. ANTHROPIC_CONFIGURADA solo dice si hay clave; la clave la tiene
    //              únicamente la credencial de n8n (la crea n8n-init), nunca este nodo.
    //   ollama:    modelo local y gratuito (perfil "ia-local" de docker-compose), sin clave.
    ia: {
      proveedor: proveedorIa,
      activa: proveedorIa === 'ollama' || env.ANTHROPIC_CONFIGURADA === 'true',
      modelo: proveedorIa === 'ollama' ? (env.OLLAMA_MODELO || 'qwen2.5:3b') : (env.IA_MODELO || 'claude-opus-5-5'),
      urlOllama: env.OLLAMA_URL || 'http://ollama:11434',
    },
    // Mediciones de la estación de AEMET (opcional). AEMET_CONFIGURADA solo dice si hay clave; la
    // clave la tiene la credencial de n8n (la crea n8n-init), nunca este nodo.
    aemet: {
      activa: env.AEMET_CONFIGURADA === 'true',
      estacion: (env.AEMET_ESTACION || '9445L').trim(),
    },
  },
}];
