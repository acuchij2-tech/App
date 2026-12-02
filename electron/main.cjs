const { app, BrowserWindow, ipcMain, dialog, Notification } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const https = require('node:https');
const http = require('node:http');
const { execFile } = require('node:child_process');

const DEFAULT_PROD_AI_STUDIO_URL = 'https://ais-pre-thprngtsku4esyxucch7sw-261154205272.us-west2.run.app';
const DEFAULT_DEV_AI_STUDIO_URL = 'https://ais-dev-thprngtsku4esyxucch7sw-261154205272.us-west2.run.app';
const MAX_IO_BYTES = 50 * 1024 * 1024;
const MAX_OTA_BYTES = 30 * 1024 * 1024;

const FILE_FILTER_PRESETS = {
  pdf: { name: 'Documentos PDF (*.pdf)', extensions: ['pdf'] },
  cer: { name: 'Certificado SAT (*.cer, *.crt, *.pem)', extensions: ['cer', 'crt', 'pem'] },
  key: { name: 'Llave Privada SAT (*.key, *.pem)', extensions: ['key', 'pem'] },
  docx: { name: 'Documento Word (*.docx)', extensions: ['docx'] },
  zip: { name: 'Archivo Comprimido (*.zip)', extensions: ['zip'] },
  txt: { name: 'Archivo DIOT / Texto (*.txt)', extensions: ['txt'] },
  json: { name: 'Respaldo / Licencia (*.json, *.scplic)', extensions: ['json', 'scplic'] },
};

function readArgValue(prefix) {
  const match = process.argv.find((a) => typeof a === 'string' && a.startsWith(prefix));
  return match ? match.slice(prefix.length).trim() : '';
}

function loadBundledEditionConfig() {
  const candidates = [
    path.join(__dirname, 'edition-config.json'),
    path.join(process.resourcesPath || '', 'edition-config.json'),
    path.join(__dirname, '..', 'edition-config.json'),
  ];
  let cfg = {
    edition: 'CREATOR',
    arch: process.arch === 'ia32' ? 'ia32' : 'x64',
    appId: 'com.sanchezconsulting.creator',
    productName: 'FISCACONTA•v3.0.0 — Sanchez Consulting',
    bundledVersion: '3.0.0',
    updateServerUrl: DEFAULT_PROD_AI_STUDIO_URL,
    devServerUrl: DEFAULT_DEV_AI_STUDIO_URL,
    autoUpdateOnStart: true,
    pollIntervalMs: 300000,
  };
  for (const p of candidates) {
    if (p && fs.existsSync(p)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
        cfg = { ...cfg, ...parsed };
        break;
      } catch (_e) {}
    }
  }
  const argEd = readArgValue('--edition=').toUpperCase();
  if (argEd === 'CREATOR' || argEd === 'CLIENT') cfg.edition = argEd;
  const argArch = readArgValue('--arch=').toLowerCase();
  if (argArch === 'ia32' || argArch === 'x64') cfg.arch = argArch;
  const argUrl = readArgValue('--update-url=');
  if (argUrl) cfg.updateServerUrl = argUrl;

  cfg.edition = String(cfg.edition || 'CREATOR').toUpperCase() === 'CLIENT' ? 'CLIENT' : 'CREATOR';
  cfg.arch = String(cfg.arch || process.arch).toLowerCase() === 'ia32' ? 'ia32' : 'x64';
  return cfg;
}

const BUNDLED_EDITION = loadBundledEditionConfig();

function isPrivateIpOrLoopback(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (!h) return true;
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]') return false; // handled separately
  if (/^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  return false;
}

function validateSyncServerUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (_e) {
    throw new Error('URL de servidor de actualizaciones inválida.');
  }
  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol === 'https:') {
    if (isPrivateIpOrLoopback(parsed.hostname)) {
      throw new Error('Dirección IP privada no permitida para sincronización remota.');
    }
    return parsed.origin;
  }
  if (parsed.protocol === 'http:' && isLocal) {
    return parsed.origin;
  }
  throw new Error('Solo se permiten URLs HTTPS seguras (o localhost en desarrollo) para actualizaciones OTA.');
}

