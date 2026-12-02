import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname);

export const DEFAULT_AI_STUDIO_PROD_URL =
  process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
    ? process.env.APP_URL.replace(/\/+$/, '')
    : 'https://ais-pre-thprngtsku4esyxucch7sw-261154205272.us-west2.run.app';

export const DEFAULT_AI_STUDIO_DEV_URL =
  'https://ais-dev-thprngtsku4esyxucch7sw-261154205272.us-west2.run.app';

const RELEASE_META_PATH = path.resolve(ROOT_DIR, 'updates-release.json');
const CREATOR_AUTH_PATH = path.resolve(ROOT_DIR, '.creator-sync-auth.json');
const TOKEN_SIGNING_SECRET =
  process.env.CREATOR_TOKEN_SECRET || crypto.randomBytes(32).toString('hex');

export type PackageTargetId =
  | 'win-creator-x64'
  | 'win-creator-ia32'
  | 'win-client-x64'
  | 'win-client-ia32'
  | 'win-all-suite'
  | 'android-apk-studio'
  | 'android-pwa-bundle';

const UPDATES_BACKUP_DIR = path.resolve(ROOT_DIR, '.scp-data', 'update-backups');
const UPDATE_NOTIFICATIONS_PATH = path.resolve(ROOT_DIR, '.scp-data', 'update-notifications.json');

export type UpdateType = 'OPCIONAL' | 'OBLIGATORIA';

export interface ReleaseMetadata {
  version: string;
  changelog: string;
  aiStudioProdUrl: string;
  aiStudioDevUrl: string;
  forceUpdate: boolean;
  updateType: UpdateType;
  publishedAt: string;
}

export interface LiveUpdateManifest extends ReleaseMetadata {
  appName: string;
  channel: string;
  sha256: string;
  sizeBytes: number;
  updatedAt: string;
  channels: {
    web: boolean;
    desktop: boolean;
    email: boolean;
  };
  backupPolicy: {
    autoBackupBeforeApply: boolean;
    autoRestoreOnFailure: boolean;
  };
  endpoints: {
    manifest: string;
    bundle: string;
    latest?: string;
    version?: string;
  };
}

export interface UpdateBackupEntry {
  id: string;
  createdAt: string;
  reason: string;
  version: string;
  indexHtmlSha256: string;
  hasDbSnapshot: boolean;
}

export interface UpdateNotificationRecord {
  id: string;
  version: string;
  updateType: UpdateType;
  channels: Array<'WEB' | 'ESCRITORIO' | 'CORREO'>;
  emailStatus: 'ENVIADO_WEBHOOK' | 'PENDIENTE_SMTP_HOST' | 'ERROR';
  emailTarget: string;
  detail: string;
  createdAt: string;
}

function assertInsideRoot(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  if (!resolved.startsWith(ROOT_DIR + path.sep)) {
    throw new Error('Ruta fuera del directorio permitido.');
  }
  return resolved;
}

function readRootFileBuffer(relPath: string): Buffer {
  const full = assertInsideRoot(path.join(ROOT_DIR, relPath));
  return fs.readFileSync(full);
}

function readRootFileText(relPath: string): string {
  return readRootFileBuffer(relPath).toString('utf8');
}

function readOptionalRootOrFallback(relPath: string, fallbackText: string): string {
  const full = assertInsideRoot(path.join(ROOT_DIR, relPath));
  if (fs.existsSync(full)) {
    return fs.readFileSync(full, 'utf8');
  }
  return fallbackText;
}

const EMBEDDED_NSIS_INSTALLER_NSH = `; FISCACONTA•v3.0.0 — Script NSIS Empresarial (Windows 32/64 bits)
!macro customInit
  ClearErrors
!macroend
!macro customInstall
  nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\\resources\\app.asar.unpacked\\build\\check-windows-deps.ps1" -AutoInstall'
!macroend
!macro customUnInstall
  DetailPrint "Desinstalando FISCACONTA•v3.0.0 de manera segura..."
!macroend
`;

const EMBEDDED_CHECK_WINDOWS_DEPS_PS1 = `param([switch]$Json, [switch]$AutoInstall)
$results = @()
$wv = Get-ItemProperty -Path "HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" -ErrorAction SilentlyContinue
$results += [pscustomobject]@{ id = "webview2"; installed = [bool]$wv; version = if ($wv) { $wv.pv } else { "" } }
$vc = Get-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\VisualStudio\\14.0\\VC\\Runtimes\\x64" -ErrorAction SilentlyContinue
$results += [pscustomobject]@{ id = "vcredist"; installed = [bool]$vc; version = if ($vc) { $vc.Version } else { "" } }
if ($AutoInstall) {
  if (-not $wv) { winget install --id Microsoft.EdgeWebView2Runtime --silent --accept-package-agreements --accept-source-agreements }
  if (-not $vc) { winget install --id Microsoft.VCRedist.2015+.x64 --silent --accept-package-agreements --accept-source-agreements }
}
if ($Json) { $results | ConvertTo-Json -Compress }
`;

const EMBEDDED_SIGN_WINDOWS_PS1 = `param([string]$TargetExe, [string]$PfxPath = $env:CSC_LINK, [string]$PfxPass = $env:CSC_KEY_PASSWORD)
if (-not $TargetExe -or -not (Test-Path $TargetExe)) { throw "Archivo destino no encontrado." }
if (-not $PfxPath -or -not (Test-Path $PfxPath)) { Write-Host "Configure CSC_LINK y CSC_KEY_PASSWORD para firmar con Authenticode SHA-256."; exit 0 }
signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /f "$PfxPath" /p "$PfxPass" "$TargetExe"
`;

function isPrivateIpOrLoopback(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (/^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (h === '0.0.0.0' || h === '::' || h === '[::]') return true;
  return false;
}

export function validateSyncUrl(rawUrl: unknown, fallback: string): string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return fallback;
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('La URL de sincronización con Google AI Studio no es válida.');
  }
  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol === 'https:') {
    if (isPrivateIpOrLoopback(parsed.hostname)) {
      throw new Error('Dirección IP privada no permitida en la URL de sincronización.');
    }
    return parsed.origin;
  }
  if (parsed.protocol === 'http:' && isLocal) {
    return parsed.origin;
  }
  throw new Error('Solo se permiten URLs HTTPS seguras (o localhost en desarrollo).');
}

export function syncWwwIndexHtml(): { sha256: string; sizeBytes: number; mtimeIso: string } {
  const indexPath = assertInsideRoot(path.join(ROOT_DIR, 'index.html'));
  const wwwDir = assertInsideRoot(path.join(ROOT_DIR, 'www'));
  const wwwIndexPath = assertInsideRoot(path.join(wwwDir, 'index.html'));
  const htmlBuf = fs.readFileSync(indexPath);
  const sha256 = crypto.createHash('sha256').update(htmlBuf).digest('hex');
  const stat = fs.statSync(indexPath);

  fs.mkdirSync(wwwDir, { recursive: true });
  let needsCopy = true;
  if (fs.existsSync(wwwIndexPath)) {
    const existingHash = crypto.createHash('sha256').update(fs.readFileSync(wwwIndexPath)).digest('hex');
    needsCopy = existingHash !== sha256;
  }
  if (needsCopy) {
    fs.writeFileSync(wwwIndexPath, htmlBuf);
  }
  return {
    sha256,
    sizeBytes: htmlBuf.length,
    mtimeIso: stat.mtime.toISOString(),
  };
}

