import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const TARGETS = {
  'creator-x64': {
    edition: 'CREATOR',
    arch: 'x64',
    appId: 'com.sanchezconsulting.creator',
    productName: 'Sanchez Consulting Creador (64 bits)',
    shortcutName: 'Sanchez Consulting Creador',
    artifactPrefix: 'SanchezConsulting_Creador',
    outputSubdir: 'creator_x64',
  },
  'creator-ia32': {
    edition: 'CREATOR',
    arch: 'ia32',
    appId: 'com.sanchezconsulting.creator',
    productName: 'Sanchez Consulting Creador (32 bits)',
    shortcutName: 'Sanchez Consulting Creador (32 bits)',
    artifactPrefix: 'SanchezConsulting_Creador',
    outputSubdir: 'creator_ia32',
  },
  'client-x64': {
    edition: 'CLIENT',
    arch: 'x64',
    appId: 'com.sanchezconsulting.client',
    productName: 'Sanchez Consulting Cliente (64 bits)',
    shortcutName: 'Sanchez Consulting Cliente',
    artifactPrefix: 'SanchezConsulting_Cliente',
    outputSubdir: 'client_x64',
  },
  'client-ia32': {
    edition: 'CLIENT',
    arch: 'ia32',
    appId: 'com.sanchezconsulting.client',
    productName: 'Sanchez Consulting Cliente (32 bits)',
    shortcutName: 'Sanchez Consulting Cliente (32 bits)',
    artifactPrefix: 'SanchezConsulting_Cliente',
    outputSubdir: 'client_ia32',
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
  const serverUrl = process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
    ? process.env.APP_URL
    : 'https://ais-pre-oisixrkshavafjibiwpok5-261154205272.us-west2.run.app';

  const editionJson = {
    edition: cfg.edition,
    arch: cfg.arch,
    appId: cfg.appId,
    productName: cfg.productName,
    bundledVersion: '2.6.0',
    updateServerUrl: serverUrl,
    devServerUrl: 'https://ais-dev-oisixrkshavafjibiwpok5-261154205272.us-west2.run.app',
    autoUpdateOnStart: true,
    pollIntervalMs: 300000,
  };

  const ebConfigPath = path.join(ROOT, `.eb-${key}.json`);
  const ebConfig = {
    appId: cfg.appId,
    productName: cfg.productName,
    copyright: 'Copyright © Sanchez Consulting and Projections',
    directories: { output: `dist_windows/${cfg.outputSubdir}` },
    files: ['electron/**/*', 'www/**/*', 'icon.ico', 'package.json', 'node_modules/**/*'],
    win: {
      target: [
        { target: 'nsis', arch: [cfg.arch] },
        { target: 'portable', arch: [cfg.arch] },
        { target: 'zip', arch: [cfg.arch] },
      ],
      icon: 'icon.ico',
      artifactName: `${cfg.artifactPrefix}_\${version}_${cfg.arch}_\${target}.\${ext}`,
    },
    nsis: {
      oneClick: false,
      perMachine: false,
      allowToChangeInstallationDirectory: true,
      createDesktopShortcut: true,
      createStartMenuShortcut: true,
      shortcutName: cfg.shortcutName,
      artifactName: `${cfg.artifactPrefix}_Setup_${cfg.arch}.\${ext}`,
    },
    portable: {
      artifactName: `${cfg.artifactPrefix}_Portable_${cfg.arch}.\${ext}`,
    },
  };

  try {
    fs.writeFileSync(edPath, JSON.stringify(editionJson, null, 2), 'utf8');
    fs.writeFileSync(ebConfigPath, JSON.stringify(ebConfig, null, 2), 'utf8');
    const archFlag = cfg.arch === 'ia32' ? '--ia32' : '--x64';
    console.log(`[SCP Build] Compilando ${cfg.productName} (${cfg.arch})...`);
    execSync(`npx electron-builder --win ${archFlag} --config "${ebConfigPath}"`, {
      cwd: ROOT,
      stdio: 'inherit',
    });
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
