import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  CLIENT_ID_RX,
  decryptAes256Gcm,
  encryptAes256Gcm,
  ENTERPRISE_ROLES,
  type EnterpriseRole,
  formatClientId,
  formatLicenseId,
  formatPurchaseOrderFolio,
  generateApiKeyPair,
  hashApiKey,
  hashPasswordArgon2id,
  type JwtClaims,
  LICENSE_ID_RX,
  MASTER_PANEL_USERNAME,
  PO_FOLIO_RX,
  RFC_RX,
  signJwt,
  signLicenseHmac,
  verifyLicenseHmac,
  verifyPasswordArgon2id,
} from './enterpriseSecurity.ts';
import type { EfosRecord, InspectedSatCertificate, LcoEntry } from './satValidationService.ts';

const DATA_DIR = path.resolve(process.cwd(), '.scp-data');
const DB_PATH = path.resolve(DATA_DIR, 'enterprise-db.json');
const LCO_PATH = path.resolve(DATA_DIR, 'lco-index.json');
const EFOS_PATH = path.resolve(DATA_DIR, 'efos-69b.json');

export type CommercialPlanCode = 'BASICO' | 'PROFESIONAL' | 'DESPACHO_FULL' | 'ENTERPRISE';

export const COMMERCIAL_PLANS: Record<
  CommercialPlanCode,
  {
    code: CommercialPlanCode;
    label: string;
    maxCompanies: number;
    maxBranches: number;
    maxUsers: number;
    maxCfdisMonth: number;
  }
> = {
  BASICO: { code: 'BASICO', label: 'Plan Básico', maxCompanies: 15, maxBranches: 3, maxUsers: 5, maxCfdisMonth: 5000 },
  PROFESIONAL: { code: 'PROFESIONAL', label: 'Plan Profesional', maxCompanies: 50, maxBranches: 15, maxUsers: 20, maxCfdisMonth: 25000 },
  DESPACHO_FULL: { code: 'DESPACHO_FULL', label: 'Plan Despacho Full', maxCompanies: 100, maxBranches: 50, maxUsers: 60, maxCfdisMonth: 100000 },
  ENTERPRISE: { code: 'ENTERPRISE', label: 'Plan Corporativo Ilimitado', maxCompanies: 500, maxBranches: 200, maxUsers: 250, maxCfdisMonth: 500000 },
};

export interface EnterpriseCompanyBranding {
  commercialName?: string;
  consultantName?: string;
  consultantTitle?: string;
  contadorNombre?: string;
  contadorCedula?: string;
  contadorAcreditacion?: string;
  logoPrimary?: string;
  logoSecondary?: string;
  logoSeal?: string;
  updatedAt?: string;
}

export interface EnterpriseCompany {
  id: string;
  clientId: string; // SCP-AAAA-CLXXXXXX
  razonSocial: string;
  rfc: string;
  regimenFiscal: string;
  email: string;
  telefono: string;
  planCode: CommercialPlanCode;
  status: 'ACTIVO' | 'SUSPENDIDO';
  branding?: EnterpriseCompanyBranding;
  createdAt: string;
}

export interface EnterpriseBranch {
  id: string;
  companyId: string;
  code: string;
  name: string;
  rfc: string;
  zipCode: string;
  address: string;
  phone: string;
  isHeadquarters: boolean;
  active: boolean;
  createdAt: string;
}

export interface EnterpriseUser {
  id: string;
  username: string; // Para clientes: SCP-AAAA-CLXXXXXX
  fullName: string;
  email: string;
  companyId: string | null;
  branchIds: string[];
  role: EnterpriseRole;
  permissions: string[];
  passwordHash: string;
  mustChangePassword: boolean;
  status: 'ACTIVO' | 'BLOQUEADO';
  lastLoginAt: string | null;
  passwordUpdatedAt: string | null;
  createdAt: string;
}

export interface EnterprisePurchaseOrder {
  folio: string; // SCP-OC-AAAA-XXXXXX
  companyId: string;
  clientId: string; // SCP-AAAA-CLXXXXXX
  clientName: string;
  rfc: string;
  email: string;
  planCode: CommercialPlanCode;
  durationMonths: number;
  amountMxn: number;
  currency: 'MXN';
  paymentMethod: 'SPEI' | 'TRANSFERENCIA' | 'TARJETA';
  speiReference: string;
  status: 'PENDIENTE_PAGO' | 'PAGADA' | 'CANCELADA';
  licenseId: string | null;
  notes: string;
  createdAt: string;
  paidAt: string | null;
}

export interface EnterpriseLicense {
  licenseId: string; // SCP-LIC-AAAA-XXXXXX
  purchaseOrderFolio: string | null;
  clientId: string; // SCP-AAAA-CLXXXXXX
  clientName: string;
  rfc: string;
  userId: string; // SCP-AAAA-CLXXXXXX
  planCode: CommercialPlanCode;
  planLabel: string;
  maxCompanies: number;
  maxBranches: number;
  maxUsers: number;
  maxCfdisMonth: number;
  issuedAt: string;
  expiresAt: string;
  status: 'ACTIVA' | 'SUSPENDIDA' | 'REVOCADA';
  signatureHmac: string;
  lastValidatedAt: string | null;
}

export interface StoredSatCertificate {
  id: string;
  companyId: string;
  branchId: string | null;
  kind: 'EFIRMA' | 'CSD' | 'INDETERMINADO';
  rfc: string;
  curp: string;
  commonName: string;
  organizationalUnit: string;
  serialNumberSat: string;
  serialDecimal: string;
  issuerName: string;
  validFrom: string;
  validTo: string;
  keyMatched: boolean | null;
  fingerprintSha256: string;
  cerEncrypted: string;
  uploadedBy: string;
  uploadedAt: string;
}

export interface StoredDigitalSignature {
  id: string;
  companyId: string;
  rfc: string;
  documentType: string;
  documentFolio: string;
  documentHashSha256: string;
  signerRole: string;
  signerRfc: string;
  signerName: string;
  certSerialSat: string;
  selloDigital: string;
  signedAt: string;
}

