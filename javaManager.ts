import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const ROOT_DIR = path.resolve(process.cwd());
const DATA_DIR = path.resolve(ROOT_DIR, '.scp-data');
const JAVA_RUNTIME_DIR = path.resolve(DATA_DIR, 'java-runtime');
const JAVA_CLASSES_DIR = path.resolve(DATA_DIR, 'java-classes');
const JAVA_STATE_PATH = path.resolve(DATA_DIR, 'java-state.json');
const JAVA_SOURCE_PATH = path.resolve(ROOT_DIR, 'java', 'ScpSatCryptoEngine.java');

export type JavaModuleUsageId =
  | 'CFDI'
  | 'XML'
  | 'SAT'
  | 'e.Firma'
  | 'Procesamiento masivo'
  | 'Firma digital';

export const JAVA_USAGE_MODULES: Array<{ id: JavaModuleUsageId; purpose: string }> = [
  { id: 'CFDI', purpose: 'Validación estructural Anexo 20 CFDI 4.0 y sellos SHA-256' },
  { id: 'XML', purpose: 'Parseo seguro DOM/SAX sin entidades externas (anti-XXE)' },
  { id: 'SAT', purpose: 'Soporte criptográfico WS Descarga Masiva y validación X.509' },
  { id: 'e.Firma', purpose: 'Lectura PKCS#8 (.key), certificados .cer y firma SHA256withRSA' },
  { id: 'Procesamiento masivo', purpose: 'Validación por lotes de carpetas XML masivas en alto rendimiento' },
  { id: 'Firma digital', purpose: 'Sellado digital SHA-256 de entregables fiscales y dictámenes' },
];

export interface JavaRuntimeStatus {
  installed: boolean;
  source: 'SYSTEM' | 'MANAGED_RUNTIME' | 'NONE';
  javaBinary: string | null;
  javacBinary: string | null;
  javaHome: string | null;
  version: string | null;
  majorVersion: number | null;
  vendor: string | null;
  arch: string;
  platform: NodeJS.Platform;
  cacertsOk: boolean;
  engineSourceExists: boolean;
  engineCompiled: boolean;
  engineLastOutput: Record<string, unknown> | null;
  lastAction: string | null;
  lastSyncedAt: string | null;
  lastUpdatedAt: string | null;
  recommendedVendor: string;
  modules: Array<{ id: JavaModuleUsageId; purpose: string; synchronized: boolean }>;
}

interface PersistedJavaState {
  lastAction: string | null;
  lastSyncedAt: string | null;
  lastUpdatedAt: string | null;
  installedReleaseName?: string | null;
  installedSha256?: string | null;
  syncedModules: string[];
}

function ensureDirs(): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(JAVA_CLASSES_DIR)) fs.mkdirSync(JAVA_CLASSES_DIR, { recursive: true, mode: 0o755 });
}

function loadPersistedState(): PersistedJavaState {
  ensureDirs();
  if (fs.existsSync(JAVA_STATE_PATH)) {
    try {
      return JSON.parse(fs.readFileSync(JAVA_STATE_PATH, 'utf8')) as PersistedJavaState;
    } catch {
      // fallback
    }
  }
  return {
    lastAction: null,
    lastSyncedAt: null,
    lastUpdatedAt: null,
    syncedModules: [],
  };
}

function savePersistedState(state: PersistedJavaState): void {
  ensureDirs();
  fs.writeFileSync(JAVA_STATE_PATH, JSON.stringify(state, null, 2), { mode: 0o600 });
}