function readReleaseMetadata(): ReleaseMetadata {
  const defaults: ReleaseMetadata = {
    version: '3.0.0',
    changelog: 'SCP ENTERPRISE SaaS v3.0: API-First OpenAPI 3.0, JWT/Argon2id/AES-256-GCM, Multiempresa, Java Engine, Instaladores Win32/64 y Panel Maestro.',
    aiStudioProdUrl: DEFAULT_AI_STUDIO_PROD_URL,
    aiStudioDevUrl: DEFAULT_AI_STUDIO_DEV_URL,
    forceUpdate: false,
    updateType: 'OPCIONAL',
    publishedAt: new Date().toISOString(),
  };
  if (!fs.existsSync(RELEASE_META_PATH)) return defaults;
  try {
    const raw = JSON.parse(fs.readFileSync(RELEASE_META_PATH, 'utf8')) as Partial<ReleaseMetadata>;
    const rawProd =
      typeof raw.aiStudioProdUrl === 'string' && !raw.aiStudioProdUrl.includes('oisixrkshavafjibiwpok5')
        ? raw.aiStudioProdUrl
        : defaults.aiStudioProdUrl;
    const rawDev =
      typeof raw.aiStudioDevUrl === 'string' && !raw.aiStudioDevUrl.includes('oisixrkshavafjibiwpok5')
        ? raw.aiStudioDevUrl
        : defaults.aiStudioDevUrl;
    const forceUpdate = Boolean(raw.forceUpdate) || raw.updateType === 'OBLIGATORIA';
    return {
      version: typeof raw.version === 'string' && raw.version.trim() ? raw.version.trim() : defaults.version,
      changelog: typeof raw.changelog === 'string' && raw.changelog.trim() ? raw.changelog.trim() : defaults.changelog,
      aiStudioProdUrl: validateSyncUrl(rawProd, defaults.aiStudioProdUrl),
      aiStudioDevUrl: validateSyncUrl(rawDev, defaults.aiStudioDevUrl),
      forceUpdate,
      updateType: forceUpdate ? 'OBLIGATORIA' : 'OPCIONAL',
      publishedAt: typeof raw.publishedAt === 'string' && raw.publishedAt ? raw.publishedAt : defaults.publishedAt,
    };
  } catch {
    return defaults;
  }
}

export function getLiveUpdateManifest(requestOrigin?: string): LiveUpdateManifest {
  const synced = syncWwwIndexHtml();
  const meta = readReleaseMetadata();
  const prodUrl = meta.aiStudioProdUrl || (requestOrigin ? validateSyncUrl(requestOrigin, DEFAULT_AI_STUDIO_PROD_URL) : DEFAULT_AI_STUDIO_PROD_URL);
  const webhookSet = Boolean((process.env.SMTP_WEBHOOK_URL || '').trim());
  return {
    appName: 'FISCACONTA•v3.0.0',
    channel: 'production',
    version: meta.version,
    changelog: meta.changelog,
    aiStudioProdUrl: prodUrl,
    aiStudioDevUrl: meta.aiStudioDevUrl,
    forceUpdate: meta.forceUpdate,
    updateType: meta.updateType,
    publishedAt: meta.publishedAt,
    sha256: synced.sha256,
    sizeBytes: synced.sizeBytes,
    updatedAt: synced.mtimeIso,
    channels: {
      web: true,
      desktop: true,
      email: webhookSet,
    },
    backupPolicy: {
      autoBackupBeforeApply: true,
      autoRestoreOnFailure: true,
    },
    endpoints: {
      manifest: '/api/updates/manifest',
      bundle: '/api/updates/bundle',
      latest: '/latest.json',
      version: '/version.json',
    },
  };
}

export function syncStaticManifestFiles(requestOrigin?: string): LiveUpdateManifest {
  const manifest = getLiveUpdateManifest(requestOrigin);
  const publicDir = assertInsideRoot(path.join(ROOT_DIR, 'public'));
  fs.mkdirSync(publicDir, { recursive: true });
  const serialized = JSON.stringify(manifest, null, 2) + '\n';
  for (const fileName of ['latest.json', 'version.json']) {
    const outPath = assertInsideRoot(path.join(publicDir, fileName));
    const current = fs.existsSync(outPath) ? fs.readFileSync(outPath, 'utf8') : '';
    if (current !== serialized) {
      fs.writeFileSync(outPath, serialized, 'utf8');
    }
  }
  return manifest;
}

export function getLiveUpdateBundle(requestOrigin?: string) {
  const manifest = getLiveUpdateManifest(requestOrigin);
  const html = readRootFileText('index.html');
  let manifestWebmanifest = '';
  try {
    manifestWebmanifest = readRootFileText('public/manifest.webmanifest');
  } catch {
    manifestWebmanifest = '';
  }
  return {
    ...manifest,
    html,
    manifestWebmanifest,
  };
}

