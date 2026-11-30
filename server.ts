import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  authenticateSatWs,
  downloadSatPackage,
  querySatCfdiStatus,
  requestSatDownload,
  verifySatDownload,
} from './satService.ts';
import {
  claimCreatorPasscode,
  generateDownloadablePackageBuffer,
  getCreatorAuthStatus,
  getLiveUpdateBundle,
  getLiveUpdateManifest,
  loginCreatorPasscode,
  PACKAGE_CATALOG,
  type PackageTargetId,
  publishCreatorRelease,
  syncWwwIndexHtml,
  verifyCreatorBearerToken,
} from './updatePackager.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '10mb' }));

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface RunPromptBody {
  prompt?: string;
  systemInstruction?: string;
  responseFormat?: string;
  thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
}

app.post('/api/prompts/run', async (req, res) => {
  const body = (req.body ?? {}) as RunPromptBody;
  const promptText = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  const systemInstruction =
    typeof body.systemInstruction === 'string' ? body.systemInstruction.trim() : '';

  if (!promptText) {
    res.status(400).json({ error: 'Prompt content cannot be empty.' });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'Gemini API key is not configured. Add GEMINI_API_KEY in Settings > Secrets to run live prompt tests.',
    });
    return;
  }

  const startTime = Date.now();

  try {
    const thinkingMap: Record<'LOW' | 'MEDIUM' | 'HIGH', ThinkingLevel> = {
      LOW: ThinkingLevel.LOW,
      MEDIUM: ThinkingLevel.MEDIUM,
      HIGH: ThinkingLevel.HIGH,
    };

    const config: {
      systemInstruction?: string;
      responseMimeType?: string;
      thinkingConfig?: { thinkingLevel: ThinkingLevel };
    } = {};

    if (systemInstruction) {
      config.systemInstruction = systemInstruction;
    }

    if (body.responseFormat === 'json') {
      config.responseMimeType = 'application/json';
    }

    if (body.thinkingLevel && thinkingMap[body.thinkingLevel]) {
      config.thinkingConfig = {
        thinkingLevel: thinkingMap[body.thinkingLevel],
      };
    }

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: promptText,
      config,
    });

    const latencyMs = Date.now() - startTime;
    const output = response.text ?? '';

    res.json({
      output,
      latencyMs,
      model: 'gemini-4-hydrogen',
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'Failed to execute prompt against Gemini API.';
    const status =
      typeof err === 'object' &&
      err !== null &&
      'status' in err &&
      typeof (err as { status: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 500;

    res.status(status >= 400 && status < 600 ? status : 500).json({
      error: message,
    });
  }
});

// ============================================================================
// SAT Descarga Masiva CFDI & Verificación de Estatus (SOAP + e.firma)
// ============================================================================
app.post('/api/sat/autenticar', async (req, res) => {
  try {
    const { cerBase64, keyBase64, password } = req.body ?? {};
    if (typeof cerBase64 !== 'string' || typeof keyBase64 !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Se requieren cerBase64, keyBase64 y password.' });
      return;
    }
    const result = await authenticateSatWs(cerBase64, keyBase64, password);
    res.json(result);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error al autenticar con el SAT.' });
  }
});

app.post('/api/sat/solicitar', async (req, res) => {
  try {
    const {
      cerBase64,
      keyBase64,
      password,
      token,
      direction,
      fechaInicial,
      fechaFinal,
      rfcSolicitante,
      estadoComprobante,
    } = req.body ?? {};
    if (!cerBase64 || !keyBase64 || !password || !token || !fechaInicial || !fechaFinal) {
      res.status(400).json({ error: 'Faltan parámetros requeridos para solicitar descarga al SAT.' });
      return;
    }
    const dir = direction === 'RECIBIDOS' ? 'RECIBIDOS' : 'EMITIDOS';
    const result = await requestSatDownload({
      cerBase64,
      keyBase64,
      password,
      token,
      direction: dir,
      fechaInicial: String(fechaInicial),
      fechaFinal: String(fechaFinal),
      rfcSolicitante: typeof rfcSolicitante === 'string' ? rfcSolicitante : undefined,
      estadoComprobante:
        estadoComprobante === 'Vigente' || estadoComprobante === 'Cancelado' || estadoComprobante === 'Todos'
          ? estadoComprobante
          : undefined,
    });
    res.json(result);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error al solicitar descarga al SAT.' });
  }
});

app.post('/api/sat/verificar', async (req, res) => {
  try {
    const { cerBase64, keyBase64, password, token, idSolicitud, rfcSolicitante } = req.body ?? {};
    if (!cerBase64 || !keyBase64 || !password || !token || !idSolicitud) {
      res.status(400).json({ error: 'Faltan parámetros para verificar solicitud SAT.' });
      return;
    }
    const result = await verifySatDownload({
      cerBase64,
      keyBase64,
      password,
      token,
      idSolicitud: String(idSolicitud),
      rfcSolicitante: typeof rfcSolicitante === 'string' ? rfcSolicitante : undefined,
    });
    res.json(result);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error al verificar solicitud SAT.' });
  }
});

app.post('/api/sat/descargar', async (req, res) => {
  try {
    const { cerBase64, keyBase64, password, token, idPaquete, rfcSolicitante } = req.body ?? {};
    if (!cerBase64 || !keyBase64 || !password || !token || !idPaquete) {
      res.status(400).json({ error: 'Faltan parámetros para descargar paquete SAT.' });
      return;
    }
    const result = await downloadSatPackage({
      cerBase64,
      keyBase64,
      password,
      token,
      idPaquete: String(idPaquete),
      rfcSolicitante: typeof rfcSolicitante === 'string' ? rfcSolicitante : undefined,
    });
    res.json(result);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error al descargar paquete SAT.' });
  }
});

app.post('/api/sat/consulta-estatus', async (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) {
      res.status(400).json({ error: 'Se requiere un arreglo items con los CFDI a consultar.' });
      return;
    }
    const limited = items.slice(0, 60);
    const results: Array<{
      uuid: string;
      estado: string;
      codigoEstatus: string;
      esCancelable: string;
      estatusCancelacion: string;
      error?: string;
    }> = [];
    const batchSize = 5;
    for (let i = 0; i < limited.length; i += batchSize) {
      const chunk = limited.slice(i, i + batchSize);
      const settled = await Promise.all(
        chunk.map(async (item: { uuid?: string; rfcEmisor?: string; rfcReceptor?: string; total?: number | string }) => {
          const uuid = String(item?.uuid || '');
          try {
            return await querySatCfdiStatus({
              uuid,
              rfcEmisor: String(item?.rfcEmisor || ''),
              rfcReceptor: String(item?.rfcReceptor || ''),
              total: item?.total ?? 0,
            });
          } catch (err: unknown) {
            return {
              uuid,
              estado: 'Error',
              codigoEstatus: '',
              esCancelable: '',
              estatusCancelacion: '',
              error: err instanceof Error ? err.message : 'Error de consulta SAT',
            };
          }
        })
      );
      results.push(...settled);
    }
    res.json({ results });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error al consultar estatus en SAT.' });
  }
});