export interface StoredApiKey {
  id: string;
  name: string;
  kind: 'PUBLIC' | 'PRIVATE';
  prefix: string;
  keySha256: string;
  companyId: string | null;
  scopes: string[];
  active: boolean;
  createdBy: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface SupportTicket {
  id: string;
  companyId: string | null;
  clientId: string;
  subject: string;
  category: 'SAT_WS' | 'CFDI_XML' | 'LICENCIAMIENTO' | 'CONTABILIDAD' | 'SEGURIDAD' | 'SOPORTE_GENERAL';
  priority: 'BAJA' | 'MEDIA' | 'ALTA' | 'CRITICA';
  status: 'ABIERTO' | 'EN_PROCESO' | 'RESUELTO' | 'CERRADO';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  messages: Array<{
    id: string;
    author: string;
    role: string;
    body: string;
    createdAt: string;
  }>;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  role: string;
  companyId: string | null;
  module: string;
  action: string;
  targetId: string;
  detail: string;
  ip: string;
}

export interface ActiveJwtSession {
  jti: string;
  userId: string;
  username: string;
  role: EnterpriseRole;
  companyId: string | null;
  issuedAt: string;
  expiresAt: string;
  ip: string;
  revoked: boolean;
}

export interface CommercialSalesConfig {
  providerLegalName: string;
  providerRfc: string;
  bankName: string;
  accountHolder: string;
  accountNumber: string;
  clabe: string;
  priceBasicoAnual: number;
  priceProfesionalAnual: number;
  priceDespachoFullAnual: number;
  priceEnterpriseAnual: number;
  salesEmail: string;
  poSubmissionEmail: string;
  paymentReceiptEmail: string;
  salesWhatsapp: string;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpWebhookUrl: string;
}

export interface VisualShowcaseModuleItem {
  id: string;
  title: string;
  description: string;
  badge: string;
}

export interface VisualShowcasePreviewItem {
  id: string;
  title: string;
  caption: string;
  accentTag: string;
}

export interface VisualShowcaseGuideStep {
  step: string;
  title: string;
  detail: string;
}

export interface VisualShowcaseConfig {
  systemName: string;
  tagline: string;
  logoDataUrl: string;
  primaryColor: string;
  accentColor: string;
  surfaceColor: string;
  companyName: string;
  companyRfc: string;
  supportPhone: string;
  supportEmail: string;
  companyAddress: string;
  heroDescription: string;
  modules: VisualShowcaseModuleItem[];
  previewHighlights: VisualShowcasePreviewItem[];
  quickGuideSteps: VisualShowcaseGuideStep[];
  configRevision: string;
  updatedAt: string;
}

export interface EnterpriseDb {
  schemaVersion: number;
  counters: {
    clientSeq: number;
    poSeq: number;
    licenseSeq: number;
    ticketSeq: number;
  };
  commercialConfig: CommercialSalesConfig;
  visualConfig: VisualShowcaseConfig;
  companies: EnterpriseCompany[];
  branches: EnterpriseBranch[];
  users: EnterpriseUser[];
  purchaseOrders: EnterprisePurchaseOrder[];
  licenses: EnterpriseLicense[];
  certificates: StoredSatCertificate[];
  digitalSignatures: StoredDigitalSignature[];
  apiKeys: StoredApiKey[];
  supportTickets: SupportTicket[];
  auditLogs: AuditLogEntry[];
  sessions: ActiveJwtSession[];
  otpTokens: Array<{
    email: string;
    username: string;
    codeSha256: string;
    expiresAt: number;
    used: boolean;
  }>;
  satCatalogMeta: {
    lcoUpdatedAt: string | null;
    lcoSource: string | null;
    lcoCount: number;
    efosUpdatedAt: string | null;
    efosSource: string | null;
    efosCount: number;
  };
}

const DEFAULT_COMMERCIAL_CONFIG: CommercialSalesConfig = {
  providerLegalName: 'SANCHEZ CONSULTING AND PROJECTIONS S.A.S. DE C.V.',
  providerRfc: 'SCP250915SA9',
  bankName: 'BBVA México',
  accountHolder: 'SANCHEZ CONSULTING AND PROJECTIONS S.A.S. DE C.V.',
  accountNumber: '0123456789',
  clabe: '012180001234567890',
  priceBasicoAnual: 3500,
  priceProfesionalAnual: 6500,
  priceDespachoFullAnual: 11500,
  priceEnterpriseAnual: 24900,
  salesEmail: 'ventas@sanchezconsulting.mx',
  poSubmissionEmail: 'ordenes@sanchezconsulting.mx',
  paymentReceiptEmail: 'pagos@sanchezconsulting.mx',
  salesWhatsapp: '+52 55 0000 0000',
  smtpHost: '',
  smtpPort: 587,
  smtpUser: '',
  smtpWebhookUrl: '',
};

export const DEFAULT_VISUAL_CONFIG: VisualShowcaseConfig = {
  systemName: 'FISCACONTA•v3.0.0',
  tagline: 'Suite Fiscal, Contable NIF, CFDI 4.0, Pagos 2.0 y e.Firma SAT para Despachos y Empresas',
  logoDataUrl: '',
  primaryColor: '#0A192F',
  accentColor: '#D4AF37',
  surfaceColor: '#112240',
  companyName: 'SANCHEZ CONSULTING AND PROJECTIONS S.A.S. DE C.V.',
  companyRfc: 'SCP250915SA9',
  supportPhone: '+52 55 0000 0000',
  supportEmail: 'soporte@sanchezconsulting.mx',
  companyAddress: 'Ciudad de México, México · Operación Nacional SAT / RMF',
  heroDescription:
    'Plataforma integral web y de escritorio Windows (32 y 64 bits) diseñada para automatizar la descarga masiva SAT, conciliación de Complementos de Pago 2.0, determinación de impuestos (ISR, IVA 16%/8%/7%/0%/Exento, RET), contabilidad electrónica NIF y dictámenes firmados con e.Firma.',
  modules: [
    {
      id: 'cfdi',
      title: 'Control Masivo CFDI 4.0 y Pagos 2.0',
      description: 'Importación ZIP/XML, desglose multi-tasa de IVA en Complementos de Pago Emitidos y Recibidos, conciliación PUE/PPD y trazabilidad SAT.',
      badge: 'CFDI + REP 2.0',
    },
    {
      id: 'taxes',
      title: 'Cálculo Fiscal RMF & Declaración SAT',
      description: 'Papeles de trabajo mensuales y anuales para ISR, IVA (16%, 8%, 7% frontera, 0% y Exento), retenciones, DIOT y ajustes manuales auditables.',
      badge: 'ISR / IVA / DIOT',
    },
    {
      id: 'nif',
      title: 'Contabilidad NIF & Pólizas Automáticas',
      description: 'Catálogo Anexo 24, mapeo automático NIF C-1 Efectivo/Bancos por FormaPago, Libro Diario, Mayor, Balanza y Estados Financieros NIF B-3 / B-6.',
      badge: 'NIF C-1 / B-6',
    },
    {
      id: 'sat_ws',
      title: 'Centro Fiscal SAT, LCO y EFOS 69-B',
      description: 'Descarga masiva vía Web Service SAT con e.Firma, validación de vigencia de sellos CSD, lista LCO y detección de riesgo Art. 69-B.',
      badge: 'SAT WS + 69-B',
    },
    {
      id: 'efirma',
      title: 'Firma Digital e.Firma & Entregables PDF',
      description: 'Sellado criptográfico SHA-256 para dictámenes, estados financieros y constancias con personalización del despacho y contador responsable.',
      badge: 'FIEL / PDF',
    },
    {
      id: 'desktop',
      title: 'Portal Web + Instaladores Windows 32/64',
      description: 'Sincronización en tiempo real entre portal SaaS y clientes instalables Windows 32 y 64 bits con gestor Java integrado.',
      badge: 'WEB + WIN32/64',
    },
  ],
  previewHighlights: [
    {
      id: 'prev-cfdi',
      title: 'Concentrado CFDI & Póliza NIF C-1',
      caption: 'Visualiza el estatus de contabilización, forma de pago y envío directo a 101.01 Efectivo o 102.01 Bancos.',
      accentTag: 'Módulo Operativo',
    },
    {
      id: 'prev-rep',
      title: 'Matriz Pagos 2.0 & Desglose IVA',
      caption: 'Conteo separado de Complementos Emitidos/Recibidos con desglose exacto al 16%, 8%, 7%, 0% y Exento.',
      accentTag: 'Efectivo Cobrado / Pagado',
    },
    {
      id: 'prev-pdf',
      title: 'Entregables Editables Pre-Impresión',
      caption: 'Revisa y aplica ajustes manuales trazables en impuestos, libros y estados financieros antes de generar PDF.',
      accentTag: 'Control Final',
    },
  ],
  quickGuideSteps: [
    {
      step: '01',
      title: 'Elige tu Plan y Genera Orden de Compra',
      detail: 'Selecciona el plan acorde a tu despacho o empresa para obtener un folio formal SCP-OC con los datos bancarios autorizados.',
    },
    {
      step: '02',
      title: 'Realiza Pago y Envía Comprobante',
      detail: 'Efectúa tu transferencia SPEI con la referencia indicada y envía la Orden de Compra junto con tu comprobante a los correos oficiales.',
    },
    {
      step: '03',
      title: 'Recibe Licencia SCP-LIC y Acceso',
      detail: 'Tu ID Cliente (SCP-AAAA-CLXXXXXX) funge como usuario y tu RFC como contraseña inicial (con cambio obligatorio en el primer ingreso).',
    },
    {
      step: '04',
      title: 'Opera en Web o Instala en Windows',
      detail: 'Ingresa directamente al portal web o descarga desde tu cuenta el instalador Cliente Windows de 64 o 32 bits.',
    },
  ],
  configRevision: 'rev-3.0.0-1',
  updatedAt: new Date().toISOString(),
};

let dbCache: EnterpriseDb | null = null;
let lcoMapCache: Map<string, LcoEntry> | null = null;
let efosMapCache: Map<string, EfosRecord> | null = null;

function ensureStorageDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

function atomicWriteJson(targetPath: string, data: unknown): void {
  ensureStorageDir();
  const resolved = path.resolve(targetPath);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Ruta de almacenamiento inválida.');
  }
  const tmpPath = `${resolved}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmpPath, resolved);
}

export function loadEnterpriseDb(): EnterpriseDb {
  if (dbCache) return dbCache;
  ensureStorageDir();
  if (fs.existsSync(DB_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(DB_PATH, 'utf8')) as Partial<EnterpriseDb>;
      const mergedVisual: VisualShowcaseConfig = {
        ...DEFAULT_VISUAL_CONFIG,
        ...(parsed.visualConfig || {}),
        modules:
          Array.isArray(parsed.visualConfig?.modules) && parsed.visualConfig!.modules.length
            ? parsed.visualConfig!.modules
            : DEFAULT_VISUAL_CONFIG.modules,
        previewHighlights:
          Array.isArray(parsed.visualConfig?.previewHighlights) && parsed.visualConfig!.previewHighlights.length
            ? parsed.visualConfig!.previewHighlights
            : DEFAULT_VISUAL_CONFIG.previewHighlights,
        quickGuideSteps:
          Array.isArray(parsed.visualConfig?.quickGuideSteps) && parsed.visualConfig!.quickGuideSteps.length
            ? parsed.visualConfig!.quickGuideSteps
            : DEFAULT_VISUAL_CONFIG.quickGuideSteps,
      };
      dbCache = {
        schemaVersion: 4,
        counters: parsed.counters || { clientSeq: 0, poSeq: 0, licenseSeq: 0, ticketSeq: 0 },
        commercialConfig: { ...DEFAULT_COMMERCIAL_CONFIG, ...(parsed.commercialConfig || {}) },
        visualConfig: mergedVisual,
        companies: Array.isArray(parsed.companies) ? parsed.companies : [],
        branches: Array.isArray(parsed.branches) ? parsed.branches : [],
        users: Array.isArray(parsed.users) ? parsed.users : [],
        purchaseOrders: Array.isArray(parsed.purchaseOrders) ? parsed.purchaseOrders : [],
        licenses: Array.isArray(parsed.licenses) ? parsed.licenses : [],
        certificates: Array.isArray(parsed.certificates) ? parsed.certificates : [],
        digitalSignatures: Array.isArray(parsed.digitalSignatures) ? parsed.digitalSignatures : [],
        apiKeys: Array.isArray(parsed.apiKeys) ? parsed.apiKeys : [],
        supportTickets: Array.isArray(parsed.supportTickets) ? parsed.supportTickets : [],
        auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        otpTokens: Array.isArray(parsed.otpTokens) ? parsed.otpTokens : [],
        satCatalogMeta: {
          lcoUpdatedAt: parsed.satCatalogMeta?.lcoUpdatedAt || null,
          lcoSource: parsed.satCatalogMeta?.lcoSource || null,
          lcoCount: parsed.satCatalogMeta?.lcoCount || 0,
          efosUpdatedAt: parsed.satCatalogMeta?.efosUpdatedAt || null,
          efosSource: parsed.satCatalogMeta?.efosSource || null,
          efosCount: parsed.satCatalogMeta?.efosCount || 0,
        },
      };
      return dbCache;
    } catch {
      // Fall through to clean DB initialization
    }
  }

  dbCache = {
    schemaVersion: 4,
    counters: { clientSeq: 0, poSeq: 0, licenseSeq: 0, ticketSeq: 0 },
    commercialConfig: { ...DEFAULT_COMMERCIAL_CONFIG },
    visualConfig: { ...DEFAULT_VISUAL_CONFIG },
    companies: [],
    branches: [],
    users: [],
    purchaseOrders: [],
    licenses: [],
    certificates: [],
    digitalSignatures: [],
    apiKeys: [],
    supportTickets: [],
    auditLogs: [],
    sessions: [],
    otpTokens: [],
    satCatalogMeta: {
      lcoUpdatedAt: null,
      lcoSource: null,
      lcoCount: 0,
      efosUpdatedAt: null,
      efosSource: null,
      efosCount: 0,
    },
  };
  saveEnterpriseDb(dbCache);
  return dbCache;
}

export function saveEnterpriseDb(db: EnterpriseDb): void {
  dbCache = db;
  atomicWriteJson(DB_PATH, db);
}

export function loadLcoIndexMap(): Map<string, LcoEntry> {
  if (lcoMapCache) return lcoMapCache;
  lcoMapCache = new Map();
  if (fs.existsSync(LCO_PATH)) {
    try {
      const list = JSON.parse(fs.readFileSync(LCO_PATH, 'utf8')) as LcoEntry[];
      if (Array.isArray(list)) {
        for (const item of list) {
          if (item?.rfc && item?.noCertificado) {
            lcoMapCache.set(`${item.rfc.toUpperCase()}::${item.noCertificado}`, item);
          }
        }
      }
    } catch {
      // ignore corrupt cache
    }
  }
  return lcoMapCache;
}

export function saveLcoEntries(entries: LcoEntry[], source: string): { count: number; updatedAt: string } {
  const map = loadLcoIndexMap();
  for (const e of entries) {
    const key = `${e.rfc.toUpperCase()}::${e.noCertificado}`;
    map.set(key, {
      ...e,
      rfc: e.rfc.toUpperCase(),
    });
  }
  const arr = Array.from(map.values());
  atomicWriteJson(LCO_PATH, arr);
  const db = loadEnterpriseDb();
  const updatedAt = new Date().toISOString();
  db.satCatalogMeta.lcoUpdatedAt = updatedAt;
  db.satCatalogMeta.lcoSource = source;
  db.satCatalogMeta.lcoCount = arr.length;
  saveEnterpriseDb(db);
  return { count: arr.length, updatedAt };
}

export function loadEfosIndexMap(): Map<string, EfosRecord> {
  if (efosMapCache) return efosMapCache;
  efosMapCache = new Map();
  if (fs.existsSync(EFOS_PATH)) {
    try {
      const list = JSON.parse(fs.readFileSync(EFOS_PATH, 'utf8')) as EfosRecord[];
      if (Array.isArray(list)) {
        for (const item of list) {
          if (item?.rfc) efosMapCache.set(item.rfc.toUpperCase(), item);
        }
      }
    } catch {
      // ignore
    }
  }
  return efosMapCache;
}

export function saveEfosRecords(records: EfosRecord[], source: string): { count: number; updatedAt: string } {
  const map = new Map<string, EfosRecord>();
  for (const r of records) {
    if (r?.rfc) {
      map.set(r.rfc.toUpperCase(), { ...r, rfc: r.rfc.toUpperCase() });
    }
  }
  efosMapCache = map;
  const arr = Array.from(map.values());
  atomicWriteJson(EFOS_PATH, arr);
  const db = loadEnterpriseDb();
  const updatedAt = new Date().toISOString();
  db.satCatalogMeta.efosUpdatedAt = updatedAt;
  db.satCatalogMeta.efosSource = source;
  db.satCatalogMeta.efosCount = arr.length;
  saveEnterpriseDb(db);
  return { count: arr.length, updatedAt };
}

export function appendAuditLog(params: {
  actor: string;
  role: string;
  companyId: string | null;
  module: string;
  action: string;
  targetId: string;
  detail: string;
  ip?: string;
}): AuditLogEntry {
  const db = loadEnterpriseDb();
  const entry: AuditLogEntry = {
    id: `AUD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    timestamp: new Date().toISOString(),
    actor: params.actor,
    role: params.role,
    companyId: params.companyId,
    module: params.module,
    action: params.action,
    targetId: params.targetId,
    detail: params.detail,
    ip: params.ip || '127.0.0.1',
  };
  db.auditLogs.unshift(entry);
  if (db.auditLogs.length > 2000) db.auditLogs.length = 2000;
  saveEnterpriseDb(db);
  return entry;
}

