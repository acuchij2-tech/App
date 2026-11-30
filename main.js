import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import os from 'node:os';
import crypto from 'node:crypto';
import https from 'node:https';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);

function resolveNativeMachineId() {
  try {
    const { machineIdSync } = require('node-machine-id');
    const id = machineIdSync(true);
    if (id && String(id).trim()) {
      return String(id).trim();
    }
  } catch (err) {
    // Fallback deterministic OS fingerprint if native registry/sysfs lookup fails
  }
  const fallbackRaw = [
    os.hostname(),
    os.platform(),
    os.arch(),
    (os.cpus()[0] && os.cpus()[0].model) || '',
    os.totalmem(),
  ].join('|');
  return crypto.createHash('sha256').update(fallbackRaw).digest('hex');
}

function sendHttpsSoapRequest(payload) {
  return new Promise((resolve, reject) => {
    const urlStr = String(payload?.url || '');
    if (!urlStr.startsWith('https://')) {
      reject(new Error('Solo se permiten peticiones SOAP seguras vía HTTPS.'));
      return;
    }

    const parsed = new URL(urlStr);
    const body = String(payload?.body || payload?.xml || '');
    const headers = {
      'Content-Type': 'text/xml; charset=utf-8',
      'Content-Length': Buffer.byteLength(body, 'utf8'),
      ...(payload?.soapAction ? { SOAPAction: String(payload.soapAction) } : {}),
      ...(payload?.headers && typeof payload.headers === 'object' ? payload.headers : {}),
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

function createWindow() {
  const win = new BrowserWindow({
    width: 1366,
    height: 850,
    title: 'SANCHEZ CONSULTING AND PROJECTIONS - Sistema Contable y Fiscal',
    icon: path.join(__dirname, 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  win.maximize();
  win.loadFile('www/index.html');
}

app.whenReady().then(() => {
  ipcMain.handle('get-machine-id', async () => resolveNativeMachineId());
  ipcMain.handle('sat-soap-request', async (_event, payload) => sendHttpsSoapRequest(payload));
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