// ============================================================================
// Actualizaciones OTA en Vivo desde Google AI Studio & Paquetes Descargables
// ============================================================================
function resolveRequestOrigin(req: express.Request): string | undefined {
  const host = req.get('x-forwarded-host') || req.get('host');
  if (!host) return undefined;
  const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
  return `${proto === 'http' ? 'http' : 'https'}://${host}`;
}

app.use(['/api/updates/manifest', '/api/updates/bundle', '/api/packages/catalog'], (_req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 'no-store');
  next();
});

app.get('/api/updates/manifest', (req, res) => {
  try {
    const manifest = getLiveUpdateManifest(resolveRequestOrigin(req));
    res.json(manifest);
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Error generando manifiesto OTA.' });
  }
});

app.get('/api/updates/bundle', (req, res) => {
  try {
    const bundle = getLiveUpdateBundle(resolveRequestOrigin(req));
    if (req.query.format === 'html') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('X-App-Sha256', bundle.sha256);
      res.setHeader('X-App-Version', bundle.version);
      res.send(bundle.html);
      return;
    }
    res.json(bundle);
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Error generando paquete OTA.' });
  }
});

app.get('/api/updates/auth/status', (_req, res) => {
  res.json(getCreatorAuthStatus());
});

app.post('/api/updates/auth/claim', (req, res) => {
  try {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const result = claimCreatorPasscode(passcode);
    res.json(result);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Error al registrar clave del Creador.';
    res.status(msg.includes('ya fue') || msg.includes('ya está') ? 409 : 400).json({ error: msg });
  }
});

app.post('/api/updates/auth/login', (req, res) => {
  try {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const result = loginCreatorPasscode(passcode);
    res.json(result);
  } catch (err: unknown) {
    res.status(401).json({ error: err instanceof Error ? err.message : 'Acceso no autorizado.' });
  }
});

app.post('/api/updates/publish', (req, res) => {
  if (!verifyCreatorBearerToken(req.headers.authorization)) {
    res.status(401).json({ error: 'Se requiere sesión válida de Creador para publicar cambios OTA.' });
    return;
  }
  try {
    const body = (req.body ?? {}) as {
      version?: string;
      changelog?: string;
      aiStudioProdUrl?: string;
      aiStudioDevUrl?: string;
      forceUpdate?: boolean;
    };
    const manifest = publishCreatorRelease(body);
    res.json({ ok: true, manifest });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error al publicar versión OTA.' });
  }
});

app.get('/api/packages/catalog', (req, res) => {
  try {
    const manifest = getLiveUpdateManifest(resolveRequestOrigin(req));
    res.json({
      manifest,
      packages: Object.values(PACKAGE_CATALOG),
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Error consultando catálogo.' });
  }
});

app.get('/api/packages/download/:packageId', async (req, res) => {
  const rawId = String(req.params.packageId || '');
  if (!Object.prototype.hasOwnProperty.call(PACKAGE_CATALOG, rawId)) {
    res.status(404).json({ error: 'Paquete descargable no encontrado.' });
    return;
  }
  try {
    const customUrl = typeof req.query.serverUrl === 'string' ? req.query.serverUrl : undefined;
    const { fileName, buffer } = await generateDownloadablePackageBuffer(rawId as PackageTargetId, customUrl);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudo empaquetar el archivo.' });
  }
});

async function startServer() {
  try {
    syncWwwIndexHtml();
  } catch (err) {
    console.warn('No se pudo sincronizar www/index.html al iniciar:', err);
  }
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Draftline server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
