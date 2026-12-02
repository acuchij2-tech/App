import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { argon2id, argon2Verify } from 'hash-wasm';

export type EnterpriseRole =
  | 'SUPER_ADMIN'
  | 'ADMIN_DESPACHO'
  | 'CONTADOR_SENIOR'
  | 'AUXILIAR_FISCAL'
  | 'AUDITOR'
  | 'CLIENTE_TITULAR';

export const ENTERPRISE_ROLES: Record<
  EnterpriseRole,
  { label: string; description: string; permissions: string[] }
> = {
  SUPER_ADMIN: {
    label: 'Super Administrador SaaS',
    description: 'Control total multiempresa, emisión de licencias, órdenes de compra, seguridad, APIs y OTA.',
    permissions: ['*'],
  },
  ADMIN_DESPACHO: {
    label: 'Administrador de Despacho',
    description: 'Gestión de sucursales, usuarios, clientes, certificados, SAT, CFDI, reportes y respaldos.',
    permissions: [
      'clients:read',
      'clients:write',
      'branches:read',
      'branches:write',
      'users:read',
      'users:write',
      'purchase_orders:read',
      'licenses:read',
      'sat:execute',
      'cfdi:read',
      'cfdi:write',
      'xml:process',
      'efirma:manage',
      'csd:manage',
      'lco:manage',
      'efos:manage',
      'risk:read',
      'reports:read',
      'reports:export',
      'signatures:execute',
      'backups:manage',
      'audit:read',
      'support:manage',
      'security:read',
    ],
  },
  CONTADOR_SENIOR: {
    label: 'Contador Público Senior',
    description: 'Operación fiscal completa, contabilidad NIF, validaciones LCO/EFOS, dictámenes y firma digital.',
    permissions: [
      'clients:read',
      'branches:read',
      'sat:execute',
      'cfdi:read',
      'cfdi:write',
      'xml:process',
      'efirma:manage',
      'csd:manage',
      'lco:manage',
      'efos:manage',
      'risk:read',
      'reports:read',
      'reports:export',
      'signatures:execute',
      'backups:manage',
      'support:manage',
    ],
  },
  AUXILIAR_FISCAL: {
    label: 'Auxiliar Contable y Fiscal',
    description: 'Carga XML, descarga masiva CFDI, validaciones preliminares LCO/EFOS y preparación de reportes.',
    permissions: [
      'clients:read',
      'branches:read',
      'sat:execute',
      'cfdi:read',
      'cfdi:write',
      'xml:process',
      'lco:read',
      'efos:read',
      'risk:read',
      'reports:read',
      'support:manage',
    ],
  },
  AUDITOR: {
    label: 'Auditor Externo / Cumplimiento',
    description: 'Lectura de CFDI, riesgo fiscal, LCO, EFOS 69-B, reportes e historial inmutable de auditoría.',
    permissions: [
      'clients:read',
      'branches:read',
      'cfdi:read',
      'lco:read',
      'efos:read',
      'risk:read',
      'reports:read',
      'audit:read',
      'licenses:read',
    ],
  },
  CLIENTE_TITULAR: {
    label: 'Cliente Titular (ID SCP-AAAA-CLXXXXXX)',
    description: 'Operación del sistema, personalización de despacho, configuración de logo, certificados propios y reportes propios (sin acceso a licencias globales, usuarios globales, seguridad, respaldos ni configuración comercial maestra).',
    permissions: [
      'clients:read',
      'identity:manage',
      'branches:read',
      'branches:write',
      'sat:execute',
      'cfdi:read',
      'cfdi:write',
      'xml:process',
      'efirma:manage',
      'csd:manage',
      'lco:read',
      'lco:manage',
      'efos:read',
      'efos:manage',
      'risk:read',
      'reports:read',
      'reports:export',
      'signatures:execute',
      'updates:read',
      'support:manage',
    ],
  },
};

export const MASTER_PANEL_USERNAME = 'admin_sanchez';

export function isMasterPanelUser(username: string, role: string): boolean {
  return String(username || '').trim().toLowerCase() === MASTER_PANEL_USERNAME && role === 'SUPER_ADMIN';
}