function getOtaPaths() {
  const userDir = app.getPath('userData');
  const otaDir = path.join(userDir, 'ota-live');
  const backupDir = path.join(userDir, 'ota-backups');
  return {
    otaDir,
    backupDir,
    liveHtmlPath: path.join(otaDir, 'index.html'),
    metaPath: path.join(otaDir, 'ota-meta.json'),
    configPath: path.join(userDir, 'ota-config.json'),
  };
}

function getEffectiveUpdateServerUrl() {
  const { configPath } = getOtaPaths();
  if (fs.existsSync(configPath)) {
    try {
      const saved = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      if (saved && saved.updateServerUrl && !String(saved.updateServerUrl).includes('oisixrkshavafjibiwpok5')) {
        return validateSyncServerUrl(saved.updateServerUrl);
      }
    } catch (_e) {}
  }
  const bundledUrl = BUNDLED_EDITION.updateServerUrl && !String(BUNDLED_EDITION.updateServerUrl).includes('oisixrkshavafjibiwpok5')
    ? BUNDLED_EDITION.updateServerUrl
    : DEFAULT_PROD_AI_STUDIO_URL;
  try {
    return validateSyncServerUrl(bundledUrl);
  } catch (_e) {
    return DEFAULT_PROD_AI_STUDIO_URL;
  }
}

function resolveBundledEntryPath() {
  const wwwEntry = path.join(__dirname, '..', 'www', 'index.html');
  if (fs.existsSync(wwwEntry)) return wwwEntry;
  return path.join(__dirname, '..', 'index.html');
}

function sha256File(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return '';
  const data = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(data).digest('hex');
}

function resolveAppEntryPath() {
  const { liveHtmlPath, metaPath } = getOtaPaths();
  if (fs.existsSync(liveHtmlPath) && fs.existsSync(metaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      const actualHash = sha256File(liveHtmlPath);
      if (meta && meta.sha256 && actualHash === meta.sha256) {
        return liveHtmlPath;
      }
    } catch (_e) {}
  }
  return resolveBundledEntryPath();
}

function getEditionInfo() {
  const { liveHtmlPath, metaPath } = getOtaPaths();
  const bundledPath = resolveBundledEntryPath();
  const bundledSha256 = sha256File(bundledPath);
  let activePath = resolveAppEntryPath();
  let isLiveUpdated = activePath === liveHtmlPath;
  let meta = null;
  if (isLiveUpdated && fs.existsSync(metaPath)) {
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    } catch (_e) {
      isLiveUpdated = false;
      activePath = bundledPath;
    }
  }
  return {
    edition: BUNDLED_EDITION.edition,
    arch: BUNDLED_EDITION.arch,
    processArch: process.arch,
    productName:
      BUNDLED_EDITION.edition === 'CLIENT'
        ? `FISCACONTA•v3.0.0 Cliente (${BUNDLED_EDITION.arch === 'ia32' ? '32 bits' : '64 bits'})`
        : `FISCACONTA•v3.0.0 Maestro (${BUNDLED_EDITION.arch === 'ia32' ? '32 bits' : '64 bits'})`,
    updateServerUrl: getEffectiveUpdateServerUrl(),
    devServerUrl: BUNDLED_EDITION.devServerUrl || DEFAULT_DEV_AI_STUDIO_URL,
    localVersion: (isLiveUpdated && meta?.version) || BUNDLED_EDITION.bundledVersion || '3.0.0',
    localSha256: isLiveUpdated ? meta.sha256 : bundledSha256,
    bundledSha256,
    isLiveUpdated,
    otaUpdatedAt: (isLiveUpdated && meta?.updatedAt) || '',
    changelog: (isLiveUpdated && meta?.changelog) || '',
  };
}

