import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const TARGETS = {
  'creator-x64': {
    edition: 'CREATOR',
    arch: 'x64',
    appId: 'com.sanchezconsulting.scp.maestro',
    productName: 'FISCACONTA•v3.0.0 Maestro (64 bits)',
    shortcutName: 'FISCACONTA•v3.0.0 Maestro',
    installerFileName: 'SCP-Maestro-Win64-Setup.exe',
    portableFileName: 'SCP-Maestro-Win64-Portable.exe',
    zipFileName: 'SCP-Maestro-Win64.zip',
    outputSubdir: 'maestro_x64',
  },
  'creator-ia32': {
    edition: 'CREATOR',
    arch: 'ia32',
    appId: 'com.sanchezconsulting.scp.maestro',
    productName: 'FISCACONTA•v3.0.0 Maestro (32 bits)',
    shortcutName: 'FISCACONTA•v3.0.0 Maestro (32 bits)',
    installerFileName: 'SCP-Maestro-Win32-Setup.exe',
    portableFileName: 'SCP-Maestro-Win32-Portable.exe',
    zipFileName: 'SCP-Maestro-Win32.zip',
    outputSubdir: 'maestro_ia32',
  },
  'client-x64': {
    edition: 'CLIENT',
    arch: 'x64',
    appId: 'com.sanchezconsulting.scp.cliente',
    productName: 'FISCACONTA•v3.0.0 Cliente (64 bits)',
    shortcutName: 'FISCACONTA•v3.0.0 Cliente',
    installerFileName: 'SCP-Cliente-Win64-Setup.exe',
    portableFileName: 'SCP-Cliente-Win64-Portable.exe',
    zipFileName: 'SCP-Cliente-Win64.zip',
    outputSubdir: 'cliente_x64',
  },
  'client-ia32': {
    edition: 'CLIENT',
    arch: 'ia32',
    appId: 'com.sanchezconsulting.scp.cliente',
    productName: 'FISCACONTA•v3.0.0 Cliente (32 bits)',
    shortcutName: 'FISCACONTA•v3.0.0 Cliente (32 bits)',
    installerFileName: 'SCP-Cliente-Win32-Setup.exe',
    portableFileName: 'SCP-Cliente-Win32-Portable.exe',
    zipFileName: 'SCP-Cliente-Win32.zip',
    outputSubdir: 'cliente_ia32',
  },
};

function syncWww() {
  const src = path.join(ROOT, 'index.html');
  const wwwDir = path.join(ROOT, 'www');
  fs.mkdirSync(wwwDir, { recursive: true });
  fs.copyFileSync(src, path.join(wwwDir, 'index.html'));
}

function buildTarget(key) {
  const cfg = TARGETS[key];
  if (!cfg) throw new Error(`Target inválido: ${key}`);
  syncWww();

  const edPath = path.join(ROOT, 'electron', 'edition-config.json');
  const prevEd = fs.existsSync(edPath) ? fs.readFileSync(edPath, 'utf8') : null;
  const serverUrl =
    process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
      ? process.env.APP_URL
      : 'https://ais-pre-thprngtsku4esyxucch7sw-261154205272.us-west2.run.app';

  const editionJson = {
    edition: cfg.edition,
    arch: cfg.arch,
    appId: cfg.appId,
    productName: cfg.productName,
    bundledVersion: '3.0.0',
    updateServerUrl: serverUrl,
    devServerUrl: 'https://ais-dev-thprngtsku4esyxucch7sw-261154205272.us-west2.run.app',
    autoUpdateOnStart: true,
    pollIntervalMs: 300000,
  };

  const outDir = path.join(ROOT, 'dist_windows', cfg.outputSubdir);
  const ebConfigPath = path.join(ROOT, `.eb-${key}.json`);
  const optionalDepsPs1 = path.join(ROOT, 'build', 'check-windows-deps.ps1');
  const optionalNsis = path.join(ROOT, 'build', 'installer.nsh');
  const filesList = [
    'electron/**/*',
    'www/**/*',
    ...(fs.existsSync(optionalDepsPs1) ? ['build/check-windows-deps.ps1'] : []),
    'java/ScpSatCryptoEngine.java',
    'icon.ico',
    'package.json',
  ];
  const ebConfig = {
    appId: cfg.appId,
    productName: cfg.productName,
    copyright: 'Copyright © SANCHEZ CONSULTING AND PROJECTIONS S.A.S. DE C.V.',
    directories: { output: `dist_windows/${cfg.outputSubdir}` },
    files: filesList,
    win: {
      target: [
        { target: 'nsis', arch: [cfg.arch] },
        { target: 'portable', arch: [cfg.arch] },
        { target: 'zip', arch: [cfg.arch] },
      ],
      icon: 'icon.ico',
      publisherName: 'SANCHEZ CONSULTING AND PROJECTIONS S.A.S. DE C.V.',
      signtoolOptions: {
        signingHashAlgorithms: ['sha256'],
        rfc3161TimeStampServer: 'http://timestamp.digicert.com',
        verifyUpdateCodeSignature: false,
      },
      artifactName: cfg.zipFileName,
    },
    nsis: {
      oneClick: false,
      perMachine: true,
      allowToChangeInstallationDirectory: true,
      createDesktopShortcut: true,
      createStartMenuShortcut: true,
      shortcutName: cfg.shortcutName,
      ...(fs.existsSync(optionalNsis) ? { include: 'build/installer.nsh' } : {}),
      artifactName: cfg.installerFileName,
    },
    portable: {
      artifactName: cfg.portableFileName,
    },
  };

  try {
    fs.writeFileSync(edPath, JSON.stringify(editionJson, null, 2), 'utf8');
    fs.writeFileSync(ebConfigPath, JSON.stringify(ebConfig, null, 2), 'utf8');
    const archFlag = cfg.arch === 'ia32' ? '--ia32' : '--x64';
    const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    console.log(`[SCP Build] Compilando ${cfg.installerFileName} (${cfg.arch})...`);
    execFileSync(npxBin, ['electron-builder', '--win', archFlag, '--config', ebConfigPath], {
      cwd: ROOT,
      stdio: 'inherit',
    });

    // Copiar instalador con nombre oficial en dist_windows/ raiz
    const builtExe = path.join(outDir, cfg.installerFileName);
    if (fs.existsSync(builtExe)) {
      fs.copyFileSync(builtExe, path.join(ROOT, 'dist_windows', cfg.installerFileName));
    }
  } finally {
    if (fs.existsSync(ebConfigPath)) fs.unlinkSync(ebConfigPath);
    if (prevEd !== null) fs.writeFileSync(edPath, prevEd, 'utf8');
  }
}

const arg = process.argv[2] || 'all';
const keys = arg === 'all' ? Object.keys(TARGETS) : [arg];
for (const k of keys) {
  buildTarget(k);
}
