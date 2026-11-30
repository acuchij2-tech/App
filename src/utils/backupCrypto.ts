import { CfdiRecord, FirmIdentity, FirmLogos, TaxRegime } from '../types/accounting';

export interface EncryptedBackupEnvelope {
  format: 'SCP_ENCRYPTED_BACKUP_V1';
  firm: string;
  cipher: 'AES-256-GCM';
  kdf: 'PBKDF2-HMAC-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  createdAt: string;
  ciphertext: string;
}

export interface BackupSessionPayload {
  schemaVersion: 1;
  exportedAt: string;
  identity: FirmIdentity;
  cfdis: CfdiRecord[];
  dictamenText: string;
}

const PBKDF2_ITERATIONS = 210000;
const SAFE_IMAGE_DATA_URL_REGEX =
  /^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/i;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function deriveAes256Key(
  password: string,
  salt: Uint8Array,
  iterations: number
): Promise<CryptoKey> {
  if (!globalThis.crypto?.subtle) {
    throw new Error(
      'WebCrypto (crypto.subtle) no está disponible en este contexto de navegador.'
    );
  }
  const encoder = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(encoder.encode(password)),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function createEncryptedBackupFile(params: {
  password: string;
  identity: FirmIdentity;
  cfdis: CfdiRecord[];
  dictamenText: string;
}): Promise<EncryptedBackupEnvelope> {
  if (params.password.length < 6) {
    throw new Error('La contraseña debe tener al menos 6 caracteres para cifrar el respaldo.');
  }

  const payload: BackupSessionPayload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    identity: params.identity,
    cfdis: params.cfdis,
    dictamenText: params.dictamenText,
  };

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAes256Key(params.password, salt, PBKDF2_ITERATIONS);

  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const encryptedBuf = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
    },
    key,
    toArrayBuffer(encoded)
  );

  return {
    format: 'SCP_ENCRYPTED_BACKUP_V1',
    firm: params.identity.firmName,
    cipher: 'AES-256-GCM',
    kdf: 'PBKDF2-HMAC-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    createdAt: payload.exportedAt,
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuf)),
  };
}

export function parseBackupEnvelopePreview(jsonText: string): EncryptedBackupEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('El archivo seleccionado no contiene un formato JSON válido.');
  }

  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('Estructura de respaldo inválida.');
  }

  const obj = parsed as Record<string, unknown>;
  if (
    obj.format !== 'SCP_ENCRYPTED_BACKUP_V1' ||
    obj.cipher !== 'AES-256-GCM' ||
    typeof obj.salt !== 'string' ||
    typeof obj.iv !== 'string' ||
    typeof obj.ciphertext !== 'string' ||
    typeof obj.iterations !== 'number' ||
    obj.iterations < 10000 ||
    obj.iterations > 2000000
  ) {
    throw new Error(
      'El archivo no corresponde a un respaldo cifrado AES-256-GCM válido de este sistema.'
    );
  }

  return obj as unknown as EncryptedBackupEnvelope;
}

function sanitizeLogo(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (SAFE_IMAGE_DATA_URL_REGEX.test(value.trim())) {
    return value.trim();
  }
  return null;
}

function validateRestoredPayload(raw: unknown): BackupSessionPayload {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Los datos descifrados no tienen una estructura válida.');
  }
  const obj = raw as Record<string, unknown>;
  if (
    obj.schemaVersion !== 1 ||
    typeof obj.identity !== 'object' ||
    obj.identity === null ||
    !Array.isArray(obj.cfdis)
  ) {
    throw new Error('El contenido del respaldo está incompleto o tiene una versión incompatible.');
  }

  const rawId = obj.identity as Record<string, unknown>;
  const rawLogos = (
    typeof rawId.logos === 'object' && rawId.logos !== null ? rawId.logos : {}
  ) as Record<string, unknown>;

  const logos: FirmLogos = {
    primary: sanitizeLogo(rawLogos.primary),
    secondary: sanitizeLogo(rawLogos.secondary),
    seal: sanitizeLogo(rawLogos.seal),
  };

  const validRegimes = new Set<string>(Object.values(TaxRegime));
  const taxRegime =
    typeof rawId.taxRegime === 'string' && validRegimes.has(rawId.taxRegime)
      ? (rawId.taxRegime as TaxRegime)
      : TaxRegime.PM_GENERAL_SAS;

  const identity: FirmIdentity = {
    firmName:
      typeof rawId.firmName === 'string'
        ? rawId.firmName
        : 'SANCHEZ CONSULTING AND PROJECTIONS',
    firmRfc: typeof rawId.firmRfc === 'string' ? rawId.firmRfc : 'SCP250915SA9',
    consultantName:
      typeof rawId.consultantName === 'string'
        ? rawId.consultantName
        : 'José Antonio Sánchez Acuchi',
    consultantTitle:
      typeof rawId.consultantTitle === 'string'
        ? rawId.consultantTitle
        : 'Contador Público Certificado / Representante Legal',
    clientName:
      typeof rawId.clientName === 'string'
        ? rawId.clientName
        : 'SANCHEZ CONSULTING AND PROJECTIONS',
    clientRfc: typeof rawId.clientRfc === 'string' ? rawId.clientRfc : 'SCP250915SA9',
    fiscalPeriod: typeof rawId.fiscalPeriod === 'string' ? rawId.fiscalPeriod : '2026-11',
    taxRegime,
    coeficienteUtilidad:
      typeof rawId.coeficienteUtilidad === 'number' && Number.isFinite(rawId.coeficienteUtilidad)
        ? rawId.coeficienteUtilidad
        : 0.185,
    capitalSocial:
      typeof rawId.capitalSocial === 'number' && Number.isFinite(rawId.capitalSocial)
        ? rawId.capitalSocial
        : 250000,
    saldoFavorIvaAnterior:
      typeof rawId.saldoFavorIvaAnterior === 'number' &&
      Number.isFinite(rawId.saldoFavorIvaAnterior)
        ? rawId.saldoFavorIvaAnterior
        : 0,
    pagosProvisionalesAnteriores:
      typeof rawId.pagosProvisionalesAnteriores === 'number' &&
      Number.isFinite(rawId.pagosProvisionalesAnteriores)
        ? rawId.pagosProvisionalesAnteriores
        : 0,
    logos,
  };

  const cfdis = obj.cfdis.filter(
    (item): item is CfdiRecord =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as CfdiRecord).uuid === 'string' &&
      typeof (item as CfdiRecord).subtotal === 'number'
  );

  return {
    schemaVersion: 1,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
    identity,
    cfdis,
    dictamenText: typeof obj.dictamenText === 'string' ? obj.dictamenText : '',
  };
}

export async function decryptBackupEnvelope(
  envelope: EncryptedBackupEnvelope,
  password: string
): Promise<BackupSessionPayload> {
  if (!password) {
    throw new Error('Ingrese la contraseña para descifrar el archivo de respaldo.');
  }

  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);

  const key = await deriveAes256Key(password, salt, envelope.iterations);

  try {
    const decryptedBuf = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
      },
      key,
      toArrayBuffer(ciphertext)
    );
    const jsonString = new TextDecoder().decode(decryptedBuf);
    const parsed = JSON.parse(jsonString);
    return validateRestoredPayload(parsed);
  } catch {
    throw new Error(
      'Contraseña incorrecta o archivo de respaldo alterado. No fue posible autenticar el cifrado AES-256-GCM.'
    );
  }
}