function fetchJsonOrText(urlStr, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch (_e) {
      reject(new Error('URL inválida.'));
      return;
    }
    const client = parsed.protocol === 'http:' ? http : https;
    const req = client.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers: {
          Accept: 'application/json, text/html',
          'User-Agent': `SanchezConsulting-${BUNDLED_EDITION.edition}-${BUNDLED_EDITION.arch}/3.0`,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total > MAX_OTA_BYTES) {
            req.destroy(new Error('El paquete de actualización excede el límite de 30 MB.'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if ((res.statusCode || 500) < 200 || (res.statusCode || 500) >= 300) {
            reject(new Error(`Servidor respondió HTTP ${res.statusCode || 500}`));
            return;
          }
          resolve(text);
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('Tiempo de espera agotado al consultar actualizaciones en Google AI Studio.')));
    req.on('error', (err) => reject(err));
    req.end();
  });
}

async function checkForUpdatesFromAiStudio() {
  const serverUrl = getEffectiveUpdateServerUrl();
  const info = getEditionInfo();
  const raw = await fetchJsonOrText(`${serverUrl}/api/updates/manifest`, 15000);
  const manifest = JSON.parse(raw);
  const updateAvailable = Boolean(manifest && manifest.sha256 && manifest.sha256 !== info.localSha256);
  return {
    ok: true,
    serverUrl,
    updateAvailable,
    localSha256: info.localSha256,
    localVersion: info.localVersion,
    remote: manifest,
  };
}

function showDesktopUpdateNotification(title, body) {
  try {
    if (Notification.isSupported()) {
      new Notification({ title, body, silent: false }).show();
    }
  } catch (_e) {}
}