export const CLIENT_ID_RX = /^SCP-\d{4}-CL\d{6}$/;
export const PO_FOLIO_RX = /^SCP-OC-\d{4}-\d{6}$/;
export const LICENSE_ID_RX = /^SCP-LIC-\d{4}-\d{6}$/;
export const RFC_RX = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;

export function formatClientId(year: number, seq: number): string {
  const y = Math.max(2024, Math.min(2099, Math.trunc(year)));
  const s = String(Math.max(1, Math.trunc(seq))).padStart(6, '0');
  return `SCP-${y}-CL${s}`;
}

export function formatPurchaseOrderFolio(year: number, seq: number): string {
  const y = Math.max(2024, Math.min(2099, Math.trunc(year)));
  const s = String(Math.max(1, Math.trunc(seq))).padStart(6, '0');
  return `SCP-OC-${y}-${s}`;
}

export function formatLicenseId(year: number, seq: number): string {
  const y = Math.max(2024, Math.min(2099, Math.trunc(year)));
  const s = String(Math.max(1, Math.trunc(seq))).padStart(6, '0');
  return `SCP-LIC-${y}-${s}`;
}

const DATA_DIR = path.resolve(process.cwd(), '.scp-data');
const KEYS_PATH = path.resolve(DATA_DIR, '.server-keys.json');

interface ServerKeyRing {
  jwtSecret: string;
  aesMasterKeyHex: string;
  licenseHmacKeyHex: string;
}

let cachedKeyRing: ServerKeyRing | null = null;

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

function getServerKeyRing(): ServerKeyRing {
  if (cachedKeyRing) return cachedKeyRing;
  ensureDataDir();

  let persisted: Partial<ServerKeyRing> = {};
  if (fs.existsSync(KEYS_PATH)) {
    try {
      persisted = JSON.parse(fs.readFileSync(KEYS_PATH, 'utf8')) as Partial<ServerKeyRing>;
    } catch {
      persisted = {};
    }
  }

  const jwtSecret =
    (process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 32
      ? process.env.JWT_SECRET.trim()
      : persisted.jwtSecret) || crypto.randomBytes(48).toString('hex');

  const aesMasterKeyHex =
    (process.env.SCP_AES_KEY && /^[0-9a-fA-F]{64}$/.test(process.env.SCP_AES_KEY.trim())
      ? process.env.SCP_AES_KEY.trim()
      : persisted.aesMasterKeyHex) || crypto.randomBytes(32).toString('hex');

  const licenseHmacKeyHex =
    (process.env.SCP_LICENSE_HMAC_KEY && /^[0-9a-fA-F]{64}$/.test(process.env.SCP_LICENSE_HMAC_KEY.trim())
      ? process.env.SCP_LICENSE_HMAC_KEY.trim()
      : persisted.licenseHmacKeyHex) || crypto.randomBytes(32).toString('hex');

  const ring: ServerKeyRing = { jwtSecret, aesMasterKeyHex, licenseHmacKeyHex };
  if (
    persisted.jwtSecret !== ring.jwtSecret ||
    persisted.aesMasterKeyHex !== ring.aesMasterKeyHex ||
    persisted.licenseHmacKeyHex !== ring.licenseHmacKeyHex
  ) {
    fs.writeFileSync(KEYS_PATH, JSON.stringify(ring, null, 2), { mode: 0o600 });
  }
  cachedKeyRing = ring;
  return ring;
}

export async function hashPasswordArgon2id(password: string): Promise<string> {
  const clean = String(password || '');
  if (!clean) throw new Error('La contraseña no puede estar vacía.');
  const salt = crypto.randomBytes(16);
  return argon2id({
    password: clean,
    salt,
    parallelism: 1,
    iterations: 3,
    memorySize: 32768,
    hashLength: 32,
    outputType: 'encoded',
  });
}

export async function verifyPasswordArgon2id(password: string, hash: string): Promise<boolean> {
  if (!password || !hash || !hash.startsWith('$argon2')) return false;
  try {
    return await argon2Verify({ password, hash });
  } catch {
    return false;
  }
}

function deriveAesKey(customPassphrase?: string): Buffer {
  if (customPassphrase && customPassphrase.trim()) {
    return crypto.scryptSync(customPassphrase.trim(), 'SCP_ENTERPRISE_AES256_SALT_V1', 32);
  }
  return Buffer.from(getServerKeyRing().aesMasterKeyHex, 'hex');
}