export function sanitizeUser(u: EnterpriseUser) {
  return {
    id: u.id,
    username: u.username,
    fullName: u.fullName,
    email: u.email,
    companyId: u.companyId,
    branchIds: u.branchIds,
    role: u.role,
    permissions: u.permissions,
    mustChangePassword: u.mustChangePassword,
    status: u.status,
    lastLoginAt: u.lastLoginAt,
    passwordUpdatedAt: u.passwordUpdatedAt,
    createdAt: u.createdAt,
  };
}

export function hasSuperAdmin(): boolean {
  const db = loadEnterpriseDb();
  return db.users.some(
    (u) => u.role === 'SUPER_ADMIN' && u.username.toLowerCase() === MASTER_PANEL_USERNAME
  );
}

export async function ensureEnvAdminSanchezBootstrap(): Promise<void> {
  const envPass = process.env.SCP_ADMIN_SANCHEZ_PASSCODE?.trim();
  if (!envPass || envPass.length < 10) return;
  if (hasSuperAdmin()) return;
  try {
    await bootstrapSuperAdmin({
      fullName: 'SANCHEZ CONSULTING — Panel Maestro',
      email: process.env.SMTP_USER?.trim() || 'ventas@sanchezconsulting.mx',
      password: envPass,
      username: MASTER_PANEL_USERNAME,
      ip: '127.0.0.1',
    });
  } catch (err) {
    console.warn('No se pudo inicializar admin_sanchez desde variable de entorno:', err);
  }
}