async function createLocalPreUpdateBackup(reason) {
  const { backupDir, liveHtmlPath, metaPath } = getOtaPaths();
  await fs.promises.mkdir(backupDir, { recursive: true });
  const sourceHtml = fs.existsSync(liveHtmlPath) ? liveHtmlPath : resolveBundledEntryPath();
  if (!fs.existsSync(sourceHtml)) return null;
  const htmlText = await fs.promises.readFile(sourceHtml, 'utf8');
  let prevMeta = null;
  if (fs.existsSync(metaPath)) {
    try { prevMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8')); } catch (_e) {}
  }
  const id = `desktop-bak-${Date.now()}`;
  const snap = {
    id,
    createdAt: new Date().toISOString(),
    reason: String(reason || 'Respaldo automático previo a actualización'),
    sha256: crypto.createHash('sha256').update(htmlText, 'utf8').digest('hex'),
    version: (prevMeta && prevMeta.version) || BUNDLED_EDITION.bundledVersion || '3.0.0',
    meta: prevMeta,
    html: htmlText,
  };
  await fs.promises.writeFile(path.join(backupDir, `${id}.json`), JSON.stringify(snap), 'utf8');
  const existing = (await fs.promises.readdir(backupDir)).filter((f) => f.endsWith('.json')).sort().reverse();
  for (const old of existing.slice(10)) {
    await fs.promises.unlink(path.join(backupDir, old)).catch(() => {});
  }
  return { id, version: snap.version, sha256: snap.sha256, createdAt: snap.createdAt };
}

async function restoreLocalBackup(backupId) {
  const { otaDir, backupDir, liveHtmlPath, metaPath } = getOtaPaths();
  if (!fs.existsSync(backupDir)) return rollbackAiStudioUpdate();
  const files = (await fs.promises.readdir(backupDir)).filter((f) => f.endsWith('.json')).sort().reverse();
  const safeFile = backupId ? `${String(backupId).replace(/[^A-Za-z0-9._-]/g, '')}.json` : files[0];
  if (!safeFile) return rollbackAiStudioUpdate();
  const fullPath = path.resolve(backupDir, safeFile);
  if (!fullPath.startsWith(backupDir + path.sep) || !fs.existsSync(fullPath)) {
    return rollbackAiStudioUpdate();
  }
  const snap = JSON.parse(await fs.promises.readFile(fullPath, 'utf8'));
  const actual = crypto.createHash('sha256').update(String(snap.html || ''), 'utf8').digest('hex');
  if (actual !== snap.sha256) {
    return rollbackAiStudioUpdate();
  }
  await fs.promises.mkdir(otaDir, { recursive: true });
  await fs.promises.writeFile(liveHtmlPath, snap.html, 'utf8');
  await fs.promises.writeFile(
    metaPath,
    JSON.stringify({
      sha256: snap.sha256,
      version: snap.version,
      restoredAt: new Date().toISOString(),
      restoredFrom: snap.id,
    }, null, 2),
    'utf8'
  );
  return { ok: true, restored: true, backupId: snap.id, version: snap.version };
}

async function downloadAndApplyAiStudioUpdate() {
  const serverUrl = getEffectiveUpdateServerUrl();
  const backup = await createLocalPreUpdateBackup('Respaldo automático pre-actualización OTA');
  try {
    const raw = await fetchJsonOrText(`${serverUrl}/api/updates/bundle`, 30000);
    const bundle = JSON.parse(raw);
    if (!bundle || typeof bundle.html !== 'string' || !bundle.sha256) {
      throw new Error('El paquete recibido no contiene código válido.');
    }
    const computed = crypto.createHash('sha256').update(bundle.html, 'utf8').digest('hex');
    if (computed !== bundle.sha256) {
      throw new Error('Error de integridad SHA-256 al verificar la actualización remota.');
    }

    const { otaDir, liveHtmlPath, metaPath } = getOtaPaths();
    await fs.promises.mkdir(otaDir, { recursive: true });
    const tmpHtml = `${liveHtmlPath}.tmp`;
    await fs.promises.writeFile(tmpHtml, bundle.html, 'utf8');
    await fs.promises.rename(tmpHtml, liveHtmlPath);

    const meta = {
      sha256: bundle.sha256,
      version: String(bundle.version || '3.0.0'),
      updateType: bundle.updateType || (bundle.forceUpdate ? 'OBLIGATORIA' : 'OPCIONAL'),
      updatedAt: String(bundle.updatedAt || new Date().toISOString()),
      changelog: String(bundle.changelog || ''),
      appliedAt: new Date().toISOString(),
      backupId: backup ? backup.id : null,
      serverUrl,
    };
    await fs.promises.writeFile(metaPath, JSON.stringify(meta, null, 2), 'utf8');
    showDesktopUpdateNotification(
      `SCP ENTERPRISE v${meta.version} instalada`,
      `Actualización ${meta.updateType} aplicada con respaldo automático previo.`
    );
    return { ok: true, applied: true, autoBackedUp: Boolean(backup), ...meta };
  } catch (err) {
    if (backup && backup.id) {
      await restoreLocalBackup(backup.id).catch(() => {});
    }
    throw new Error(`${err.message} (Restauración automática ejecutada).`);
  }
}

function rollbackAiStudioUpdate() {
  const { liveHtmlPath, metaPath } = getOtaPaths();
  if (fs.existsSync(liveHtmlPath)) fs.unlinkSync(liveHtmlPath);
  if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
  return { ok: true, rolledBack: true };
}

function detectLocalDesktopJava() {
  return new Promise((resolve) => {
    execFile('java', ['-version'], { timeout: 6000 }, (err, stdout, stderr) => {
      if (err) {
        resolve({ installed: false, version: null, arch: process.arch });
        return;
      }
      const out = `${stderr || ''}\n${stdout || ''}`;
      const m = out.match(/version\s+"([^"]+)"/i);
      resolve({ installed: Boolean(m), version: m ? m[1] : 'detectado', arch: process.arch });
    });
  });
}

function isAllowedSatHostname(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (!host) return false;
  return (
    host === 'sat.gob.mx' ||
    host.endsWith('.sat.gob.mx') ||
    host === 'clouda.sat.gob.mx'
  );
}