export function encryptAes256Gcm(plaintext: string, customPassphrase?: string): string {
  const key = deriveAesKey(customPassphrase);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `SCP-AES256-GCM.v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptAes256Gcm(envelope: string, customPassphrase?: string): string {
  const parts = String(envelope || '').trim().split('.');
  if (parts.length !== 5 || parts[0] !== 'SCP-AES256-GCM' || parts[1] !== 'v1') {
    throw new Error('Formato de paquete cifrado AES-256-GCM inválido.');
  }
  const key = deriveAesKey(customPassphrase);
  const iv = Buffer.from(parts[2], 'base64url');
  const tag = Buffer.from(parts[3], 'base64url');
  const ciphertext = Buffer.from(parts[4], 'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export interface JwtClaims {
  sub: string;
  username: string;
  role: EnterpriseRole;
  companyId: string | null;
  branchIds: string[];
  permissions: string[];
  scope: 'FULL' | 'PASSWORD_CHANGE_REQUIRED';
  jti: string;
  iat: number;
  exp: number;
}

export function signJwt(
  claims: Omit<JwtClaims, 'jti' | 'iat' | 'exp'>,
  ttlSeconds = 12 * 3600
): { token: string; jti: string; expiresAt: string } {
  const now = Math.floor(Date.now() / 1000);
  const jti = crypto.randomUUID();
  const fullClaims: JwtClaims = {
    ...claims,
    jti,
    iat: now,
    exp: now + ttlSeconds,
  };
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' }), 'utf8').toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(fullClaims), 'utf8').toString('base64url');
  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = crypto
    .createHmac('sha256', getServerKeyRing().jwtSecret)
    .update(signingInput)
    .digest('base64url');
  return {
    token: `${signingInput}.${sig}`,
    jti,
    expiresAt: new Date((now + ttlSeconds) * 1000).toISOString(),
  };
}

export function verifyJwt(token: string): JwtClaims | null {
  const parts = String(token || '').trim().split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const expected = crypto
    .createHmac('sha256', getServerKeyRing().jwtSecret)
    .update(`${headerB64}.${payloadB64}`)
    .digest('base64url');
  const bufA = Buffer.from(sigB64, 'utf8');
  const bufB = Buffer.from(expected, 'utf8');
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as JwtClaims;
    if (!payload.sub || !payload.exp || payload.exp <= Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function signLicenseHmac(fields: {
  licenseId: string;
  clientId: string;
  rfc: string;
  userId: string;
  planCode: string;
  expiresAt: string;
}): string {
  const canonical = [
    fields.licenseId,
    fields.clientId,
    fields.rfc.toUpperCase(),
    fields.userId,
    fields.planCode,
    fields.expiresAt,
  ].join('|');
  return crypto
    .createHmac('sha256', getServerKeyRing().licenseHmacKeyHex)
    .update(canonical, 'utf8')
    .digest('hex')
    .toUpperCase();
}

export function verifyLicenseHmac(
  fields: {
    licenseId: string;
    clientId: string;
    rfc: string;
    userId: string;
    planCode: string;
    expiresAt: string;
  },
  hmacHex: string
): boolean {
  const expected = signLicenseHmac(fields);
  const a = Buffer.from(String(hmacHex || '').toUpperCase(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function generateApiKeyPair(kind: 'PUBLIC' | 'PRIVATE'): {
  rawKey: string;
  prefix: string;
  sha256: string;
} {
  const envPrefix = kind === 'PUBLIC' ? 'scp_pub_' : 'scp_sec_';
  const rawSecret = crypto.randomBytes(24).toString('base64url');
  const rawKey = `${envPrefix}${rawSecret}`;
  const prefix = rawKey.slice(0, 14);
  const sha256 = hashApiKey(rawKey);
  return { rawKey, prefix, sha256 };
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(String(rawKey || ''), 'utf8').digest('hex');
}

export function hasPermission(permissions: string[], required: string): boolean {
  if (permissions.includes('*')) return true;
  if (permissions.includes(required)) return true;
  const [domain] = required.split(':');
  return permissions.includes(`${domain}:*`);
}