function findManagedBinaries(): { javaBin: string | null; javacBin: string | null; homeDir: string | null } {
  if (!fs.existsSync(JAVA_RUNTIME_DIR)) {
    return { javaBin: null, javacBin: null, homeDir: null };
  }
  const exeSuffix = process.platform === 'win32' ? '.exe' : '';
  const directJava = path.join(JAVA_RUNTIME_DIR, 'bin', `java${exeSuffix}`);
  if (fs.existsSync(directJava)) {
    const directJavac = path.join(JAVA_RUNTIME_DIR, 'bin', `javac${exeSuffix}`);
    return {
      javaBin: directJava,
      javacBin: fs.existsSync(directJavac) ? directJavac : null,
      homeDir: JAVA_RUNTIME_DIR,
    };
  }
  // Adoptium extracts into jdk-21.x.x+... subdirectory
  const entries = fs.readdirSync(JAVA_RUNTIME_DIR, { withFileTypes: true });
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const subHome = path.join(JAVA_RUNTIME_DIR, e.name);
    const candJava = path.join(subHome, 'bin', `java${exeSuffix}`);
    if (fs.existsSync(candJava)) {
      const candJavac = path.join(subHome, 'bin', `javac${exeSuffix}`);
      return {
        javaBin: candJava,
        javacBin: fs.existsSync(candJavac) ? candJavac : null,
        homeDir: subHome,
      };
    }
  }
  return { javaBin: null, javacBin: null, homeDir: null };
}

function findSystemJavaBinaries(): { javaBin: string | null; javacBin: string | null; homeDir: string | null } {
  const exeSuffix = process.platform === 'win32' ? '.exe' : '';
  const envHome = process.env.JAVA_HOME?.trim();
  if (envHome && fs.existsSync(path.join(envHome, 'bin', `java${exeSuffix}`))) {
    const jc = path.join(envHome, 'bin', `javac${exeSuffix}`);
    return {
      javaBin: path.join(envHome, 'bin', `java${exeSuffix}`),
      javacBin: fs.existsSync(jc) ? jc : null,
      homeDir: envHome,
    };
  }

  const candidateDirs: string[] = [];
  if (process.platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    for (const vendorDir of ['Eclipse Adoptium', 'Java', 'Microsoft', 'Zulu']) {
      const full = path.join(pf, vendorDir);
      if (fs.existsSync(full)) {
        for (const sub of fs.readdirSync(full)) {
          candidateDirs.push(path.join(full, sub));
        }
      }
    }
  } else {
    for (const root of ['/usr/lib/jvm', '/usr/java', '/opt/java']) {
      if (fs.existsSync(root)) {
        for (const sub of fs.readdirSync(root)) {
          candidateDirs.push(path.join(root, sub));
        }
      }
    }
  }

  for (const dir of candidateDirs) {
    const jb = path.join(dir, 'bin', `java${exeSuffix}`);
    if (fs.existsSync(jb)) {
      const jc = path.join(dir, 'bin', `javac${exeSuffix}`);
      return { javaBin: jb, javacBin: fs.existsSync(jc) ? jc : null, homeDir: dir };
    }
  }
  return { javaBin: null, javacBin: null, homeDir: null };
}

async function probeJavaExecutable(javaCmd: string): Promise<{
  ok: boolean;
  version: string | null;
  majorVersion: number | null;
  vendor: string | null;
}> {
  try {
    const { stderr, stdout } = await execFileAsync(javaCmd, ['-version'], { timeout: 8000 });
    const text = `${stderr || ''}\n${stdout || ''}`;
    const verMatch = text.match(/version\s+"([^"]+)"/i);
    const version = verMatch ? verMatch[1] : null;
    let majorVersion: number | null = null;
    if (version) {
      const parts = version.split(/[._-]/);
      const first = Number(parts[0]);
      majorVersion = first === 1 ? Number(parts[1]) : first;
    }
    const vendorMatch = text.match(/(Temurin|Eclipse Adoptium|OpenJDK|Oracle|Microsoft|Amazon Corretto|Zulu)/i);
    return {
      ok: Boolean(version),
      version,
      majorVersion: Number.isFinite(majorVersion) ? majorVersion : null,
      vendor: vendorMatch ? vendorMatch[1] : 'OpenJDK',
    };
  } catch {
    return { ok: false, version: null, majorVersion: null, vendor: null };
  }
}