function sendSingleHttpsSoapRequest(payload) {
  return new Promise((resolve, reject) => {
    const urlStr = String(payload?.url || '').trim();
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch (_e) {
      reject(new Error('URL SOAP inválida.'));
      return;
    }
    if (parsed.protocol !== 'https:' || !isAllowedSatHostname(parsed.hostname)) {
      reject(new Error('Solo se permiten peticiones SOAP HTTPS hacia dominios oficiales *.sat.gob.mx.'));
      return;
    }

    const body = String(payload?.body || payload?.xml || '');
    const rawAction = String(payload?.soapAction || '').replace(/^"|"$/g, '');
    const headers = {
      'Content-Type': 'text/xml; charset=utf-8',
      'Content-Length': Buffer.byteLength(body, 'utf8'),
      Connection: 'close',
      Accept: 'text/xml, application/xml, */*',
      'User-Agent': 'Mozilla/5.0 (compatible; SanchezConsultingPro/3.0)',
      ...(rawAction ? { SOAPAction: `"${rawAction}"` } : {}),
    };
    const authHeader = payload?.headers?.Authorization || payload?.authorization;
    if (typeof authHeader === 'string' && authHeader.trim()) {
      headers.Authorization = authHeader.trim();
    }

    const agent = new https.Agent({ keepAlive: false });
    const req = https.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        headers,
        agent,
        timeout: 35000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (d) => chunks.push(d));
        res.on('end', () => {
          resolve({
            ok: (res.statusCode || 500) >= 200 && (res.statusCode || 500) < 300,
            status: res.statusCode || 500,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Tiempo de espera agotado en solicitud SOAP SAT (${parsed.hostname}).`));
    });
    req.on('error', (err) => {
      const code = String(err?.code || '').toUpperCase();
      const msg = String(err?.message || '');
      if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
        reject(new Error(`No se pudo resolver el servidor del SAT (${parsed.hostname}). Verifique su conexión a Internet o DNS.`));
      } else if (code === 'ECONNRESET' || /socket hang up/i.test(msg)) {
        reject(new Error(`El servidor del SAT (${parsed.hostname}) cerró la conexión inesperadamente (ECONNRESET).`));
      } else if (code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT') {
        reject(new Error(`Tiempo de espera agotado al conectar con el SAT (${parsed.hostname}).`));
      } else if (code === 'ECONNREFUSED') {
        reject(new Error(`Conexión rechazada por el servidor del SAT (${parsed.hostname}).`));
      } else {
        reject(err);
      }
    });
    req.write(body, 'utf8');
    req.end();
  });
}

async function sendHttpsSoapRequest(payload) {
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await sendSingleHttpsSoapRequest(payload);
      if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < 3) {
        await new Promise((r) => setTimeout(r, 450 * attempt));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      const code = String(err?.code || '').toUpperCase();
      const msg = String(err?.message || '');
      const retryable =
        code === 'ECONNRESET' ||
        code === 'EPIPE' ||
        code === 'ETIMEDOUT' ||
        code === 'EAI_AGAIN' ||
        /socket hang up|econnreset|tiempo de espera/i.test(msg);
      if (attempt < 3 && retryable) {
        await new Promise((r) => setTimeout(r, 450 * attempt));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function probeSingleSatUrl(key, name, urlStr) {
  return new Promise((resolve) => {
    const start = Date.now();
    const parsed = new URL(urlStr);
    const agent = new https.Agent({ keepAlive: false });
    const req = https.request(
      {
        hostname: parsed.hostname,
        port: 443,
        path: `${parsed.pathname}?singleWsdl`,
        method: 'GET',
        agent,
        headers: { Connection: 'close', 'User-Agent': 'Mozilla/5.0 (compatible; SanchezConsultingPro/3.0)' },
        timeout: 9000,
      },
      (res) => {
        const tlsAuthorized = Boolean(res.socket && res.socket.authorized);
        res.resume();
        res.on('end', () => {
          resolve({
            key,
            name,
            url: urlStr,
            reachable: true,
            tlsAuthorized,
            httpStatus: res.statusCode || null,
            latencyMs: Date.now() - start,
          });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('Tiempo de espera agotado (9s)')));
    req.on('error', (err) => {
      resolve({
        key,
        name,
        url: urlStr,
        reachable: false,
        tlsAuthorized: false,
        httpStatus: null,
        latencyMs: Date.now() - start,
        error: err && err.message ? err.message : 'Error de red SAT',
      });
    });
    req.end();
  });
}

async function checkSatHealthDirect() {
  const targets = [
    ['autentica', 'Autenticación FIEL (WRAP)', 'https://cfdidescargamasivasolicitud.clouda.sat.gob.mx/Autenticacion/Autenticacion.svc'],
    ['solicita', 'Solicitud Descarga Masiva', 'https://cfdidescargamasivasolicitud.clouda.sat.gob.mx/SolicitaDescargaService.svc'],
    ['verifica', 'Verificación de Solicitud', 'https://cfdidescargamasivasolicitud.clouda.sat.gob.mx/VerificaSolicitudDescargaService.svc'],
    ['descarga', 'Descarga de Paquetes ZIP', 'https://cfdidescargamasiva.clouda.sat.gob.mx/DescargaMasivaService.svc'],
    ['consultaQr', 'Consulta Estatus CFDI (QR)', 'https://consultaqr.facturaelectronica.sat.gob.mx/ConsultaCFDIService.svc'],
  ];
  const endpoints = await Promise.all(targets.map(([k, n, u]) => probeSingleSatUrl(k, n, u)));
  const reachableCount = endpoints.filter((e) => e.reachable).length;
  const totalLatency = endpoints.reduce((s, e) => s + (e.reachable ? e.latencyMs : 0), 0);
  return {
    ok: reachableCount === endpoints.length,
    checkedAt: new Date().toISOString(),
    allReachable: reachableCount === endpoints.length,
    reachableCount,
    totalCount: endpoints.length,
    avgLatencyMs: reachableCount ? Math.round(totalLatency / reachableCount) : 0,
    endpoints,
  };
}

function decryptSatPrivateKeyNative(payload) {
  const keyB64 = String(payload?.keyBase64 || '').replace(/\s+/g, '');
  const password = String(payload?.password || '');
  if (!keyB64 || !password) {
    throw new Error('Se requieren la llave privada (.key) y su contraseña.');
  }
  const keyRaw = Buffer.from(keyB64, 'base64');
  const probe = keyRaw.subarray(0, 64).toString('utf8');
  const isPem = probe.includes('-----BEGIN');
  const attempts = isPem
    ? [() => crypto.createPrivateKey({ key: keyRaw, format: 'pem', passphrase: password })]
    : [
        () => crypto.createPrivateKey({ key: keyRaw, format: 'der', type: 'pkcs8', passphrase: password }),
        () => crypto.createPrivateKey({ key: keyRaw, format: 'der', type: 'pkcs1', passphrase: password }),
      ];
  for (const fn of attempts) {
    try {
      const keyObj = fn();
      return { pem: keyObj.export({ type: 'pkcs8', format: 'pem' }).toString() };
    } catch (_e) {}
  }
  throw new Error('Contraseña incorrecta o archivo .key inválido.');
}

function sanitizeFilename(rawName, fallback = 'archivo') {
  const base = path.basename(String(rawName || fallback));
  const clean = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  return clean || fallback;
}

function buildFilterList(kinds) {
  const requested = Array.isArray(kinds) && kinds.length ? kinds : ['pdf', 'cer', 'key'];
  const filters = [];
  for (const k of requested) {
    const key = String(k || '').toLowerCase().trim();
    if (FILE_FILTER_PRESETS[key]) filters.push(FILE_FILTER_PRESETS[key]);
  }
  if (!filters.length) {
    filters.push(FILE_FILTER_PRESETS.pdf, FILE_FILTER_PRESETS.cer, FILE_FILTER_PRESETS.key);
  }
  return filters;
}

async function handleOpenNativeFiles(win, options = {}) {
  const filters = buildFilterList(options.types || ['pdf', 'cer', 'key']);
  const allowMultiple = Boolean(options.multiple);
  const res = await dialog.showOpenDialog(win, {
    title: String(options.title || 'Seleccionar Archivo(s) — Sanchez Consulting and Projections'),
    properties: allowMultiple ? ['openFile', 'multiSelections'] : ['openFile'],
    filters,
  });

  if (res.canceled || !Array.isArray(res.filePaths) || !res.filePaths.length) {
    return { canceled: true, files: [] };
  }

  const files = [];
  for (const filePath of res.filePaths) {
    const stat = await fs.promises.stat(filePath);
    if (stat.size > MAX_IO_BYTES) {
      throw new Error(`El archivo "${path.basename(filePath)}" excede el límite permitido de 50 MB.`);
    }
    const buf = await fs.promises.readFile(filePath);
    files.push({
      name: path.basename(filePath),
      ext: path.extname(filePath).toLowerCase(),
      size: buf.length,
      base64: buf.toString('base64'),
    });
  }
  return { canceled: false, files };
}

async function handleSaveNativeFile(win, options = {}) {
  const safeName = sanitizeFilename(options.defaultName, 'Entregable_SCP.pdf');
  const fileType = String(options.fileType || path.extname(safeName).replace('.', '') || 'pdf').toLowerCase();
  const filter = FILE_FILTER_PRESETS[fileType] || FILE_FILTER_PRESETS.pdf;
  const b64 = String(options.base64 || '');
  if (!b64) throw new Error('No se recibió contenido binario para guardar.');

  const buf = Buffer.from(b64, 'base64');
  if (buf.length > MAX_IO_BYTES) {
    throw new Error('El archivo excede el límite permitido de 50 MB.');
  }

  const res = await dialog.showSaveDialog(win, {
    title: String(options.title || 'Guardar Documento — Sanchez Consulting and Projections'),
    defaultPath: safeName,
    filters: [filter],
  });

  if (res.canceled || !res.filePath) {
    return { canceled: true };
  }

  await fs.promises.writeFile(res.filePath, buf);
  return {
    canceled: false,
    fileName: path.basename(res.filePath),
    savedPath: res.filePath,
  };
}

async function handleExportSignedFolder(win, payload = {}) {
  const folderName = sanitizeFilename(payload.folderName || 'Documentos_Firmados_SCP', 'Documentos_Firmados_SCP');
  const items = Array.isArray(payload.files) ? payload.files : [];
  if (!items.length) {
    throw new Error('No hay archivos preparados para exportar.');
  }

  const res = await dialog.showOpenDialog(win, {
    title: 'Seleccionar Carpeta Destino para Documentos Firmados — Sanchez Consulting and Projections',
    properties: ['openDirectory', 'createDirectory'],
  });

  if (res.canceled || !Array.isArray(res.filePaths) || !res.filePaths[0]) {
    return { canceled: true };
  }

  const baseDir = path.resolve(res.filePaths[0]);
  const targetFolder = path.resolve(baseDir, folderName);
  if (!targetFolder.startsWith(baseDir + path.sep)) {
    throw new Error('Ruta de carpeta destino inválida.');
  }

  await fs.promises.mkdir(targetFolder, { recursive: true });
  const written = [];
  for (const item of items) {
    const safeFile = sanitizeFilename(item && item.name, 'documento.bin');
    const destPath = path.resolve(targetFolder, safeFile);
    if (!destPath.startsWith(targetFolder + path.sep)) {
      throw new Error(`Nombre de archivo no permitido: ${safeFile}`);
    }
    const buf = item.base64
      ? Buffer.from(String(item.base64), 'base64')
      : Buffer.from(String(item.text || ''), 'utf8');
    if (buf.length > MAX_IO_BYTES) {
      throw new Error(`El archivo "${safeFile}" excede el límite de 50 MB.`);
    }
    await fs.promises.writeFile(destPath, buf);
    written.push(safeFile);
  }

  return {
    canceled: false,
    folderPath: targetFolder,
    files: written,
  };
}

let mainWindow = null;

function createWindow() {
  const iconPath = path.join(__dirname, '..', 'icon.ico');
  const edInfo = getEditionInfo();
  const editionBadge = edInfo.edition === 'CLIENT' ? 'Edición Cliente' : 'Edición Creador';
  const archBadge = edInfo.arch === 'ia32' ? '32 bits' : '64 bits';
  const win = new BrowserWindow({
    width: 1366,
    height: 850,
    minWidth: 1024,
    minHeight: 700,
    title: `FISCACONTA•v3.0.0 — ${editionBadge} (${archBadge}) · SANCHEZ CONSULTING AND PROJECTIONS S.A.S. DE C.V.`,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      devTools: !app.isPackaged,
    },
  });

  if (app.isPackaged) {
    win.removeMenu();
    win.webContents.on('devtools-opened', () => {
      win.webContents.closeDevTools();
    });
    win.webContents.on('before-input-event', (event, input) => {
      const key = String(input.key || '').toUpperCase();
      const ctrlOrMeta = Boolean(input.control || input.meta);
      if (
        key === 'F12' ||
        (ctrlOrMeta && input.shift && (key === 'I' || key === 'J' || key === 'C')) ||
        (ctrlOrMeta && key === 'U')
      ) {
        event.preventDefault();
      }
    });
  }

  win.maximize();
  win.loadFile(resolveAppEntryPath());
  mainWindow = win;
  return win;
}

async function backgroundOtaSyncCheck() {
  if (!BUNDLED_EDITION.autoUpdateOnStart) return;
  try {
    const check = await checkForUpdatesFromAiStudio();
    let showcase = null;
    try {
      const showcaseRaw = await fetchJsonOrText(`${check.serverUrl}/api/v1/public/showcase`, 10000);
      showcase = JSON.parse(showcaseRaw);
    } catch (_e) {}
    if (check.updateAvailable && check.remote) {
      const kind = check.remote.forceUpdate || check.remote.updateType === 'OBLIGATORIA' ? 'OBLIGATORIA' : 'OPCIONAL';
      showDesktopUpdateNotification(
        `FISCACONTA•v3.0.0: Actualización ${kind} v${check.remote.version}`,
        check.remote.changelog || 'Nueva versión disponible en el canal centralizado.'
      );
      if (kind === 'OBLIGATORIA') {
        const applied = await downloadAndApplyAiStudioUpdate().catch(() => null);
        if (applied && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('ota-update-status', { ...check, showcase, autoApplied: true, applied });
          return;
        }
      }
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('ota-update-status', { ...check, showcase });
    }
  } catch (_err) {
    // Offline fallback: la app opera normalmente con el respaldo local
  }
}

app.whenReady().then(() => {
  ipcMain.on('get-edition-info-sync', (event) => {
    event.returnValue = getEditionInfo();
  });
  ipcMain.handle('get-edition-info', async () => getEditionInfo());
  ipcMain.handle('set-update-server-url', async (_event, url) => {
    const cleanUrl = validateSyncServerUrl(url);
    const { configPath } = getOtaPaths();
    await fs.promises.writeFile(configPath, JSON.stringify({ updateServerUrl: cleanUrl }, null, 2), 'utf8');
    return { ok: true, updateServerUrl: cleanUrl };
  });
  ipcMain.handle('ota-check-updates', async () => checkForUpdatesFromAiStudio());
  ipcMain.handle('ota-apply-update', async () => downloadAndApplyAiStudioUpdate());
  ipcMain.handle('ota-rollback-update', async () => restoreLocalBackup());
  ipcMain.handle('ota-reload-app', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    if (win && !win.isDestroyed()) {
      await win.loadFile(resolveAppEntryPath());
    }
    return { ok: true };
  });
  ipcMain.handle('desktop-notify', async (_event, payload) => {
    showDesktopUpdateNotification(String(payload?.title || 'SCP ENTERPRISE'), String(payload?.body || ''));
    return { ok: true };
  });
  ipcMain.handle('desktop-java-detect', async () => detectLocalDesktopJava());

  ipcMain.handle('sat-soap-request', async (_event, payload) => sendHttpsSoapRequest(payload));
  ipcMain.handle('sat-health-check', async () => checkSatHealthDirect());
  ipcMain.handle('sat-decrypt-key', async (_event, payload) => decryptSatPrivateKeyNative(payload));
  ipcMain.handle('open-native-files', async (event, options) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return handleOpenNativeFiles(win, options);
  });
  ipcMain.handle('save-native-file', async (event, options) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return handleSaveNativeFile(win, options);
  });
  ipcMain.handle('export-signed-folder', async (event, payload) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return handleExportSignedFolder(win, payload);
  });

  createWindow();

  setTimeout(() => {
    backgroundOtaSyncCheck();
  }, 3500);

  const pollMs = Number(BUNDLED_EDITION.pollIntervalMs) >= 60000 ? Number(BUNDLED_EDITION.pollIntervalMs) : 300000;
  setInterval(backgroundOtaSyncCheck, pollMs);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