// ============================================================================
// Autenticación de Creador para Publicación de Etiquetas OTA
// ============================================================================
function scryptHashPasscode(passcode: string, saltHex: string): string {
  return crypto.scryptSync(passcode, saltHex, 64).toString('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getCreatorAuthStatus(): { configuredViaEnv: boolean; claimed: boolean } {
  const envKey = (process.env.CREATOR_SYNC_KEY || '').trim();
  const claimedFile = fs.existsSync(CREATOR_AUTH_PATH);
  return {
    configuredViaEnv: Boolean(envKey),
    claimed: Boolean(envKey) || claimedFile,
  };
}

export function claimCreatorPasscode(passcode: string): { token: string; expiresInSec: number } {
  const envKey = (process.env.CREATOR_SYNC_KEY || '').trim();
  if (envKey) {
    throw new Error('La clave del Creador ya está configurada en las variables de entorno del servidor.');
  }
  if (fs.existsSync(CREATOR_AUTH_PATH)) {
    throw new Error('El acceso del Creador ya fue reclamado. Inicie sesión con su clave maestra.');
  }
  const clean = String(passcode || '').trim();
  if (clean.length < 8) {
    throw new Error('La clave de publicación del Creador debe tener al menos 8 caracteres.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = scryptHashPasscode(clean, salt);
  fs.writeFileSync(
    CREATOR_AUTH_PATH,
    JSON.stringify({ salt, hash, claimedAt: new Date().toISOString() }, null, 2),
    { mode: 0o600 }
  );
  return issueCreatorToken();
}

export function loginCreatorPasscode(passcode: string): { token: string; expiresInSec: number } {
  const clean = String(passcode || '').trim();
  if (!clean) {
    throw new Error('Ingrese la clave de publicación del Creador.');
  }
  const envKey = (process.env.CREATOR_SYNC_KEY || '').trim();
  if (envKey) {
    if (!safeEqualHex(clean, envKey)) {
      throw new Error('Clave del Creador incorrecta.');
    }
    return issueCreatorToken();
  }
  if (!fs.existsSync(CREATOR_AUTH_PATH)) {
    throw new Error('Aún no se ha configurado la clave de publicación del Creador.');
  }
  const stored = JSON.parse(fs.readFileSync(CREATOR_AUTH_PATH, 'utf8')) as { salt: string; hash: string };
  const candidate = scryptHashPasscode(clean, stored.salt);
  if (!safeEqualHex(candidate, stored.hash)) {
    throw new Error('Clave del Creador incorrecta.');
  }
  return issueCreatorToken();
}

function issueCreatorToken(): { token: string; expiresInSec: number } {
  const expiresInSec = 12 * 3600;
  const payload = {
    role: 'CREATOR',
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + expiresInSec,
    jti: crypto.randomBytes(8).toString('hex'),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SIGNING_SECRET).update(encoded).digest('base64url');
  return { token: `${encoded}.${sig}`, expiresInSec };
}

export function verifyCreatorBearerToken(authHeader: string | undefined): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', TOKEN_SIGNING_SECRET).update(encoded).digest('base64url');
  if (!safeEqualHex(sig, expectedSig)) return false;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as { role?: string; exp?: number };
    return payload.role === 'CREATOR' && typeof payload.exp === 'number' && payload.exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

export function createPreUpdateBackup(reason = 'Pre-actualización automática'): UpdateBackupEntry {
  fs.mkdirSync(UPDATES_BACKUP_DIR, { recursive: true, mode: 0o700 });
  const prevMeta = readReleaseMetadata();
  const indexBuf = readRootFileBuffer('index.html');
  const sha = crypto.createHash('sha256').update(indexBuf).digest('hex');
  const id = `UPD-BAK-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const dbPath = path.resolve(ROOT_DIR, '.scp-data', 'enterprise-db.json');
  const dbText = fs.existsSync(dbPath) ? fs.readFileSync(dbPath, 'utf8') : null;

  const snapshot = {
    id,
    createdAt: new Date().toISOString(),
    reason,
    version: prevMeta.version,
    releaseMeta: prevMeta,
    indexHtmlSha256: sha,
    indexHtmlBase64: indexBuf.toString('base64'),
    dbJson: dbText,
  };
  const outPath = path.resolve(UPDATES_BACKUP_DIR, `${id}.json`);
  if (!outPath.startsWith(UPDATES_BACKUP_DIR + path.sep)) {
    throw new Error('Ruta de respaldo de actualización inválida.');
  }
  fs.writeFileSync(outPath, JSON.stringify(snapshot), { mode: 0o600 });

  // Mantener máximo 20 snapshots recientes
  const files = fs
    .readdirSync(UPDATES_BACKUP_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .reverse();
  for (const old of files.slice(20)) {
    fs.unlinkSync(path.join(UPDATES_BACKUP_DIR, old));
  }

  return {
    id,
    createdAt: snapshot.createdAt,
    reason,
    version: snapshot.version,
    indexHtmlSha256: sha,
    hasDbSnapshot: Boolean(dbText),
  };
}

export function listUpdateBackups(): UpdateBackupEntry[] {
  if (!fs.existsSync(UPDATES_BACKUP_DIR)) return [];
  const files = fs
    .readdirSync(UPDATES_BACKUP_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .reverse();
  const list: UpdateBackupEntry[] = [];
  for (const f of files.slice(0, 20)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(UPDATES_BACKUP_DIR, f), 'utf8')) as {
        id: string;
        createdAt: string;
        reason: string;
        version: string;
        indexHtmlSha256: string;
        dbJson?: string | null;
      };
      list.push({
        id: parsed.id,
        createdAt: parsed.createdAt,
        reason: parsed.reason,
        version: parsed.version,
        indexHtmlSha256: parsed.indexHtmlSha256,
        hasDbSnapshot: Boolean(parsed.dbJson),
      });
    } catch {
      // ignore corrupt
    }
  }
  return list;
}

export function restoreUpdateBackup(backupId: string): {
  restored: boolean;
  id: string;
  version: string;
  restoredAt: string;
} {
  const safeId = String(backupId || '').replace(/[^A-Za-z0-9._-]/g, '');
  const target = path.resolve(UPDATES_BACKUP_DIR, `${safeId}.json`);
  if (!safeId || !target.startsWith(UPDATES_BACKUP_DIR + path.sep) || !fs.existsSync(target)) {
    throw new Error('Respaldo de actualización no encontrado.');
  }
  const snap = JSON.parse(fs.readFileSync(target, 'utf8')) as {
    id: string;
    version: string;
    releaseMeta?: ReleaseMetadata;
    indexHtmlSha256: string;
    indexHtmlBase64: string;
    dbJson?: string | null;
  };
  const buf = Buffer.from(snap.indexHtmlBase64, 'base64');
  const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
  if (actualSha !== snap.indexHtmlSha256) {
    throw new Error('El respaldo falló la verificación SHA-256.');
  }
  fs.writeFileSync(assertInsideRoot(path.join(ROOT_DIR, 'index.html')), buf);
  syncWwwIndexHtml();
  if (snap.releaseMeta) {
    fs.writeFileSync(RELEASE_META_PATH, JSON.stringify(snap.releaseMeta, null, 2), 'utf8');
  }
  if (snap.dbJson) {
    const dbPath = path.resolve(ROOT_DIR, '.scp-data', 'enterprise-db.json');
    fs.writeFileSync(dbPath, snap.dbJson, { mode: 0o600 });
  }
  return {
    restored: true,
    id: snap.id,
    version: snap.version,
    restoredAt: new Date().toISOString(),
  };
}

export function getUpdateNotifications(): UpdateNotificationRecord[] {
  if (!fs.existsSync(UPDATE_NOTIFICATIONS_PATH)) return [];
  try {
    return JSON.parse(fs.readFileSync(UPDATE_NOTIFICATIONS_PATH, 'utf8')) as UpdateNotificationRecord[];
  } catch {
    return [];
  }
}

export async function dispatchUpdateNotifications(params: {
  manifest: LiveUpdateManifest;
  recipients: string[];
  webhookUrl?: string;
}): Promise<UpdateNotificationRecord> {
  const webhook = validateSyncUrl(
    params.webhookUrl || process.env.SMTP_WEBHOOK_URL || '',
    ''
  ).trim();
  let emailStatus: UpdateNotificationRecord['emailStatus'] = 'PENDIENTE_SMTP_HOST';
  let detail = `Notificación preparada para ${params.recipients.length} cuenta(s) vía Web y Escritorio.`;

  if (webhook) {
    try {
      const resp = await fetch(webhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'SCP-ENTERPRISE/3.0' },
        body: JSON.stringify({
          event: 'SCP_UPDATE_PUBLISHED',
          version: params.manifest.version,
          updateType: params.manifest.updateType,
          changelog: params.manifest.changelog,
          recipients: params.recipients,
          publishedAt: params.manifest.publishedAt,
        }),
      });
      if (resp.ok) {
        emailStatus = 'ENVIADO_WEBHOOK';
        detail = `Notificación enviada por Correo Webhook (${resp.status}) + Web + Escritorio a ${params.recipients.length} destinatarios.`;
      } else {
        emailStatus = 'ERROR';
        detail = `Webhook de correo respondió HTTP ${resp.status}. Notificación activa en Web y Escritorio.`;
      }
    } catch (err) {
      emailStatus = 'ERROR';
      detail = `Error enviando webhook de correo: ${err instanceof Error ? err.message : 'Error de red'}.`;
    }
  }

  const rec: UpdateNotificationRecord = {
    id: `NOTIF-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    version: params.manifest.version,
    updateType: params.manifest.updateType,
    channels: ['WEB', 'ESCRITORIO', 'CORREO'],
    emailStatus,
    emailTarget: params.recipients.slice(0, 5).join(', ') || 'Sin destinatarios configurados',
    detail,
    createdAt: new Date().toISOString(),
  };

  const existing = getUpdateNotifications();
  existing.unshift(rec);
  if (existing.length > 50) existing.length = 50;
  fs.mkdirSync(path.dirname(UPDATE_NOTIFICATIONS_PATH), { recursive: true, mode: 0o700 });
  fs.writeFileSync(UPDATE_NOTIFICATIONS_PATH, JSON.stringify(existing, null, 2), { mode: 0o600 });
  return rec;
}

export function publishCreatorRelease(input: {
  version?: string;
  changelog?: string;
  aiStudioProdUrl?: string;
  aiStudioDevUrl?: string;
  forceUpdate?: boolean;
  updateType?: UpdateType;
}): LiveUpdateManifest {
  const prev = readReleaseMetadata();
  createPreUpdateBackup(`Respaldo automático previo a v${input.version || prev.version}`);
  const versionRaw = typeof input.version === 'string' && input.version.trim() ? input.version.trim() : prev.version;
  if (!/^\d+\.\d+\.\d+(-[A-Za-z0-9.]+)?$/.test(versionRaw)) {
    throw new Error('Formato de versión inválido (use SemVer, ej. 3.0.1).');
  }
  const changelog =
    typeof input.changelog === 'string' && input.changelog.trim()
      ? input.changelog.trim().slice(0, 1200)
      : prev.changelog;
  const aiStudioProdUrl = validateSyncUrl(input.aiStudioProdUrl, prev.aiStudioProdUrl);
  const aiStudioDevUrl = validateSyncUrl(input.aiStudioDevUrl, prev.aiStudioDevUrl);
  const isMandatory = input.updateType === 'OBLIGATORIA' || Boolean(input.forceUpdate);
  const next: ReleaseMetadata = {
    version: versionRaw,
    changelog,
    aiStudioProdUrl,
    aiStudioDevUrl,
    forceUpdate: isMandatory,
    updateType: isMandatory ? 'OBLIGATORIA' : 'OPCIONAL',
    publishedAt: new Date().toISOString(),
  };
  fs.writeFileSync(RELEASE_META_PATH, JSON.stringify(next, null, 2), 'utf8');
  return syncStaticManifestFiles(aiStudioProdUrl);
}

// ============================================================================
// Generador Dinámico de Paquetes Descargables (Windows 32/64 + Android)
// ============================================================================
export interface PackageCatalogItem {
  id: PackageTargetId;
  platform: 'WINDOWS' | 'ANDROID';
  edition: 'CREATOR' | 'CLIENT' | 'SUITE' | 'MOBILE';
  arch: string;
  title: string;
  subtitle: string;
  fileName: string;
  includes: string[];
}

export const PACKAGE_CATALOG: Record<PackageTargetId, PackageCatalogItem> = {
  'win-creator-x64': {
    id: 'win-creator-x64',
    platform: 'WINDOWS',
    edition: 'CREATOR',
    arch: '64 bits (x64)',
    title: 'FISCACONTA•v3.0.0 Maestro — 64 bits (x64)',
    subtitle: 'Edición Maestra admin_sanchez x64 con Administración Multiempresa, Órdenes SCP-OC, Licencias SCP-LIC y Firma Authenticode.',
    fileName: 'FISCACONTA_v3_Windows_Maestro_64bits.zip',
    includes: ['Electron x64 FISCACONTA•v3.0.0', 'Actualización Automática OTA', 'Instalador .exe NSIS + Portable SHA-256', 'e.firma SAT Nativa'],
  },
  'win-creator-ia32': {
    id: 'win-creator-ia32',
    platform: 'WINDOWS',
    edition: 'CREATOR',
    arch: '32 bits (x86 / ia32)',
    title: 'FISCACONTA•v3.0.0 Maestro — 32 bits (x86)',
    subtitle: 'Edición Maestra admin_sanchez 32 bits (x86 / ia32) conectada en tiempo real a los servicios REST API.',
    fileName: 'FISCACONTA_v3_Windows_Maestro_32bits.zip',
    includes: ['Electron ia32 FISCACONTA•v3.0.0', 'Actualización Automática OTA', 'Instalador .exe 32 bits Firmable', 'e.firma SAT Nativa'],
  },
  'win-client-x64': {
    id: 'win-client-x64',
    platform: 'WINDOWS',
    edition: 'CLIENT',
    arch: '64 bits (x64)',
    title: 'FISCACONTA•v3.0.0 Cliente — Windows 64 bits (x64)',
    subtitle: 'Edición Comercial para despachos y empresas en Windows 64 bits vinculada a Cliente, RFC, Licencia y Usuario.',
    fileName: 'FISCACONTA_v3_Cliente_Windows_64bits.zip',
    includes: ['Electron Cliente x64', 'Auto-actualización OTA SHA-256', 'Instalador .exe NSIS + Portable', 'Acceso JWT SCP-AAAA-CLXXXXXX'],
  },
  'win-client-ia32': {
    id: 'win-client-ia32',
    platform: 'WINDOWS',
    edition: 'CLIENT',
    arch: '32 bits (x86 / ia32)',
    title: 'FISCACONTA•v3.0.0 Cliente — Windows 32 bits (x86)',
    subtitle: 'Edición Comercial para equipos Windows 32 bits vinculada a Cliente, RFC, Licencia y Usuario.',
    fileName: 'FISCACONTA_v3_Cliente_Windows_32bits.zip',
    includes: ['Electron Cliente ia32', 'Auto-actualización OTA SHA-256', 'Instalador .exe Cliente 32 bits', 'Acceso JWT SCP-AAAA-CLXXXXXX'],
  },
  'win-all-suite': {
    id: 'win-all-suite',
    platform: 'WINDOWS',
    edition: 'SUITE',
    arch: '32 bits + 64 bits',
    title: 'Suite Completa Windows FISCACONTA•v3.0.0 (32 y 64 bits)',
    subtitle: 'Paquete maestro unificado para compilar y firmar digitalmente los instaladores .exe de 32 y 64 bits.',
    fileName: 'FISCACONTA_v3_Windows_Suite_32_64bits.zip',
    includes: ['Scripts Windows x64 e ia32', 'Configuración Authenticode SHA-256 (.pfx)', 'Actualización Automática OTA', 'Instaladores NSIS y Portable'],
  },
  'android-apk-studio': {
    id: 'android-apk-studio',
    platform: 'ANDROID',
    edition: 'MOBILE',
    arch: 'ARM64 / ARMv7 / x86_64 (APK)',
    title: 'App Android — Proyecto Nativo APK (Kotlin + WebView OTA)',
    subtitle: 'Proyecto completo de Android Studio listo para compilar APK instalable con arranque offline y actualización automática desde Google AI Studio.',
    fileName: 'SanchezConsulting_Android_APK_Studio.zip',
    includes: ['MainActivity.kt + LiveUpdateManager.kt', 'Base offline index.html integrada', 'Auto-actualización SHA-256 desde AI Studio', 'Scripts COMPILAR_APK_DEBUG'],
  },
  'android-pwa-bundle': {
    id: 'android-pwa-bundle',
    platform: 'ANDROID',
    edition: 'MOBILE',
    arch: 'WebAPK / TWA Universal',
    title: 'App Android — Paquete PWA / TWA (Sin Android Studio)',
    subtitle: 'Paquete instalable para Android Chrome (WebAPK) y configuración TWA Bubblewrap vinculada al servidor Google AI Studio.',
    fileName: 'SanchezConsulting_Android_PWA_TWA.zip',
    includes: ['manifest.webmanifest + Service Worker', 'Iconos PNG 192/512/Maskable', 'twa-manifest.json para APK Play Store', 'Guía rápida Android'],
  },
};

export const CLIENT_ALLOWED_PACKAGE_IDS: ReadonlySet<PackageTargetId> = new Set<PackageTargetId>([
  'win-client-x64',
  'win-client-ia32',
]);

export function getFilteredPackageCatalog(clientOnly: boolean): PackageCatalogItem[] {
  const all = Object.values(PACKAGE_CATALOG);
  return clientOnly ? all.filter((item) => CLIENT_ALLOWED_PACKAGE_IDS.has(item.id)) : all;
}

function buildWindowsPackageJson(opts: {
  edition: 'CREATOR' | 'CLIENT' | 'SUITE';
  arch: 'x64' | 'ia32' | 'both';
  basePkg: Record<string, unknown>;
}): string {
  const isCreator = opts.edition === 'CREATOR';
  const isClient = opts.edition === 'CLIENT';
  const prefix = isCreator
    ? 'SCP-Maestro'
    : isClient
    ? 'SCP-Cliente'
    : 'SCP-Suite';
  const winArchTag = opts.arch === 'ia32' ? 'Win32' : opts.arch === 'x64' ? 'Win64' : "${arch === 'ia32' ? 'Win32' : 'Win64'}";
  const productName = isCreator
    ? `FISCACONTA•v3.0.0 Maestro (${opts.arch === 'ia32' ? '32 bits' : '64 bits'})`
    : isClient
    ? `FISCACONTA•v3.0.0 Cliente (${opts.arch === 'ia32' ? '32 bits' : '64 bits'})`
    : 'FISCACONTA•v3.0.0 Suite';
  const appId = isCreator
    ? 'com.sanchezconsulting.scp.maestro'
    : isClient
    ? 'com.sanchezconsulting.scp.cliente'
    : 'com.sanchezconsulting.scpenterprise';
  const archList = opts.arch === 'both' ? ['x64', 'ia32'] : [opts.arch];

  const pkg = {
    name: isCreator ? 'scp-enterprise-maestro' : isClient ? 'scp-enterprise-cliente' : 'scp-enterprise-suite',
    version: '3.0.0',
    private: true,
    description: `${productName} — SCP ENTERPRISE SaaS · SANCHEZ CONSULTING AND PROJECTIONS S.A.S. DE C.V.`,
    main: 'electron/main.cjs',
    scripts: {
      start: 'electron .',
      'build-win': `electron-builder --win ${archList.map((a) => `--${a}`).join(' ')}`,
      'build-win-x64': 'electron-builder --win --x64',
      'build-win-ia32': 'electron-builder --win --ia32',
    },
    build: {
      appId,
      productName,
      copyright: 'Copyright © SANCHEZ CONSULTING AND PROJECTIONS S.A.S. DE C.V.',
      directories: { output: 'dist_windows' },
      files: ['electron/**/*', 'www/**/*', 'build/check-windows-deps.ps1', 'java/ScpSatCryptoEngine.java', 'icon.ico', 'package.json', 'node_modules/**/*'],
      win: {
        target: [
          { target: 'nsis', arch: archList },
          { target: 'portable', arch: archList },
          { target: 'zip', arch: archList },
        ],
        icon: 'icon.ico',
        publisherName: 'SANCHEZ CONSULTING AND PROJECTIONS S.A.S. DE C.V.',
        signtoolOptions: {
          signingHashAlgorithms: ['sha256'],
          rfc3161TimeStampServer: 'http://timestamp.digicert.com',
        },
        artifactName: `${prefix}-${winArchTag}.\${ext}`,
      },
      nsis: {
        oneClick: false,
        perMachine: true,
        allowToChangeInstallationDirectory: true,
        createDesktopShortcut: true,
        createStartMenuShortcut: true,
        shortcutName: productName,
        include: 'build/installer.nsh',
        artifactName: `${prefix}-${winArchTag}-Setup.\${ext}`,
      },
      portable: {
        artifactName: `${prefix}-${winArchTag}-Portable.\${ext}`,
      },
    },
    dependencies: {},
    devDependencies: {
      electron: '~33.4.11',
      'electron-builder': '^26.18.0',
    },
  };
  return JSON.stringify(pkg, null, 2);
}

function buildWindowsBatchFiles(opts: {
  edition: 'CREATOR' | 'CLIENT';
  arch: 'x64' | 'ia32';
  syncUrl: string;
}) {
  const edLabel = opts.edition === 'CREATOR' ? 'CREADOR' : 'CLIENTE';
  const bitsLabel = opts.arch === 'ia32' ? '32 bits (x86)' : '64 bits (x64)';
  const archFlag = opts.arch === 'ia32' ? '--ia32' : '--x64';
  const startBat = `@echo off
title Sanchez Consulting ${edLabel} ${bitsLabel}
cd /d "%~dp0"
if not exist "node_modules\\electron" (
  echo Instalando motor Electron por primera vez...
  call npm install
)
echo Iniciando Sanchez Consulting ${edLabel} (${bitsLabel}) vinculado a:
echo ${opts.syncUrl}
call npx electron . --edition=${opts.edition} --arch=${opts.arch}
`;

  const buildBat = `@echo off
title Compilar Instalador Windows ${edLabel} ${bitsLabel}
cd /d "%~dp0"
where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [ERROR] Instala Node.js LTS desde https://nodejs.org antes de compilar el instalador .exe.
  pause
  exit /b 1
)
echo [1/2] Instalando dependencias de compilacion...
call npm install
if %errorlevel% neq 0 (
  pause
  exit /b 1
)
echo [2/2] Generando instalador NSIS y version Portable para Windows ${bitsLabel}...
call npx electron-builder --win ${archFlag}
echo.
echo Instaladores listos en la carpeta dist_windows\\
pause
`;

  const readmeTxt = `SANCHEZ CONSULTING AND PROJECTIONS — EDICION WINDOWS ${edLabel} (${bitsLabel})
====================================================================================

1. VINCULACION EN TIEMPO REAL CON GOOGLE AI STUDIO:
   Servidor conectado: ${opts.syncUrl}
   Cada vez que realices un cambio en Google AI Studio, esta aplicacion de Windows
   detectara el nuevo hash SHA-256 automaticamente al iniciar (o desde la pestana
   "Apps Windows, Android y OTA") y descargara la actualizacion sin reinstalar el .exe.

2. EJECUCION DIRECTA:
   Haz doble clic en INICIAR_APP.bat

3. GENERAR INSTALADOR .EXE (NSIS + PORTABLE ${bitsLabel}):
   Haz doble clic en COMPILAR_INSTALADOR_EXE.bat (requiere Node.js LTS en Windows).
   Los ejecutables se generaran dentro de la carpeta "dist_windows".
`;
  return { startBat, buildBat, readmeTxt };
}

function addAndroidKotlinProjectToZip(zip: JSZip, opts: {
  syncUrl: string;
  devUrl: string;
  version: string;
  sha256: string;
  htmlContent: string;
  png192: Buffer;
  png512: Buffer;
}) {
  zip.file(
    'settings.gradle.kts',
    `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "SanchezConsultingAndroid"
include(":app")
`
  );

  zip.file(
    'build.gradle.kts',
    `plugins {
    id("com.android.application") version "8.5.2" apply false
    id("org.jetbrains.kotlin.android") version "1.9.24" apply false
}
`
  );

  zip.file(
    'gradle.properties',
    `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
kotlin.code.style=official
android.nonTransitiveRClass=true
`
  );

  zip.file(
    'app/build.gradle.kts',
    `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.sanchezconsulting.app"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.sanchezconsulting.app"
        minSdk = 26
        targetSdk = 34
        versionCode = 260
        versionName = "${opts.version}"
        buildConfigField("String", "DEFAULT_SYNC_URL", "\\"${opts.syncUrl}\\"")
        buildConfigField("String", "DEV_SYNC_URL", "\\"${opts.devUrl}\\"")
        buildConfigField("String", "BUNDLED_SHA256", "\\"${opts.sha256}\\"")
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.2")
    implementation("androidx.webkit:webkit:1.11.0")
}
`
  );

  zip.file('app/proguard-rules.pro', '# Keep JS Bridge methods\n-keepclassmembers class * {\n    @android.webkit.JavascriptInterface <methods>;\n}\n');

  zip.file(
    'app/src/main/AndroidManifest.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />

    <application
        android:allowBackup="true"
        android:icon="@mipmap/ic_launcher"
        android:label="@string/app_name"
        android:roundIcon="@mipmap/ic_launcher"
        android:supportsRtl="true"
        android:theme="@style/Theme.SanchezConsulting"
        android:networkSecurityConfig="@xml/network_security_config">
        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:configChanges="orientation|screenSize|keyboardHidden">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="\${applicationId}.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/file_paths" />
        </provider>
    </application>
</manifest>
`
  );

  zip.file(
    'app/src/main/res/values/strings.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">Sanchez Consulting</string>
</resources>
`
  );

  zip.file(
    'app/src/main/res/values/themes.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="Theme.SanchezConsulting" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="android:statusBarColor">#0A192F</item>
        <item name="android:navigationBarColor">#0A192F</item>
        <item name="android:windowBackground">#0A192F</item>
    </style>
</resources>
`
  );

  zip.file(
    'app/src/main/res/xml/file_paths.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<paths>
    <cache-path name="exports" path="exports/" />
    <files-path name="ota" path="ota-live/" />
</paths>
`
  );

  zip.file(
    'app/src/main/res/xml/network_security_config.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="false" />
    <domain-config cleartextTrafficPermitted="true">
        <domain includeSubdomains="false">localhost</domain>
        <domain includeSubdomains="false">10.0.2.2</domain>
    </domain-config>
</network-security-config>
`
  );

  zip.file('app/src/main/res/mipmap-xxhdpi/ic_launcher.png', opts.png192);
  zip.file('app/src/main/res/mipmap-xxxhdpi/ic_launcher.png', opts.png512);
  zip.file('app/src/main/assets/www/index.html', opts.htmlContent);

  zip.file(
    'app/src/main/java/com/sanchezconsulting/app/LiveUpdateManager.kt',
    `package com.sanchezconsulting.app

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

class LiveUpdateManager(private val context: Context) {
    private val prefs = context.getSharedPreferences("scp_ota_prefs", Context.MODE_PRIVATE)
    private val otaDir = File(context.filesDir, "ota-live")
    private val liveHtml = File(otaDir, "index.html")
    private val metaFile = File(otaDir, "ota-meta.json")

    fun getUpdateServerUrl(): String {
        return prefs.getString("updateServerUrl", BuildConfig.DEFAULT_SYNC_URL) ?: BuildConfig.DEFAULT_SYNC_URL
    }

    fun setUpdateServerUrl(rawUrl: String): String {
        val clean = rawUrl.trim().trimEnd('/')
        val parsed = URL(clean)
        val isLocal = parsed.host == "localhost" || parsed.host == "10.0.2.2"
        if (parsed.protocol != "https" && !(parsed.protocol == "http" && isLocal)) {
            throw IllegalArgumentException("Solo se permiten URLs HTTPS para actualizaciones OTA.")
        }
        val origin = parsed.protocol + "://" + parsed.host + if (parsed.port > 0) ":" + parsed.port else ""
        prefs.edit().putString("updateServerUrl", origin).apply()
        return origin
    }

    fun getActiveEntryUrl(): String {
        if (liveHtml.exists() && metaFile.exists()) {
            try {
                val meta = JSONObject(metaFile.readText(Charsets.UTF_8))
                val expected = meta.optString("sha256", "")
                if (expected.isNotEmpty() && sha256(liveHtml.readBytes()) == expected) {
                    return "file://" + liveHtml.absolutePath
                }
            } catch (_: Exception) {}
        }
        return "file:///android_asset/www/index.html"
    }

    fun getEditionInfoJson(): String {
        val isLive = getActiveEntryUrl().startsWith("file://" + otaDir.absolutePath)
        var ver = BuildConfig.VERSION_NAME
        var sha = BuildConfig.BUNDLED_SHA256
        var updatedAt = ""
        if (isLive && metaFile.exists()) {
            try {
                val meta = JSONObject(metaFile.readText(Charsets.UTF_8))
                ver = meta.optString("version", ver)
                sha = meta.optString("sha256", sha)
                updatedAt = meta.optString("updatedAt", "")
            } catch (_: Exception) {}
        }
        return JSONObject().apply {
            put("platform", "ANDROID_APK")
            put("edition", "CLIENT")
            put("updateServerUrl", getUpdateServerUrl())
            put("devServerUrl", BuildConfig.DEV_SYNC_URL)
            put("localVersion", ver)
            put("localSha256", sha)
            put("isLiveUpdated", isLive)
            put("otaUpdatedAt", updatedAt)
        }.toString()
    }

    fun checkForUpdates(): JSONObject {
        val server = getUpdateServerUrl()
        val raw = httpGet("$server/api/updates/manifest")
        val remote = JSONObject(raw)
        val currentInfo = JSONObject(getEditionInfoJson())
        val localSha = currentInfo.optString("localSha256", "")
        val remoteSha = remote.optString("sha256", "")
        val available = remoteSha.isNotEmpty() && remoteSha != localSha
        return JSONObject().apply {
            put("ok", true)
            put("serverUrl", server)
            put("updateAvailable", available)
            put("localSha256", localSha)
            put("remote", remote)
        }
    }

    fun downloadAndApplyUpdate(): JSONObject {
        val server = getUpdateServerUrl()
        val raw = httpGet("$server/api/updates/bundle")
        val bundle = JSONObject(raw)
        val html = bundle.optString("html", "")
        val expectedSha = bundle.optString("sha256", "")
        if (html.isEmpty() || expectedSha.isEmpty()) {
            throw IllegalStateException("El paquete recibido de Google AI Studio es inválido.")
        }
        val actualSha = sha256(html.toByteArray(Charsets.UTF_8))
        if (actualSha != expectedSha) {
            throw SecurityException("Error de integridad SHA-256 al validar la actualización.")
        }
        if (!otaDir.exists()) otaDir.mkdirs()
        val tmp = File(otaDir, "index.html.tmp")
        tmp.writeText(html, Charsets.UTF_8)
        tmp.renameTo(liveHtml)
        val meta = JSONObject().apply {
            put("sha256", expectedSha)
            put("version", bundle.optString("version", BuildConfig.VERSION_NAME))
            put("updatedAt", bundle.optString("updatedAt", ""))
            put("changelog", bundle.optString("changelog", ""))
            put("serverUrl", server)
        }
        metaFile.writeText(meta.toString(), Charsets.UTF_8)
        return JSONObject().apply {
            put("ok", true)
            put("applied", true)
            put("version", meta.optString("version"))
            put("sha256", expectedSha)
        }
    }

    fun rollbackUpdate(): JSONObject {
        if (liveHtml.exists()) liveHtml.delete()
        if (metaFile.exists()) metaFile.delete()
        return JSONObject().apply { put("ok", true); put("rolledBack", true) }
    }

    private fun httpGet(urlStr: String): String {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            connectTimeout = 15000
            readTimeout = 25000
            requestMethod = "GET"
            setRequestProperty("Accept", "application/json")
        }
        try {
            val code = conn.responseCode
            if (code !in 200..299) throw IllegalStateException("HTTP $code")
            return conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    private fun sha256(bytes: ByteArray): String {
        val md = MessageDigest.getInstance("SHA-256")
        return md.digest(bytes).joinToString("") { "%02x".format(it) }
    }
}
`
  );

  zip.file(
    'app/src/main/java/com/sanchezconsulting/app/MainActivity.kt',
    `package com.sanchezconsulting.app

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {
    private lateinit var webView: WebView
    private lateinit var updater: LiveUpdateManager
    private val executor = Executors.newSingleThreadExecutor()
    private var filePathCallback: ValueCallback<Array<Uri>>? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        filePathCallback?.onReceiveValue(uris)
        filePathCallback = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        updater = LiveUpdateManager(this)
        webView = WebView(this)
        setContentView(webView)

        val ws: WebSettings = webView.settings
        ws.javaScriptEnabled = true
        ws.domStorageEnabled = true
        ws.databaseEnabled = true
        ws.allowFileAccess = true
        ws.allowFileAccessFromFileURLs = true
        ws.allowUniversalAccessFromFileURLs = false
        ws.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW

        webView.addJavascriptInterface(AndroidBridge(), "androidSATBridge")
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val url = request?.url?.toString() ?: return false
                if (url.startsWith("file://") || url.startsWith("https://")) return false
                return try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                    true
                } catch (_: Exception) {
                    true
                }
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                params: FileChooserParams?
            ): Boolean {
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback
                return try {
                    fileChooserLauncher.launch(params?.createIntent())
                    true
                } catch (_: Exception) {
                    filePathCallback = null
                    false
                }
            }
        }

        webView.loadUrl(updater.getActiveEntryUrl())

        // Verificacion automatica en segundo plano contra Google AI Studio
        executor.execute {
            try {
                val res = updater.checkForUpdates()
                if (res.optBoolean("updateAvailable", false)) {
                    val applied = updater.downloadAndApplyUpdate()
                    if (applied.optBoolean("applied", false)) {
                        runOnUiThread { webView.loadUrl(updater.getActiveEntryUrl()) }
                    }
                }
            } catch (_: Exception) {}
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else finish()
            }
        })
    }

    inner class AndroidBridge {
        @JavascriptInterface
        fun getPlatformInfo(): String = updater.getEditionInfoJson()

        @JavascriptInterface
        fun checkForUpdates(): String = try {
            updater.checkForUpdates().toString()
        } catch (e: Exception) {
            "{\\"ok\\":false,\\"error\\":\\"\${e.message?.replace("\\"", "'") ?: "Error"}\\"}"
        }

        @JavascriptInterface
        fun downloadAndApplyUpdate(): String = try {
            val res = updater.downloadAndApplyUpdate()
            runOnUiThread { webView.loadUrl(updater.getActiveEntryUrl()) }
            res.toString()
        } catch (e: Exception) {
            "{\\"ok\\":false,\\"error\\":\\"\${e.message?.replace("\\"", "'") ?: "Error"}\\"}"
        }

        @JavascriptInterface
        fun setUpdateServerUrl(url: String): String = try {
            val origin = updater.setUpdateServerUrl(url)
            "{\\"ok\\":true,\\"updateServerUrl\\":\\"$origin\\"}"
        } catch (e: Exception) {
            "{\\"ok\\":false,\\"error\\":\\"\${e.message?.replace("\\"", "'") ?: "Error"}\\"}"
        }

        @JavascriptInterface
        fun rollbackUpdate(): String {
            val res = updater.rollbackUpdate()
            runOnUiThread { webView.loadUrl(updater.getActiveEntryUrl()) }
            return res.toString()
        }
    }
}
`
  );

  zip.file(
    'COMPILAR_APK_DEBUG.bat',
    `@echo off
title Compilar APK Android - Sanchez Consulting
cd /d "%~dp0"
if exist "gradlew.bat" (
  call gradlew.bat assembleDebug
) else (
  where gradle >nul 2>nul
  if %errorlevel% neq 0 (
    echo [INFO] Abre esta carpeta en Android Studio o instala Gradle para generar el archivo .apk.
    echo Una vez abierto en Android Studio: Build ^> Build Bundle(s) / APK(s) ^> Build APK(s).
    pause
    exit /b 0
  )
  call gradle assembleDebug
)
echo APK generado en app\\build\\outputs\\apk\\debug\\app-debug.apk
pause
`
  );

  zip.file(
    'LEEME_ANDROID_APK.txt',
    `SANCHEZ CONSULTING AND PROJECTIONS — PROYECTO ANDROID NATIVO (.APK)
====================================================================

1. SINCRONIZACION AUTOMATICA CON GOOGLE AI STUDIO:
   La app Android incluye LiveUpdateManager.kt conectado por defecto a:
   ${opts.syncUrl}
   Cada vez que realices cambios en Google AI Studio, la app Android valida el hash
   SHA-256 en /api/updates/manifest, descarga /api/updates/bundle y recarga automaticamente.

2. COMO GENERAR EL ARCHIVO .APK:
   - Opcion A (Recomendada): Abre esta carpeta en Android Studio y haz clic en:
     Build > Build Bundle(s) / APK(s) > Build APK(s)
   - Opcion B: Ejecuta COMPILAR_APK_DEBUG.bat si ya cuentas con Android SDK + Gradle en tu PATH.
`
  );
}

export async function generateDownloadablePackageBuffer(
  packageId: PackageTargetId,
  customServerUrl?: string
): Promise<{ fileName: string; buffer: Buffer }> {
  const catalogItem = PACKAGE_CATALOG[packageId];
  if (!catalogItem) {
    throw new Error('Paquete solicitado no existe.');
  }
  const manifest = getLiveUpdateManifest();
  const syncUrl = validateSyncUrl(customServerUrl, manifest.aiStudioProdUrl);
  const devUrl = manifest.aiStudioDevUrl;
  const htmlContent = readRootFileText('index.html');
  const mainCjs = readRootFileText('electron/main.cjs');
  const preloadCjs = readRootFileText('electron/preload.cjs');
  const iconIco = readRootFileBuffer('icon.ico');
  const basePkg = JSON.parse(readRootFileText('package.json')) as Record<string, unknown>;

  const zip = new JSZip();

  if (packageId === 'win-creator-x64' || packageId === 'win-creator-ia32' || packageId === 'win-client-x64' || packageId === 'win-client-ia32') {
    const edition: 'CREATOR' | 'CLIENT' = packageId.includes('creator') ? 'CREATOR' : 'CLIENT';
    const arch: 'x64' | 'ia32' = packageId.endsWith('ia32') ? 'ia32' : 'x64';
    const edJson = {
      edition,
      arch,
      appId: edition === 'CREATOR' ? 'com.sanchezconsulting.creator' : 'com.sanchezconsulting.client',
      productName:
        edition === 'CREATOR'
          ? `FISCACONTA•v3.0.0 Creador (${arch === 'ia32' ? '32 bits' : '64 bits'})`
          : `FISCACONTA•v3.0.0 Cliente (${arch === 'ia32' ? '32 bits' : '64 bits'})`,
      bundledVersion: manifest.version,
      bundledSha256: manifest.sha256,
      updateServerUrl: syncUrl,
      devServerUrl: devUrl,
      autoUpdateOnStart: true,
      pollIntervalMs: 300000,
    };
    const bats = buildWindowsBatchFiles({ edition, arch, syncUrl });
    const nshScript = readOptionalRootOrFallback('build/installer.nsh', EMBEDDED_NSIS_INSTALLER_NSH);
    const depsPs1 = readOptionalRootOrFallback('build/check-windows-deps.ps1', EMBEDDED_CHECK_WINDOWS_DEPS_PS1);
    const signPs1 = readOptionalRootOrFallback('build/sign-windows.ps1', EMBEDDED_SIGN_WINDOWS_PS1);
    const javaEngine = readRootFileText('java/ScpSatCryptoEngine.java');
    const javaPom = readRootFileText('java/pom.xml');
    zip.file('www/index.html', htmlContent);
    zip.file('electron/main.cjs', mainCjs);
    zip.file('electron/preload.cjs', preloadCjs);
    zip.file('electron/edition-config.json', JSON.stringify(edJson, null, 2));
    zip.file('build/installer.nsh', nshScript);
    zip.file('build/check-windows-deps.ps1', depsPs1);
    zip.file('build/sign-windows.ps1', signPs1);
    zip.file('java/ScpSatCryptoEngine.java', javaEngine);
    zip.file('java/pom.xml', javaPom);
    zip.file('package.json', buildWindowsPackageJson({ edition, arch, basePkg }));
    zip.file('icon.ico', iconIco);
    zip.file('INICIAR_APP.bat', bats.startBat);
    zip.file('COMPILAR_INSTALADOR_EXE.bat', bats.buildBat);
    zip.file('LEEME_INSTALACION.txt', bats.readmeTxt);
  } else if (packageId === 'win-all-suite') {
    const buildScript = readRootFileText('scripts/build-windows-editions.mjs');
    const nshScript = readOptionalRootOrFallback('build/installer.nsh', EMBEDDED_NSIS_INSTALLER_NSH);
    const depsPs1 = readOptionalRootOrFallback('build/check-windows-deps.ps1', EMBEDDED_CHECK_WINDOWS_DEPS_PS1);
    const signPs1 = readOptionalRootOrFallback('build/sign-windows.ps1', EMBEDDED_SIGN_WINDOWS_PS1);
    const javaEngine = readRootFileText('java/ScpSatCryptoEngine.java');
    const javaPom = readRootFileText('java/pom.xml');
    zip.file('index.html', htmlContent);
    zip.file('www/index.html', htmlContent);
    zip.file('electron/main.cjs', mainCjs);
    zip.file('electron/preload.cjs', preloadCjs);
    zip.file('build/installer.nsh', nshScript);
    zip.file('build/check-windows-deps.ps1', depsPs1);
    zip.file('build/sign-windows.ps1', signPs1);
    zip.file('java/ScpSatCryptoEngine.java', javaEngine);
    zip.file('java/pom.xml', javaPom);
    zip.file(
      'electron/edition-config.json',
      JSON.stringify(
        {
          edition: 'CREATOR',
          arch: 'x64',
          appId: 'com.sanchezconsulting.scp.maestro',
          productName: 'FISCACONTA•v3.0.0 Maestro (64 bits)',
          bundledVersion: manifest.version,
          updateServerUrl: syncUrl,
          devServerUrl: devUrl,
          autoUpdateOnStart: true,
          pollIntervalMs: 300000,
        },
        null,
        2
      )
    );
    zip.file('scripts/build-windows-editions.mjs', buildScript);
    zip.file('package.json', buildWindowsPackageJson({ edition: 'SUITE', arch: 'both', basePkg }));
    zip.file('icon.ico', iconIco);
    zip.file(
      'COMPILAR_TODAS_LAS_VERSIONES.bat',
      `@echo off
title Compilador Suite Completa SCP ENTERPRISE (Cliente y Maestro 32/64 bits)
cd /d "%~dp0"
call npm install
call node scripts/build-windows-editions.mjs all
echo Instaladores generados en dist_windows\\:
echo   SCP-Cliente-Win32-Setup.exe
echo   SCP-Cliente-Win64-Setup.exe
echo   SCP-Maestro-Win32-Setup.exe
echo   SCP-Maestro-Win64-Setup.exe
pause
`
    );
    zip.file(
      'INICIAR_MAESTRO_64BITS.bat',
      `@echo off\ncd /d "%~dp0"\ncall npx electron . --edition=CREATOR --arch=x64 --update-url=${syncUrl}\n`
    );
    zip.file(
      'INICIAR_CLIENTE_64BITS.bat',
      `@echo off\ncd /d "%~dp0"\ncall npx electron . --edition=CLIENT --arch=x64 --update-url=${syncUrl}\n`
    );
    zip.file(
      'INICIAR_CLIENTE_32BITS.bat',
      `@echo off\ncd /d "%~dp0"\ncall npx electron . --edition=CLIENT --arch=ia32 --update-url=${syncUrl}\n`
    );
  } else if (packageId === 'android-apk-studio') {
    const png192 = readRootFileBuffer('public/pwa-192x192.png');
    const png512 = readRootFileBuffer('public/pwa-512x512.png');
    addAndroidKotlinProjectToZip(zip, {
      syncUrl,
      devUrl,
      version: manifest.version,
      sha256: manifest.sha256,
      htmlContent,
      png192,
      png512,
    });
  } else if (packageId === 'android-pwa-bundle') {
    const png192 = readRootFileBuffer('public/pwa-192x192.png');
    const png512 = readRootFileBuffer('public/pwa-512x512.png');
    const pngMask = readRootFileBuffer('public/pwa-maskable-512x512.png');
    const applePng = readRootFileBuffer('public/apple-touch-icon.png');
    const iconSvg = readRootFileText('public/icon.svg');
    const webManifest = readRootFileText('public/manifest.webmanifest');
    const swJs = readRootFileText('public/sw.js');

    const syncHost = new URL(syncUrl).host;
    const twaManifest = {
      packageId: 'com.sanchezconsulting.twa',
      host: syncHost,
      name: 'Sanchez Consulting and Projections',
      launcherName: 'SanchezCP',
      display: 'standalone',
      themeColor: '#0A192F',
      navigationColor: '#0A192F',
      backgroundColor: '#0A192F',
      startUrl: '/',
      iconUrl: `${syncUrl}/pwa-512x512.png`,
      maskableIconUrl: `${syncUrl}/pwa-maskable-512x512.png`,
      appVersionName: manifest.version,
      appVersionCode: 260,
      enableNotifications: false,
      signingKey: { path: './android.keystore', alias: 'sanchezcp' },
    };

    zip.file('index.html', htmlContent);
    zip.file('manifest.webmanifest', webManifest);
    zip.file('sw.js', swJs);
    zip.file('icon.svg', iconSvg);
    zip.file('pwa-192x192.png', png192);
    zip.file('pwa-512x512.png', png512);
    zip.file('pwa-maskable-512x512.png', pngMask);
    zip.file('apple-touch-icon.png', applePng);
    zip.file('twa-manifest.json', JSON.stringify(twaManifest, null, 2));
    zip.file(
      'GENERAR_APK_TWA.bat',
      `@echo off
title Generar APK Android TWA vinculado a Google AI Studio
cd /d "%~dp0"
call npx @bubblewrap/cli init --manifest=${syncUrl}/manifest.webmanifest
call npx @bubblewrap/cli build
pause
`
    );
    zip.file(
      'LEEME_ANDROID_PWA.txt',
      `SANCHEZ CONSULTING — APP ANDROID (PWA / TWA)
=============================================
1. Instalacion Inmediata sin cables (Recomendada):
   Abre ${syncUrl} desde Google Chrome en tu celular Android y toca:
   "Instalar App en Android" (o Menu de Chrome > Instalar aplicacion).
   Se instalara como aplicacion nativa y recibira cada cambio de Google AI Studio automaticamente.

2. Empaquetar como APK TWA para Google Play o distribucion directa:
   Ejecuta GENERAR_APK_TWA.bat con Node.js + Java JDK instalados.
`
    );
  }

  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  return { fileName: catalogItem.fileName, buffer };
}
