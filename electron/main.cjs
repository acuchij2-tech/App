const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const https = require('node:https');
const http = require('node:http');

const DEFAULT_PROD_AI_STUDIO_URL = 'https://ais-pre-oisixrkshavafjibiwpok5-261154205272.us-west2.run.app';
const DEFAULT_DEV_AI_STUDIO_URL = 'https://ais-dev-oisixrkshavafjibiwpok5-261154205272.us-west2.run.app';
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
    productName: 'Sanchez Consulting Creador',
    bundledVersion: '2.6.0',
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
  return {
    otaDir,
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
      if (saved && saved.updateServerUrl) {
        return validateSyncServerUrl(saved.updateServerUrl);
      }
    } catch (_e) {}
  }
  try {
    return validateSyncServerUrl(BUNDLED_EDITION.updateServerUrl || DEFAULT_PROD_AI_STUDIO_URL);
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
        ? `Sanchez Consulting Cliente (${BUNDLED_EDITION.arch === 'ia32' ? '32 bits' : '64 bits'})`
        : `Sanchez Consulting Creador (${BUNDLED_EDITION.arch === 'ia32' ? '32 bits' : '64 bits'})`,
    updateServerUrl: getEffectiveUpdateServerUrl(),
    devServerUrl: BUNDLED_EDITION.devServerUrl || DEFAULT_DEV_AI_STUDIO_URL,
    localVersion: (isLiveUpdated && meta?.version) || BUNDLED_EDITION.bundledVersion || '2.6.0',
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
          'User-Agent': `SanchezConsulting-${BUNDLED_EDITION.edition}-${BUNDLED_EDITION.arch}/2.6`,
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

async function downloadAndApplyAiStudioUpdate() {
  const serverUrl = getEffectiveUpdateServerUrl();
  const raw = await fetchJsonOrText(`${serverUrl}/api/updates/bundle`, 30000);
  const bundle = JSON.parse(raw);
  if (!bundle || typeof bundle.html !== 'string' || !bundle.sha256) {
    throw new Error('El paquete recibido desde Google AI Studio no contiene código válido.');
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
    version: String(bundle.version || '2.6.0'),
    updatedAt: String(bundle.updatedAt || new Date().toISOString()),
    changelog: String(bundle.changelog || ''),
    appliedAt: new Date().toISOString(),
    serverUrl,
  };
  await fs.promises.writeFile(metaPath, JSON.stringify(meta, null, 2), 'utf8');
  return { ok: true, applied: true, ...meta };
}

function rollbackAiStudioUpdate() {
  const { liveHtmlPath, metaPath } = getOtaPaths();
  if (fs.existsSync(liveHtmlPath)) fs.unlinkSync(liveHtmlPath);
  if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
  return { ok: true, rolledBack: true };
}

function resolveNativeMachineId() {
  try {
    const { machineIdSync } = require('node-machine-id');
    const id = machineIdSync(true);
    if (id && String(id).trim()) {
      return String(id).trim();
    }
  } catch (_err) {}
  const fallbackRaw = [
    os.hostname(),
    os.platform(),
    os.arch(),
    (os.cpus()[0] && os.cpus()[0].model) || '',
    os.totalmem(),
  ].join('|');
  return crypto.createHash('sha256').update(fallbackRaw).digest('hex');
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

function sendHttpsSoapRequest(payload) {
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
    const headers = {
      'Content-Type': 'text/xml; charset=utf-8',
      'Content-Length': Buffer.byteLength(body, 'utf8'),
      ...(payload?.soapAction ? { SOAPAction: String(payload.soapAction) } : {}),
    };

    const req = https.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        headers,
        timeout: 30000,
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
      req.destroy(new Error('Tiempo de espera agotado en solicitud SOAP SAT.'));
    });
    req.on('error', (err) => reject(err));
    req.write(body, 'utf8');
    req.end();
  });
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
    title: `SANCHEZ CONSULTING AND PROJECTIONS — ${editionBadge} (${archBadge})`,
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
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('ota-update-status', check);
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
  ipcMain.handle('ota-rollback-update', async () => rollbackAiStudioUpdate());
  ipcMain.handle('ota-reload-app', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    if (win && !win.isDestroyed()) {
      await win.loadFile(resolveAppEntryPath());
    }
    return { ok: true };
  });

  ipcMain.handle('get-machine-id', async () => resolveNativeMachineId());
  ipcMain.handle('sat-soap-request', async (_event, payload) => sendHttpsSoapRequest(payload));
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