export async function bootstrapSuperAdmin(input: {
  fullName: string;
  email: string;
  password: string;
  username?: string;
  ip?: string;
}) {
  const db = loadEnterpriseDb();
  if (db.users.some((u) => u.role === 'SUPER_ADMIN' && u.username.toLowerCase() === MASTER_PANEL_USERNAME)) {
    throw new Error('El Panel Maestro (admin_sanchez) ya fue inicializado. Inicie sesión con sus credenciales.');
  }
  const cleanPass = String(input.password || '');
  if (cleanPass.length < 10) {
    throw new Error('La contraseña de admin_sanchez debe tener al menos 10 caracteres.');
  }
  const cleanEmail = String(input.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Ingrese un correo electrónico válido para el titular de Panel Maestro.');
  }
  const requestedUser = String(input.username || MASTER_PANEL_USERNAME).trim().toLowerCase();
  if (requestedUser !== MASTER_PANEL_USERNAME) {
    throw new Error(`El usuario exclusivo del Panel Maestro debe ser "${MASTER_PANEL_USERNAME}".`);
  }
  const adminUsername = MASTER_PANEL_USERNAME;

  const hash = await hashPasswordArgon2id(cleanPass);
  const now = new Date().toISOString();
  const adminUser: EnterpriseUser = {
    id: `USR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    username: adminUsername,
    fullName: String(input.fullName || 'SANCHEZ CONSULTING — Panel Maestro').trim(),
    email: cleanEmail,
    companyId: null,
    branchIds: [],
    role: 'SUPER_ADMIN',
    permissions: ENTERPRISE_ROLES.SUPER_ADMIN.permissions,
    passwordHash: hash,
    mustChangePassword: false,
    status: 'ACTIVO',
    lastLoginAt: now,
    passwordUpdatedAt: now,
    createdAt: now,
  };
  db.users.push(adminUser);
  const jwt = signJwt({
    sub: adminUser.id,
    username: adminUser.username,
    role: adminUser.role,
    companyId: null,
    branchIds: [],
    permissions: adminUser.permissions,
    scope: 'FULL',
  });
  db.sessions.unshift({
    jti: jwt.jti,
    userId: adminUser.id,
    username: adminUser.username,
    role: adminUser.role,
    companyId: null,
    issuedAt: now,
    expiresAt: jwt.expiresAt,
    ip: input.ip || '127.0.0.1',
    revoked: false,
  });
  if (db.sessions.length > 500) db.sessions.length = 500;
  saveEnterpriseDb(db);
  appendAuditLog({
    actor: adminUser.username,
    role: adminUser.role,
    companyId: null,
    module: 'Panel Maestro',
    action: 'BOOTSTRAP_MASTER_ADMIN',
    targetId: adminUser.username,
    detail: 'Inicialización exclusiva de admin_sanchez para Panel Maestro SaaS (Argon2id + JWT HS256).',
    ip: input.ip,
  });
  return {
    token: jwt.token,
    expiresAt: jwt.expiresAt,
    mustChangePassword: false,
    user: sanitizeUser(adminUser),
  };
}

export async function authenticateEnterpriseUser(input: {
  username: string;
  password: string;
  ip?: string;
}) {
  const db = loadEnterpriseDb();
  const cleanUser = String(input.username || '').trim().toUpperCase();
  const cleanPass = String(input.password || '');
  if (!cleanUser || !cleanPass) {
    throw new Error('Ingrese su Usuario / ID Cliente (SCP-AAAA-CLXXXXXX) y contraseña.');
  }

  const user = db.users.find(
    (u) => u.username.toUpperCase() === cleanUser || u.email.toUpperCase() === cleanUser
  );
  if (!user) {
    throw new Error('Credenciales inválidas.');
  }
  if (user.status !== 'ACTIVO') {
    throw new Error('La cuenta de usuario se encuentra bloqueada o suspendida.');
  }

  // Verificar contraseña (en primer acceso puede ser el RFC en mayúsculas)
  let valid = await verifyPasswordArgon2id(cleanPass, user.passwordHash);
  if (!valid && user.mustChangePassword) {
    valid = await verifyPasswordArgon2id(cleanPass.toUpperCase(), user.passwordHash);
  }
  if (!valid) {
    appendAuditLog({
      actor: cleanUser,
      role: user.role,
      companyId: user.companyId,
      module: 'Acceso',
      action: 'LOGIN_FAILED',
      targetId: user.username,
      detail: 'Intento fallido de autenticación.',
      ip: input.ip,
    });
    throw new Error('Usuario o contraseña incorrectos.');
  }

  // Si es cuenta ligada a empresa, validar que exista licencia activa vinculada (Cliente + RFC + Licencia + Usuario)
  let activeLicense: EnterpriseLicense | null = null;
  if (user.companyId) {
    const company = db.companies.find((c) => c.id === user.companyId);
    if (!company || company.status !== 'ACTIVO') {
      throw new Error('La empresa cliente está suspendida o no existe.');
    }
    const nowMs = Date.now();
    activeLicense =
      db.licenses.find(
        (l) =>
          l.clientId === company.clientId &&
          l.rfc.toUpperCase() === company.rfc.toUpperCase() &&
          l.status === 'ACTIVA' &&
          new Date(l.expiresAt).getTime() > nowMs &&
          verifyLicenseHmac(
            {
              licenseId: l.licenseId,
              clientId: l.clientId,
              rfc: l.rfc,
              userId: l.userId,
              planCode: l.planCode,
              expiresAt: l.expiresAt,
            },
            l.signatureHmac
          )
      ) || null;
    if (!activeLicense) {
      throw new Error(
        `El cliente ${company.clientId} (RFC ${company.rfc}) no cuenta con una licencia vigente (SCP-LIC-AAAA-XXXXXX) vinculada.`
      );
    }
    activeLicense.lastValidatedAt = new Date().toISOString();
  }

  const now = new Date().toISOString();
  user.lastLoginAt = now;

  const scope = user.mustChangePassword ? 'PASSWORD_CHANGE_REQUIRED' : 'FULL';
  const jwt = signJwt(
    {
      sub: user.id,
      username: user.username,
      role: user.role,
      companyId: user.companyId,
      branchIds: user.branchIds,
      permissions: user.permissions,
      scope,
    },
    user.mustChangePassword ? 1800 : 12 * 3600
  );

  db.sessions.unshift({
    jti: jwt.jti,
    userId: user.id,
    username: user.username,
    role: user.role,
    companyId: user.companyId,
    issuedAt: now,
    expiresAt: jwt.expiresAt,
    ip: input.ip || '127.0.0.1',
    revoked: false,
  });
  if (db.sessions.length > 500) db.sessions.length = 500;
  saveEnterpriseDb(db);

  appendAuditLog({
    actor: user.username,
    role: user.role,
    companyId: user.companyId,
    module: 'Acceso',
    action: user.mustChangePassword ? 'FIRST_LOGIN_RFC_PENDING_CHANGE' : 'LOGIN_SUCCESS',
    targetId: user.username,
    detail: user.mustChangePassword
      ? 'Primer acceso autenticado con RFC inicial; cambio de contraseña obligatorio pendiente.'
      : 'Inicio de sesión JWT HS256 verificado.',
    ip: input.ip,
  });

  return {
    token: jwt.token,
    expiresAt: jwt.expiresAt,
    mustChangePassword: user.mustChangePassword,
    user: sanitizeUser(user),
    license: activeLicense,
  };
}

export async function changeUserPassword(input: {
  claims: JwtClaims;
  currentPassword: string;
  newPassword: string;
  ip?: string;
}) {
  const db = loadEnterpriseDb();
  const user = db.users.find((u) => u.id === input.claims.sub);
  if (!user) throw new Error('Usuario no encontrado.');

  const cur = String(input.currentPassword || '');
  const next = String(input.newPassword || '');
  if (next.length < 10) {
    throw new Error('La nueva contraseña debe tener al menos 10 caracteres.');
  }

  let validCur = await verifyPasswordArgon2id(cur, user.passwordHash);
  if (!validCur && user.mustChangePassword) {
    validCur = await verifyPasswordArgon2id(cur.toUpperCase(), user.passwordHash);
  }
  if (!validCur) {
    throw new Error('La contraseña actual (o RFC inicial) no coincide.');
  }

  const company = user.companyId ? db.companies.find((c) => c.id === user.companyId) : null;
  if (company && next.trim().toUpperCase() === company.rfc.toUpperCase()) {
    throw new Error('La nueva contraseña no puede ser igual al RFC inicial.');
  }
  if (next === cur) {
    throw new Error('La nueva contraseña debe ser diferente a la actual.');
  }

  user.passwordHash = await hashPasswordArgon2id(next);
  user.mustChangePassword = false;
  const now = new Date().toISOString();
  user.passwordUpdatedAt = now;

  // Revocar el token temporal anterior y emitir token completo
  for (const s of db.sessions) {
    if (s.jti === input.claims.jti) s.revoked = true;
  }

  const jwt = signJwt({
    sub: user.id,
    username: user.username,
    role: user.role,
    companyId: user.companyId,
    branchIds: user.branchIds,
    permissions: user.permissions,
    scope: 'FULL',
  });
  db.sessions.unshift({
    jti: jwt.jti,
    userId: user.id,
    username: user.username,
    role: user.role,
    companyId: user.companyId,
    issuedAt: now,
    expiresAt: jwt.expiresAt,
    ip: input.ip || '127.0.0.1',
    revoked: false,
  });
  saveEnterpriseDb(db);

  appendAuditLog({
    actor: user.username,
    role: user.role,
    companyId: user.companyId,
    module: 'Seguridad',
    action: 'PASSWORD_CHANGED',
    targetId: user.username,
    detail: 'Contraseña actualizada con hash Argon2id y sesión JWT renovada.',
    ip: input.ip,
  });

  return {
    token: jwt.token,
    expiresAt: jwt.expiresAt,
    mustChangePassword: false,
    user: sanitizeUser(user),
  };
}

export async function provisionClientAndPurchaseOrder(input: {
  razonSocial: string;
  rfc: string;
  regimenFiscal?: string;
  email: string;
  telefono?: string;
  planCode: CommercialPlanCode;
  durationMonths?: number;
  paymentMethod?: 'SPEI' | 'TRANSFERENCIA' | 'TARJETA';
  autoApprovePayment?: boolean;
  actor: string;
  actorRole: string;
  ip?: string;
}) {
  const db = loadEnterpriseDb();
  const rfc = String(input.rfc || '').trim().toUpperCase();
  if (!RFC_RX.test(rfc)) {
    throw new Error('RFC inválido. Debe tener 12 caracteres (Persona Moral) o 13 caracteres (Persona Física).');
  }
  const email = String(input.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Correo electrónico inválido.');
  }
  const razonSocial = String(input.razonSocial || '').trim();
  if (razonSocial.length < 3) {
    throw new Error('Ingrese la Razón Social o Nombre del Cliente.');
  }

  const plan = COMMERCIAL_PLANS[input.planCode] || COMMERCIAL_PLANS.PROFESIONAL;
  const durationMonths = Math.max(1, Math.min(60, Number(input.durationMonths || 12)));
  const year = new Date().getFullYear();

  let company = db.companies.find((c) => c.rfc.toUpperCase() === rfc);
  let branch: EnterpriseBranch | undefined;
  let provisionedUser: EnterpriseUser | undefined;

  if (!company) {
    db.counters.clientSeq += 1;
    const clientId = formatClientId(year, db.counters.clientSeq);
    const now = new Date().toISOString();
    company = {
      id: `EMP-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      clientId,
      razonSocial,
      rfc,
      regimenFiscal: String(input.regimenFiscal || '601 - General de Ley Personas Morales'),
      email,
      telefono: String(input.telefono || ''),
      planCode: plan.code,
      status: 'ACTIVO',
      createdAt: now,
    };
    db.companies.push(company);

    branch = {
      id: `SUC-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      companyId: company.id,
      code: 'MATRIZ-01',
      name: `${razonSocial} — Matriz`,
      rfc,
      zipCode: '00000',
      address: 'Domicilio Fiscal Principal',
      phone: String(input.telefono || ''),
      isHeadquarters: true,
      active: true,
      createdAt: now,
    };
    db.branches.push(branch);

    // El ID Cliente es también el Usuario y la contraseña inicial es el RFC con cambio obligatorio
    const initialHash = await hashPasswordArgon2id(rfc);
    provisionedUser = {
      id: `USR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      username: clientId,
      fullName: razonSocial,
      email,
      companyId: company.id,
      branchIds: [branch.id],
      role: 'CLIENTE_TITULAR',
      permissions: ENTERPRISE_ROLES.CLIENTE_TITULAR.permissions,
      passwordHash: initialHash,
      mustChangePassword: true,
      status: 'ACTIVO',
      lastLoginAt: null,
      passwordUpdatedAt: null,
      createdAt: now,
    };
    db.users.push(provisionedUser);
  } else {
    branch = db.branches.find((b) => b.companyId === company!.id);
    provisionedUser = db.users.find((u) => u.username === company!.clientId);
  }

  db.counters.poSeq += 1;
  const poFolio = formatPurchaseOrderFolio(year, db.counters.poSeq);
  const cfg = db.commercialConfig;
  const annualPrice =
    plan.code === 'BASICO'
      ? cfg.priceBasicoAnual
      : plan.code === 'DESPACHO_FULL'
      ? cfg.priceDespachoFullAnual
      : plan.code === 'ENTERPRISE'
      ? cfg.priceEnterpriseAnual
      : cfg.priceProfesionalAnual;
  const amountMxn = Math.round(((annualPrice * durationMonths) / 12) * 100) / 100;

  const po: EnterprisePurchaseOrder = {
    folio: poFolio,
    companyId: company.id,
    clientId: company.clientId,
    clientName: company.razonSocial,
    rfc: company.rfc,
    email: company.email,
    planCode: plan.code,
    durationMonths,
    amountMxn,
    currency: 'MXN',
    paymentMethod: input.paymentMethod || 'SPEI',
    speiReference: poFolio.replace(/[^A-Z0-9]/g, '').slice(-10),
    status: 'PENDIENTE_PAGO',
    licenseId: null,
    notes: `Orden generada para ${company.clientId} (${company.rfc})`,
    createdAt: new Date().toISOString(),
    paidAt: null,
  };
  db.purchaseOrders.unshift(po);

  let issuedLicense: EnterpriseLicense | null = null;
  if (input.autoApprovePayment) {
    issuedLicense = issueLicenseForPurchaseOrderInternal(db, po, input.actor);
  }

  saveEnterpriseDb(db);
  appendAuditLog({
    actor: input.actor,
    role: input.actorRole,
    companyId: company.id,
    module: 'Órdenes de Compra',
    action: issuedLicense ? 'PO_AND_LICENSE_PROVISIONED' : 'PO_CREATED',
    targetId: po.folio,
    detail: `Cliente ${company.clientId} (${company.rfc}) · Orden ${po.folio}${issuedLicense ? ` · Licencia ${issuedLicense.licenseId}` : ''}`,
    ip: input.ip,
  });

  return {
    company,
    branch,
    user: provisionedUser ? sanitizeUser(provisionedUser) : null,
    initialPasswordInfo: provisionedUser?.mustChangePassword ? `RFC (${company.rfc}) — Cambio obligatorio en primer acceso` : null,
    purchaseOrder: po,
    license: issuedLicense,
  };
}