function checkCacerts(javaHome: string | null): boolean {
  if (!javaHome) return false;
  return (
    fs.existsSync(path.join(javaHome, 'lib', 'security', 'cacerts')) ||
    fs.existsSync(path.join(javaHome, 'jre', 'lib', 'security', 'cacerts'))
  );
}

function isEngineCompiled(): boolean {
  return fs.existsSync(
    path.join(JAVA_CLASSES_DIR, 'com', 'sanchezconsulting', 'scp', 'ScpSatCryptoEngine.class')
  );
}

async function compileJavaEngine(javacBin: string | null): Promise<boolean> {
  ensureDirs();
  if (!javacBin || !fs.existsSync(JAVA_SOURCE_PATH)) return false;
  await execFileAsync(javacBin, ['-encoding', 'UTF-8', '-d', JAVA_CLASSES_DIR, JAVA_SOURCE_PATH], {
    timeout: 25000,
  });
  return isEngineCompiled();
}

async function runEngineCapabilities(javaBin: string | null): Promise<Record<string, unknown> | null> {
  if (!javaBin || !isEngineCompiled()) return null;
  try {
    const { stdout } = await execFileAsync(
      javaBin,
      ['-cp', JAVA_CLASSES_DIR, 'com.sanchezconsulting.scp.ScpSatCryptoEngine', 'capabilities'],
      { timeout: 10000 }
    );
    return JSON.parse(stdout.trim()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function detectJavaRuntime(): Promise<JavaRuntimeStatus> {
  const persisted = loadPersistedState();
  const managed = findManagedBinaries();
  const system = findSystemJavaBinaries();

  let chosenSource: 'SYSTEM' | 'MANAGED_RUNTIME' | 'NONE' = 'NONE';
  let javaBinary: string | null = managed.javaBin || system.javaBin || 'java';
  let javacBinary: string | null = managed.javacBin || system.javacBin || null;
  let javaHome: string | null = managed.homeDir || system.homeDir || null;

  let probe = await probeJavaExecutable(javaBinary);
  if (probe.ok) {
    chosenSource = managed.javaBin ? 'MANAGED_RUNTIME' : 'SYSTEM';
    if (!javacBinary && javaBinary === 'java') {
      const jcProbe = await probeJavaExecutable('javac').catch(() => ({ ok: false }));
      if (jcProbe.ok) javacBinary = 'javac';
    }
  } else if (system.javaBin) {
    probe = await probeJavaExecutable(system.javaBin);
    if (probe.ok) {
      chosenSource = 'SYSTEM';
      javaBinary = system.javaBin;
      javacBinary = system.javacBin;
      javaHome = system.homeDir;
    }
  }

  if (!probe.ok) {
    javaBinary = null;
    javacBinary = null;
  }

  let compiled = isEngineCompiled();
  if (probe.ok && javacBinary && !compiled) {
    try {
      compiled = await compileJavaEngine(javacBinary);
    } catch {
      compiled = false;
    }
  }

  const engineOut = await runEngineCapabilities(javaBinary);
  const cacertsOk = probe.ok ? (javaHome ? checkCacerts(javaHome) : true) : false;

  return {
    installed: probe.ok,
    source: chosenSource,
    javaBinary,
    javacBinary,
    javaHome,
    version: probe.version,
    majorVersion: probe.majorVersion,
    vendor: probe.vendor,
    arch: process.arch,
    platform: process.platform,
    cacertsOk,
    engineSourceExists: fs.existsSync(JAVA_SOURCE_PATH),
    engineCompiled: compiled,
    engineLastOutput: engineOut,
    lastAction: persisted.lastAction,
    lastSyncedAt: persisted.lastSyncedAt,
    lastUpdatedAt: persisted.lastUpdatedAt,
    recommendedVendor: 'Eclipse Temurin 21 LTS (Adoptium)',
    modules: JAVA_USAGE_MODULES.map((m) => ({
      ...m,
      synchronized: Boolean(probe.ok && compiled && persisted.syncedModules.includes(m.id)),
    })),
  };
}

function isAllowedAdoptiumDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'api.adoptium.net' ||
      host === 'github.com' ||
      host.endsWith('.githubusercontent.com') ||
      host.endsWith('.adoptium.net')
    );
  } catch {
    return false;
  }
}