function issueLicenseForPurchaseOrderInternal(
  db: EnterpriseDb,
  po: EnterprisePurchaseOrder,
  actor: string
): EnterpriseLicense {
  const year = new Date().getFullYear();
  db.counters.licenseSeq += 1;
  const licenseId = formatLicenseId(year, db.counters.licenseSeq);
  const plan = COMMERCIAL_PLANS[po.planCode] || COMMERCIAL_PLANS.PROFESIONAL;
  const now = new Date();
  const exp = new Date(now);
  exp.setMonth(exp.getMonth() + po.durationMonths);
  const expiresAt = exp.toISOString();

  // Vinculación estricta únicamente a: Cliente, RFC, Licencia, Usuario (sin Hardware ID / Device ID)
  const signatureHmac = signLicenseHmac({
    licenseId,
    clientId: po.clientId,
    rfc: po.rfc,
    userId: po.clientId,
    planCode: plan.code,
    expiresAt,
  });

  const license: EnterpriseLicense = {
    licenseId,
    purchaseOrderFolio: po.folio,
    clientId: po.clientId,
    clientName: po.clientName,
    rfc: po.rfc,
    userId: po.clientId,
    planCode: plan.code,
    planLabel: plan.label,
    maxCompanies: plan.maxCompanies,
    maxBranches: plan.maxBranches,
    maxUsers: plan.maxUsers,
    maxCfdisMonth: plan.maxCfdisMonth,
    issuedAt: now.toISOString(),
    expiresAt,
    status: 'ACTIVA',
    signatureHmac,
    lastValidatedAt: null,
  };

  po.status = 'PAGADA';
  po.paidAt = now.toISOString();
  po.licenseId = licenseId;
  db.licenses.unshift(license);

  const comp = db.companies.find((c) => c.id === po.companyId);
  if (comp) {
    comp.planCode = plan.code;
    comp.status = 'ACTIVO';
  }
  appendAuditLog({
    actor,
    role: 'SUPER_ADMIN',
    companyId: po.companyId,
    module: 'Licencias',
    action: 'LICENSE_ISSUED',
    targetId: licenseId,
    detail: `Licencia ${licenseId} vinculada a Cliente=${po.clientId}, RFC=${po.rfc}, Usuario=${po.clientId}.`,
  });
  return license;
}

export function confirmPurchaseOrderAndIssueLicense(folio: string, actor: string, ip?: string) {
  const db = loadEnterpriseDb();
  const po = db.purchaseOrders.find((p) => p.folio === folio.trim().toUpperCase());
  if (!po) throw new Error(`Orden de Compra "${folio}" no encontrada.`);
  if (po.status === 'CANCELADA') throw new Error('La Orden de Compra está cancelada.');
  if (po.licenseId) {
    const existing = db.licenses.find((l) => l.licenseId === po.licenseId);
    if (existing) return { purchaseOrder: po, license: existing };
  }
  const license = issueLicenseForPurchaseOrderInternal(db, po, actor);
  saveEnterpriseDb(db);
  appendAuditLog({
    actor,
    role: 'SUPER_ADMIN',
    companyId: po.companyId,
    module: 'Órdenes de Compra',
    action: 'PO_PAID_AND_ISSUED',
    targetId: po.folio,
    detail: `Pago confirmado; licencia emitida ${license.licenseId}.`,
    ip,
  });
  return { purchaseOrder: po, license };
}

export function validateLicenseBinding(input: {
  licenseId: string;
  clientId: string;
  rfc: string;
  userId: string;
}) {
  const db = loadEnterpriseDb();
  const licId = String(input.licenseId || '').trim().toUpperCase();
  const clientId = String(input.clientId || '').trim().toUpperCase();
  const rfc = String(input.rfc || '').trim().toUpperCase();
  const userId = String(input.userId || '').trim().toUpperCase();

  if (!LICENSE_ID_RX.test(licId)) throw new Error('Formato de licencia inválido (esperado SCP-LIC-AAAA-XXXXXX).');
  if (!CLIENT_ID_RX.test(clientId)) throw new Error('Formato de ID Cliente inválido (esperado SCP-AAAA-CLXXXXXX).');
  if (!RFC_RX.test(rfc)) throw new Error('Formato de RFC inválido.');
  if (!CLIENT_ID_RX.test(userId) || userId !== clientId) {
    throw new Error('El Usuario debe coincidir con el ID Cliente (SCP-AAAA-CLXXXXXX).');
  }

  const lic = db.licenses.find((l) => l.licenseId === licId);
  if (!lic) throw new Error(`Licencia ${licId} no registrada en SCP ENTERPRISE.`);
  if (lic.clientId !== clientId || lic.rfc.toUpperCase() !== rfc || lic.userId !== userId) {
    throw new Error('La licencia no corresponde a la combinación Cliente + RFC + Usuario.');
  }
  if (lic.status !== 'ACTIVA') {
    throw new Error(`La licencia ${licId} se encuentra en estatus ${lic.status}.`);
  }
  if (new Date(lic.expiresAt).getTime() <= Date.now()) {
    throw new Error(`La licencia ${licId} venció el ${lic.expiresAt.slice(0, 10)}.`);
  }
  const sigOk = verifyLicenseHmac(
    {
      licenseId: lic.licenseId,
      clientId: lic.clientId,
      rfc: lic.rfc,
      userId: lic.userId,
      planCode: lic.planCode,
      expiresAt: lic.expiresAt,
    },
    lic.signatureHmac
  );
  if (!sigOk) throw new Error('Firma HMAC-SHA256 de licencia inválida.');

  lic.lastValidatedAt = new Date().toISOString();
  saveEnterpriseDb(db);
  return { valid: true, license: lic };
}