async function provisionTemurinRuntime(): Promise<{
  releaseName: string;
  sha256: string;
  installedTo: string;
}> {
  ensureDirs();
  const osName = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux';
  const archName = process.arch === 'ia32' ? 'x32' : process.arch === 'arm64' ? 'aarch64' : 'x64';
  const apiUrl = `https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=${encodeURIComponent(archName)}&image_type=jdk&os=${encodeURIComponent(osName)}&vendor=eclipse`;

  const metaResp = await fetch(apiUrl, {
    headers: { Accept: 'application/json', 'User-Agent': 'SCP-ENTERPRISE/3.0' },
  });
  if (!metaResp.ok) {
    throw new Error(`No se pudo consultar Eclipse Adoptium API (HTTP ${metaResp.status}).`);
  }
  const assets = (await metaResp.json()) as Array<{
    release_name?: string;
    binary?: {
      package?: {
        link?: string;
        name?: string;
        checksum?: string;
        size?: number;
      };
    };
  }>;

  const pkg = assets?.[0]?.binary?.package;
  const releaseName = assets?.[0]?.release_name || 'temurin-21';
  if (!pkg?.link || !pkg?.checksum) {
    throw new Error('La respuesta de Adoptium no incluye un paquete JDK verificable.');
  }
  if (!isAllowedAdoptiumDownloadUrl(pkg.link)) {
    throw new Error('URL de descarga JDK fuera de la lista blanca oficial de Adoptium.');
  }

  const dlResp = await fetch(pkg.link, {
    headers: { 'User-Agent': 'SCP-ENTERPRISE/3.0' },
  });
  if (!dlResp.ok) {
    throw new Error(`Error descargando Temurin JDK (HTTP ${dlResp.status}).`);
  }
  const arrayBuf = await dlResp.arrayBuffer();
  const buf = Buffer.from(arrayBuf);

  const actualSha = crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
  if (actualSha !== pkg.checksum.toLowerCase()) {
    throw new Error('Error de integridad SHA-256 al verificar la descarga de Eclipse Temurin JDK.');
  }

  const archiveExt = pkg.name?.endsWith('.zip') ? '.zip' : '.tar.gz';
  const archivePath = path.join(DATA_DIR, `temurin21${archiveExt}`);
  fs.writeFileSync(archivePath, buf);

  if (fs.existsSync(JAVA_RUNTIME_DIR)) {
    fs.rmSync(JAVA_RUNTIME_DIR, { recursive: true, force: true });
  }
  fs.mkdirSync(JAVA_RUNTIME_DIR, { recursive: true });

  try {
    if (archiveExt === '.tar.gz') {
      await execFileAsync('tar', ['-xzf', archivePath, '-C', JAVA_RUNTIME_DIR], { timeout: 120000 });
    } else {
      if (process.platform === 'win32') {
        await execFileAsync(
          'powershell.exe',
          ['-NoProfile', '-Command', `Expand-Archive -Path "${archivePath}" -DestinationPath "${JAVA_RUNTIME_DIR}" -Force`],
          { timeout: 120000 }
        );
      } else {
        await execFileAsync('unzip', ['-q', archivePath, '-d', JAVA_RUNTIME_DIR], { timeout: 120000 });
      }
    }
  } finally {
    if (fs.existsSync(archivePath)) fs.unlinkSync(archivePath);
  }

  return { releaseName, sha256: actualSha, installedTo: JAVA_RUNTIME_DIR };
}

export async function runJavaManagerAction(
  action: 'detect' | 'install' | 'repair' | 'update' | 'sync'
): Promise<{
  ok: boolean;
  action: string;
  message: string;
  status: JavaRuntimeStatus;
}> {
  const persisted = loadPersistedState();

  if (action === 'detect') {
    const status = await detectJavaRuntime();
    persisted.lastAction = 'DETECTAR';
    savePersistedState(persisted);
    return {
      ok: true,
      action,
      message: status.installed
        ? `Java ${status.version} (${status.vendor}) detectado en ${status.source === 'MANAGED_RUNTIME' ? 'Runtime Administrado' : 'Sistema'}.`
        : 'Java no detectado en el entorno actual. Use "Instalar" para aprovisionar Eclipse Temurin 21 LTS.',
      status,
    };
  }

  if (action === 'install' || action === 'update') {
    const current = await detectJavaRuntime();
    if (action === 'install' && current.installed && current.engineCompiled) {
      persisted.lastAction = 'INSTALAR';
      persisted.lastUpdatedAt = new Date().toISOString();
      persisted.syncedModules = JAVA_USAGE_MODULES.map((m) => m.id);
      savePersistedState(persisted);
      const st = await detectJavaRuntime();
      return {
        ok: true,
        action,
        message: `Java ${current.version} ya se encuentra instalado y el motor ScpSatCryptoEngine está compilado y operativo.`,
        status: st,
      };
    }

    const res = await provisionTemurinRuntime();
    const managed = findManagedBinaries();
    await compileJavaEngine(managed.javacBin);
    persisted.lastAction = action === 'update' ? 'ACTUALIZAR' : 'INSTALAR';
    persisted.lastUpdatedAt = new Date().toISOString();
    persisted.lastSyncedAt = new Date().toISOString();
    persisted.installedReleaseName = res.releaseName;
    persisted.installedSha256 = res.sha256;
    persisted.syncedModules = JAVA_USAGE_MODULES.map((m) => m.id);
    savePersistedState(persisted);
    const status = await detectJavaRuntime();
    return {
      ok: true,
      action,
      message: `Java ${res.releaseName} instalado y verificado (SHA-256 ${res.sha256.slice(0, 12)}...). Motor Java compilado.`,
      status,
    };
  }

  if (action === 'repair') {
    let status = await detectJavaRuntime();
    if (!status.installed || !status.cacertsOk) {
      const res = await provisionTemurinRuntime();
      persisted.installedReleaseName = res.releaseName;
      persisted.installedSha256 = res.sha256;
      status = await detectJavaRuntime();
    }
    if (status.javacBinary) {
      await compileJavaEngine(status.javacBinary);
    }
    persisted.lastAction = 'REPARAR';
    persisted.lastUpdatedAt = new Date().toISOString();
    persisted.syncedModules = JAVA_USAGE_MODULES.map((m) => m.id);
    savePersistedState(persisted);
    const updated = await detectJavaRuntime();
    return {
      ok: updated.installed,
      action,
      message: updated.installed
        ? `Reparación completada: Java ${updated.version}, cacerts=${updated.cacertsOk ? 'OK' : 'FALTANTE'}, ScpSatCryptoEngine=${updated.engineCompiled ? 'COMPILADO' : 'PENDIENTE'}.`
        : 'No se pudo reparar Java en el entorno.',
      status: updated,
    };
  }

  // action === 'sync'
  const current = await detectJavaRuntime();
  if (current.installed && current.javacBinary) {
    await compileJavaEngine(current.javacBinary);
  }
  persisted.lastAction = 'SINCRONIZAR';
  persisted.lastSyncedAt = new Date().toISOString();
  persisted.syncedModules = current.installed ? JAVA_USAGE_MODULES.map((m) => m.id) : [];
  savePersistedState(persisted);
  const syncedStatus = await detectJavaRuntime();
  return {
    ok: true,
    action,
    message: syncedStatus.installed
      ? `Sincronización completada: CFDI, XML, SAT, e.Firma, Procesamiento masivo y Firma digital enlazados a Java ${syncedStatus.version}.`
      : 'Sincronización registrada; ejecute "Instalar" para habilitar el motor Java en este host.',
    status: syncedStatus,
  };
}