export function buildPortableLicensePayload(license: EnterpriseLicense) {
  return {
    format: 'SCP_ENTERPRISE_LICENSE_V4',
    boundFields: ['clientId', 'rfc', 'licenseId', 'userId'],
    licenseId: license.licenseId,
    purchaseOrderFolio: license.purchaseOrderFolio,
    clientId: license.clientId,
    clientName: license.clientName,
    rfc: license.rfc,
    userId: license.userId,
    planCode: license.planCode,
    planLabel: license.planLabel,
    maxCompanies: license.maxCompanies,
    maxBranches: license.maxBranches,
    maxUsers: license.maxUsers,
    issuedAt: license.issuedAt,
    expiresAt: license.expiresAt,
    signatureHmac: license.signatureHmac,
  };
}

export function registerSatCertificateRecord(params: {
  companyId: string;
  branchId: string | null;
  cerBase64: string;
  inspected: InspectedSatCertificate;
  uploadedBy: string;
  ip?: string;
}): StoredSatCertificate {
  const db = loadEnterpriseDb();
  const idx = db.certificates.findIndex(
    (c) => c.companyId === params.companyId && c.serialNumberSat === params.inspected.serialNumberSat
  );
  const record: StoredSatCertificate = {
    id: idx >= 0 ? db.certificates[idx].id : `CERT-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    companyId: params.companyId,
    branchId: params.branchId,
    kind: params.inspected.kind,
    rfc: params.inspected.rfc,
    curp: params.inspected.curp,
    commonName: params.inspected.commonName,
    organizationalUnit: params.inspected.organizationalUnit,
    serialNumberSat: params.inspected.serialNumberSat,
    serialDecimal: params.inspected.serialDecimal,
    issuerName: params.inspected.issuerName,
    validFrom: params.inspected.validFrom,
    validTo: params.inspected.validTo,
    keyMatched: params.inspected.keyMatched,
    fingerprintSha256: params.inspected.fingerprintSha256,
    cerEncrypted: encryptAes256Gcm(params.cerBase64),
    uploadedBy: params.uploadedBy,
    uploadedAt: new Date().toISOString(),
  };
  if (idx >= 0) db.certificates[idx] = record;
  else db.certificates.unshift(record);
  saveEnterpriseDb(db);
  appendAuditLog({
    actor: params.uploadedBy,
    role: 'CONTADOR',
    companyId: params.companyId,
    module: record.kind === 'CSD' ? 'CSD' : 'e.Firma',
    action: 'CERTIFICATE_MONITORED',
    targetId: record.serialNumberSat,
    detail: `Certificado ${record.kind} RFC=${record.rfc}, Serie=${record.serialNumberSat}, Vigencia=${record.validTo.slice(0, 10)}.`,
    ip: params.ip,
  });
  return record;
}

export function createEnterpriseApiKey(params: {
  name: string;
  kind: 'PUBLIC' | 'PRIVATE';
  companyId: string | null;
  scopes: string[];
  createdBy: string;
  ip?: string;
}) {
  const db = loadEnterpriseDb();
  const { rawKey, prefix, sha256 } = generateApiKeyPair(params.kind);
  const record: StoredApiKey = {
    id: `KEY-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    name: String(params.name || 'API Key').trim(),
    kind: params.kind,
    prefix,
    keySha256: sha256,
    companyId: params.companyId,
    scopes: params.scopes.length ? params.scopes : ['cfdi:read', 'reports:read'],
    active: true,
    createdBy: params.createdBy,
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
  };
  db.apiKeys.unshift(record);
  saveEnterpriseDb(db);
  appendAuditLog({
    actor: params.createdBy,
    role: 'SUPER_ADMIN',
    companyId: params.companyId,
    module: 'Seguridad',
    action: 'API_KEY_CREATED',
    targetId: record.id,
    detail: `API Key ${record.kind} (${record.prefix}...) creada.`,
    ip: params.ip,
  });
  return { rawKey, record };
}

export function authenticateApiKeyHeader(rawKey: string): StoredApiKey | null {
  const db = loadEnterpriseDb();
  const sha = hashApiKey(rawKey);
  const match = db.apiKeys.find((k) => k.active && k.keySha256 === sha);
  if (!match) return null;
  match.lastUsedAt = new Date().toISOString();
  saveEnterpriseDb(db);
  return match;
}

export function exportEncryptedEnterpriseBackup(passphrase?: string): {
  fileName: string;
  payload: string;
  sha256: string;
  exportedAt: string;
} {
  const db = loadEnterpriseDb();
  const exportedAt = new Date().toISOString();
  const cleanSnapshot = {
    format: 'SCP_ENTERPRISE_BACKUP_AES256',
    exportedAt,
    companies: db.companies,
    branches: db.branches,
    users: db.users.map(sanitizeUser),
    purchaseOrders: db.purchaseOrders,
    licenses: db.licenses,
    certificates: db.certificates.map((c) => ({ ...c, cerEncrypted: '[PROTECTED]' })),
    digitalSignatures: db.digitalSignatures,
    supportTickets: db.supportTickets,
    commercialConfig: db.commercialConfig,
    auditLogsCount: db.auditLogs.length,
  };
  const json = JSON.stringify(cleanSnapshot);
  const encrypted = encryptAes256Gcm(json, passphrase);
  const sha256 = crypto.createHash('sha256').update(encrypted, 'utf8').digest('hex');
  return {
    fileName: `SCP_Enterprise_Backup_${exportedAt.slice(0, 10)}.scpbak`,
    payload: JSON.stringify(
      {
        product: 'SCP ENTERPRISE',
        cipher: 'AES-256-GCM',
        exportedAt,
        sha256,
        envelope: encrypted,
      },
      null,
      2
    ),
    sha256,
    exportedAt,
  };
}

export function verifyEncryptedEnterpriseBackup(rawBackupJson: string, passphrase?: string) {
  const outer = JSON.parse(rawBackupJson) as { envelope?: string; sha256?: string };
  if (!outer?.envelope) throw new Error('Archivo de respaldo empresarial inválido.');
  if (outer.sha256) {
    const actual = crypto.createHash('sha256').update(outer.envelope, 'utf8').digest('hex');
    if (actual !== outer.sha256) {
      throw new Error('Integridad SHA-256 del respaldo comprometida.');
    }
  }
  const plain = decryptAes256Gcm(outer.envelope, passphrase);
  return JSON.parse(plain) as Record<string, unknown>;
}

export function getPublicShowcasePayload() {
  const db = loadEnterpriseDb();
  const cfg = db.commercialConfig;
  const plans = [
    { ...COMMERCIAL_PLANS.BASICO, priceAnnualMxn: cfg.priceBasicoAnual },
    { ...COMMERCIAL_PLANS.PROFESIONAL, priceAnnualMxn: cfg.priceProfesionalAnual },
    { ...COMMERCIAL_PLANS.DESPACHO_FULL, priceAnnualMxn: cfg.priceDespachoFullAnual },
    { ...COMMERCIAL_PLANS.ENTERPRISE, priceAnnualMxn: cfg.priceEnterpriseAnual },
  ];
  return {
    visualConfig: db.visualConfig,
    plans,
    bankDetails: {
      providerLegalName: cfg.providerLegalName,
      providerRfc: cfg.providerRfc,
      bankName: cfg.bankName,
      accountHolder: cfg.accountHolder,
      accountNumber: cfg.accountNumber,
      clabe: cfg.clabe,
      salesEmail: cfg.salesEmail,
      poSubmissionEmail: cfg.poSubmissionEmail || cfg.salesEmail,
      paymentReceiptEmail: cfg.paymentReceiptEmail || cfg.salesEmail,
      salesWhatsapp: cfg.salesWhatsapp,
    },
  };
}

export function updateVisualConfig(
  patch: Partial<VisualShowcaseConfig>,
  actor: string,
  ip?: string
): VisualShowcaseConfig {
  const db = loadEnterpriseDb();
  const hexOk = (v: unknown, fallback: string) =>
    typeof v === 'string' && /^#[0-9A-Fa-f]{6}$/.test(v.trim()) ? v.trim() : fallback;
  const now = new Date().toISOString();
  const nextModules = Array.isArray(patch.modules)
    ? patch.modules
        .slice(0, 8)
        .map((m, idx) => ({
          id: String(m?.id || `mod-${idx + 1}`).slice(0, 32),
          title: String(m?.title || '').trim().slice(0, 90),
          description: String(m?.description || '').trim().slice(0, 320),
          badge: String(m?.badge || 'MÓDULO').trim().slice(0, 32),
        }))
        .filter((m) => m.title)
    : db.visualConfig.modules;
  const nextPreviews = Array.isArray(patch.previewHighlights)
    ? patch.previewHighlights
        .slice(0, 6)
        .map((p, idx) => ({
          id: String(p?.id || `prev-${idx + 1}`).slice(0, 32),
          title: String(p?.title || '').trim().slice(0, 90),
          caption: String(p?.caption || '').trim().slice(0, 260),
          accentTag: String(p?.accentTag || 'Vista').trim().slice(0, 36),
        }))
        .filter((p) => p.title)
    : db.visualConfig.previewHighlights;
  const nextGuide = Array.isArray(patch.quickGuideSteps)
    ? patch.quickGuideSteps
        .slice(0, 6)
        .map((g, idx) => ({
          step: String(g?.step || String(idx + 1).padStart(2, '0')).slice(0, 8),
          title: String(g?.title || '').trim().slice(0, 90),
          detail: String(g?.detail || '').trim().slice(0, 280),
        }))
        .filter((g) => g.title)
    : db.visualConfig.quickGuideSteps;

  db.visualConfig = {
    systemName: typeof patch.systemName === 'string' && patch.systemName.trim()
      ? patch.systemName.trim().slice(0, 64)
      : db.visualConfig.systemName,
    tagline: typeof patch.tagline === 'string' && patch.tagline.trim()
      ? patch.tagline.trim().slice(0, 180)
      : db.visualConfig.tagline,
    logoDataUrl: typeof patch.logoDataUrl === 'string' ? patch.logoDataUrl : db.visualConfig.logoDataUrl,
    primaryColor: hexOk(patch.primaryColor, db.visualConfig.primaryColor),
    accentColor: hexOk(patch.accentColor, db.visualConfig.accentColor),
    surfaceColor: hexOk(patch.surfaceColor, db.visualConfig.surfaceColor),
    companyName: typeof patch.companyName === 'string' && patch.companyName.trim()
      ? patch.companyName.trim().slice(0, 160)
      : db.visualConfig.companyName,
    companyRfc: typeof patch.companyRfc === 'string' && patch.companyRfc.trim()
      ? patch.companyRfc.trim().toUpperCase().slice(0, 15)
      : db.visualConfig.companyRfc,
    supportPhone: typeof patch.supportPhone === 'string'
      ? patch.supportPhone.trim().slice(0, 60)
      : db.visualConfig.supportPhone,
    supportEmail: typeof patch.supportEmail === 'string'
      ? patch.supportEmail.trim().slice(0, 120)
      : db.visualConfig.supportEmail,
    companyAddress: typeof patch.companyAddress === 'string'
      ? patch.companyAddress.trim().slice(0, 200)
      : db.visualConfig.companyAddress,
    heroDescription: typeof patch.heroDescription === 'string' && patch.heroDescription.trim()
      ? patch.heroDescription.trim().slice(0, 600)
      : db.visualConfig.heroDescription,
    modules: nextModules.length ? nextModules : db.visualConfig.modules,
    previewHighlights: nextPreviews.length ? nextPreviews : db.visualConfig.previewHighlights,
    quickGuideSteps: nextGuide.length ? nextGuide : db.visualConfig.quickGuideSteps,
    configRevision: `rev-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    updatedAt: now,
  };
  saveEnterpriseDb(db);
  appendAuditLog({
    actor,
    role: 'SUPER_ADMIN',
    companyId: null,
    module: 'Personalización Visual',
    action: 'VISUAL_CONFIG_UPDATED',
    targetId: db.visualConfig.configRevision,
    detail: `Identidad visual global actualizada por ${actor}: ${db.visualConfig.systemName}.`,
    ip,
  });
  return db.visualConfig;
}

export { CLIENT_ID_RX, PO_FOLIO_RX, LICENSE_ID_RX, RFC_RX };
