import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  authenticateSatWs,
  checkSatConnectivity,
  downloadSatPackage,
  querySatCfdiStatus,
  requestSatDownload,
  verifySatDownload,
} from './satService.ts';
import {
  claimCreatorPasscode,
  CLIENT_ALLOWED_PACKAGE_IDS,
  createPreUpdateBackup,
  dispatchUpdateNotifications,
  generateDownloadablePackageBuffer,
  getCreatorAuthStatus,
  getFilteredPackageCatalog,
  getLiveUpdateBundle,
  getLiveUpdateManifest,
  getUpdateNotifications,
  listUpdateBackups,
  loginCreatorPasscode,
  PACKAGE_CATALOG,
  type PackageTargetId,
  publishCreatorRelease,
  restoreUpdateBackup,
  syncStaticManifestFiles,
  syncWwwIndexHtml,
  type UpdateType,
  verifyCreatorBearerToken,
} from './updatePackager.ts';
import {
  ENTERPRISE_ROLES,
  type EnterpriseRole,
  hashPasswordArgon2id,
  hasPermission,
  isMasterPanelUser,
  type JwtClaims,
  verifyJwt,
} from './enterpriseSecurity.ts';
import {
  appendAuditLog,
  authenticateApiKeyHeader,
  authenticateEnterpriseUser,
  bootstrapSuperAdmin,
  buildPortableLicensePayload,
  changeUserPassword,
  COMMERCIAL_PLANS,
  type CommercialPlanCode,
  confirmPurchaseOrderAndIssueLicense,
  createEnterpriseApiKey,
  ensureEnvAdminSanchezBootstrap,
  exportEncryptedEnterpriseBackup,
  getPublicShowcasePayload,
  hasSuperAdmin,
  loadEfosIndexMap,
  loadEnterpriseDb,
  loadLcoIndexMap,
  provisionClientAndPurchaseOrder,
  registerSatCertificateRecord,
  RFC_RX,
  sanitizeUser,
  saveEfosRecords,
  saveEnterpriseDb,
  saveLcoEntries,
  updateVisualConfig,
  validateLicenseBinding,
  verifyEncryptedEnterpriseBackup,
} from './enterpriseStore.ts';
import { type AuthRequest, requireAuth } from './src/middleware/auth.ts';
import {
  getLicensesByClientId,
  getOrCreateUser,
  getPurchaseOrdersByEmail,
  getUserCompanies,
} from './src/db/users.ts';
import {
  persistProvisionedOrderToCloudSql,
  upsertCompanyForFirebaseUser,
} from './src/db/repository.ts';
import {
  analyzeFiscalRisk,
  inspectSatCertificate,
  parseEfos69BCsvBuffer,
  parseLcoPayloadBuffer,
  syncOfficialSatEfos69B,
  syncOfficialSatLco,
  validateCfdiXml,
} from './satValidationService.ts';
import { buildOpenApiSpec } from './openApiSpec.ts';
import { detectJavaRuntime, runJavaManagerAction } from './javaManager.ts';
import { getFilteredWindowsInstallersCatalog, inspectAutomaticDependencies } from './windowsInstallerEngine.ts';
import {
  buildFullDeliverablesMarkdown,
  getAllDeliverables,
  writeDeliverablesDocumentationFile,
} from './deliverablesSpec.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '35mb' }));

// Cabeceras corporativas de seguridad (TLS 1.3 HSTS, MIME sniffing, clickjacking)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});

function getClientIp(req: express.Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || '127.0.0.1';
}

function resolveRequestOrigin(req: express.Request): string | undefined {
  const host = req.get('x-forwarded-host') || req.get('host');
  if (!host) return undefined;
  const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
  return `${proto === 'http' ? 'http' : 'https'}://${host}`;
}

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface RunPromptBody {
  prompt?: string;
  systemInstruction?: string;
  responseFormat?: string;
  thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
}

app.post('/api/prompts/run', async (req, res) => {
  const body = (req.body ?? {}) as RunPromptBody;
  const promptText = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  const systemInstruction =
    typeof body.systemInstruction === 'string' ? body.systemInstruction.trim() : '';

  if (!promptText) {
    res.status(400).json({ error: 'Prompt content cannot be empty.' });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'Gemini API key is not configured. Add GEMINI_API_KEY in Settings > Secrets to run live prompt tests.',
    });
    return;
  }

  const startTime = Date.now();

  try {
    const thinkingMap: Record<'LOW' | 'MEDIUM' | 'HIGH', ThinkingLevel> = {
      LOW: ThinkingLevel.LOW,
      MEDIUM: ThinkingLevel.MEDIUM,
      HIGH: ThinkingLevel.HIGH,
    };

    const config: {
      systemInstruction?: string;
      responseMimeType?: string;
      thinkingConfig?: { thinkingLevel: ThinkingLevel };
    } = {};

    if (systemInstruction) {
      config.systemInstruction = systemInstruction;
    }

    if (body.responseFormat === 'json') {
      config.responseMimeType = 'application/json';
    }

    if (body.thinkingLevel && thinkingMap[body.thinkingLevel]) {
      config.thinkingConfig = {
        thinkingLevel: thinkingMap[body.thinkingLevel],
      };
    }

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: promptText,
      config,
    });

    const latencyMs = Date.now() - startTime;
    const output = response.text ?? '';

    res.json({
      output,
      latencyMs,
      model: 'gemini-4-hydrogen',
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'Failed to execute prompt against Gemini API.';
    const status =
      typeof err === 'object' &&
      err !== null &&
      'status' in err &&
      typeof (err as { status: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 500;

    res.status(status >= 400 && status < 600 ? status : 500).json({
      error: message,
    });
  }
});

// ============================================================================
// SCP ENTERPRISE API-FIRST REST SERVICES (/api/v1/*) + OpenAPI 3.0.3
// ============================================================================
interface AuthContext {
  kind: 'JWT' | 'API_KEY';
  claims?: JwtClaims;
  actor: string;
  role: EnterpriseRole;
  companyId: string | null;
  permissions: string[];
}

declare global {
  namespace Express {
    interface Request {
      scpAuth?: AuthContext;
    }
  }
}

app.use('/api/v1', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  const origin = req.get('origin');
  const expected = resolveRequestOrigin(req);
  if (origin && (origin === expected || origin === 'null' || origin.startsWith('http://localhost:'))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-API-Key');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

function authenticateRequest(
  opts: { permission?: string; allowPasswordChangeScope?: boolean; allowApiKey?: boolean } = {}
): express.RequestHandler {
  return (req, res, next) => {
    const authHeader = req.headers.authorization;
    const apiKeyHeader = typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : '';

    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      const claims = verifyJwt(token);
      if (!claims) {
        res.status(401).json({ error: 'Token JWT inválido o expirado.' });
        return;
      }
      const db = loadEnterpriseDb();
      const session = db.sessions.find((s) => s.jti === claims.jti);
      if (session && session.revoked) {
        res.status(401).json({ error: 'La sesión JWT fue revocada. Inicie sesión nuevamente.' });
        return;
      }
      if (claims.scope === 'PASSWORD_CHANGE_REQUIRED' && !opts.allowPasswordChangeScope) {
        res.status(403).json({
          error: 'Cambio obligatorio de contraseña inicial (RFC) requerido antes de continuar.',
          code: 'MUST_CHANGE_PASSWORD',
        });
        return;
      }
      if (opts.permission && !hasPermission(claims.permissions || [], opts.permission)) {
        res.status(403).json({ error: `Permiso insuficiente (${opts.permission}).` });
        return;
      }
      req.scpAuth = {
        kind: 'JWT',
        claims,
        actor: claims.username,
        role: claims.role,
        companyId: claims.companyId,
        permissions: claims.permissions,
      };
      next();
      return;
    }

    if (opts.allowApiKey && apiKeyHeader) {
      const keyRec = authenticateApiKeyHeader(apiKeyHeader);
      if (!keyRec) {
        res.status(401).json({ error: 'API Key inválida o revocada.' });
        return;
      }
      if (opts.permission && !hasPermission(keyRec.scopes, opts.permission)) {
        res.status(403).json({ error: `API Key sin alcance requerido (${opts.permission}).` });
        return;
      }
      req.scpAuth = {
        kind: 'API_KEY',
        actor: `APIKEY:${keyRec.prefix}`,
        role: keyRec.companyId ? 'CLIENTE_TITULAR' : 'ADMIN_DESPACHO',
        companyId: keyRec.companyId,
        permissions: keyRec.scopes,
      };
      next();
      return;
    }

    res.status(401).json({ error: 'Se requiere autenticación Bearer JWT (o X-API-Key).' });
  };
}

function isGlobalAdmin(auth: AuthContext): boolean {
  return auth.role === 'SUPER_ADMIN' || (auth.role === 'ADMIN_DESPACHO' && !auth.companyId);
}

function isMasterAdmin(auth: AuthContext): boolean {
  return auth.kind === 'JWT' && isMasterPanelUser(auth.actor, auth.role);
}

function isSafeLogoDataUrl(val: unknown): val is string {
  if (typeof val !== 'string') return false;
  if (!val) return true;
  if (val.length > 2 * 1024 * 1024) return false;
  return /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(val);
}

function isMasterRequest(req: express.Request): { knownUser: boolean; isMaster: boolean } {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const claims = verifyJwt(authHeader.slice(7).trim());
    if (claims) {
      const db = loadEnterpriseDb();
      const sess = db.sessions.find((s) => s.jti === claims.jti);
      if (!sess || !sess.revoked) {
        return { knownUser: true, isMaster: isMasterPanelUser(claims.username, claims.role) };
      }
    }
    if (verifyCreatorBearerToken(authHeader)) {
      return { knownUser: true, isMaster: true };
    }
  }
  return { knownUser: false, isMaster: false };
}

function isClientRestrictedContext(req: express.Request): boolean {
  const ed = String(req.query.edition || '').trim().toUpperCase();
  const qRole = String(req.query.role || '').trim().toUpperCase();
  if (ed === 'CLIENT' || qRole === 'CLIENT' || qRole === 'CLIENTE' || qRole === 'CLIENTE_TITULAR') {
    return true;
  }
  const authInfo = isMasterRequest(req);
  return !authInfo.isMaster;
}

app.get('/api/v1/openapi.json', (req, res) => {
  res.json(buildOpenApiSpec(resolveRequestOrigin(req)));
});

// --- Módulo 0: Vitrina Pública y Adquisición de Licencias + Orden de Compra ---
app.get('/api/v1/public/showcase', (req, res) => {
  const showcase = getPublicShowcasePayload();
  const manifest = getLiveUpdateManifest(resolveRequestOrigin(req));
  res.json({
    ...showcase,
    hasSuperAdmin: hasSuperAdmin(),
    manifest: {
      version: manifest.version,
      sha256: manifest.sha256,
      updateType: manifest.updateType,
      updatedAt: manifest.updatedAt,
      publishedAt: manifest.publishedAt,
      changelog: manifest.changelog,
    },
  });
});

app.post('/api/v1/public/purchase-orders', async (req, res) => {
  try {
    const body = req.body ?? {};
    const planCode = (COMMERCIAL_PLANS[body.planCode as CommercialPlanCode]
      ? body.planCode
      : 'PROFESIONAL') as CommercialPlanCode;
    const durationMonths = Math.max(1, Math.min(36, Number(body.durationMonths || 12)));
    const paymentMethod =
      body.paymentMethod === 'TARJETA' || body.paymentMethod === 'TRANSFERENCIA' ? body.paymentMethod : 'SPEI';

    // Nunca auto-aprueba licencia desde el flujo público: exige confirmación real de pago en Panel Maestro
    const out = await provisionClientAndPurchaseOrder({
      razonSocial: String(body.razonSocial || ''),
      rfc: String(body.rfc || ''),
      regimenFiscal: typeof body.regimenFiscal === 'string' ? body.regimenFiscal : undefined,
      email: String(body.email || ''),
      telefono: typeof body.telefono === 'string' ? body.telefono : undefined,
      planCode,
      durationMonths,
      paymentMethod,
      autoApprovePayment: false,
      actor: 'PORTAL_PUBLICO',
      actorRole: 'PUBLIC',
      ip: getClientIp(req),
    });

    await persistProvisionedOrderToCloudSql({
      company: out.company,
      purchaseOrder: out.purchaseOrder,
      license: out.license,
      actor: 'PORTAL_PUBLICO',
      role: 'PUBLIC',
      ip: getClientIp(req),
    });

    const showcase = getPublicShowcasePayload();
    const selectedPlan = showcase.plans.find((p) => p.code === planCode) || showcase.plans[1];
    res.status(201).json({
      ok: true,
      purchaseOrder: out.purchaseOrder,
      client: {
        clientId: out.company.clientId,
        razonSocial: out.company.razonSocial,
        rfc: out.company.rfc,
        email: out.company.email,
      },
      plan: selectedPlan,
      bankDetails: showcase.bankDetails,
      initialAccessHint:
        'Una vez validado tu pago, recibirás la confirmación de tu licencia SCP-LIC y podrás ingresar usando tu ID Cliente como Usuario y tu RFC como contraseña inicial (con cambio obligatorio en el primer acceso).',
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudo generar la Orden de Compra.' });
  }
});

// --- Cloud SQL + Firebase Auth Protected Routes ---
app.get('/api/v1/cloud/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const email = req.user!.email || '';
    const displayName = typeof req.user!.name === 'string' ? req.user!.name : '';
    const user = await getOrCreateUser(uid, email, displayName);
    const [myCompanies, myOrders] = await Promise.all([
      getUserCompanies(uid),
      email ? getPurchaseOrdersByEmail(email) : Promise.resolve([]),
    ]);
    res.json({ user, companies: myCompanies, purchaseOrders: myOrders });
  } catch (error: unknown) {
    console.error('Failed to load Cloud SQL profile:', error);
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load user profile' });
  }
});

app.get('/api/v1/cloud/purchase-orders', requireAuth, async (req: AuthRequest, res) => {
  try {
    const email = req.user!.email || '';
    await getOrCreateUser(req.user!.uid, email, typeof req.user!.name === 'string' ? req.user!.name : '');
    const orders = email ? await getPurchaseOrdersByEmail(email) : [];
    res.json({ purchaseOrders: orders });
  } catch (error: unknown) {
    console.error('Failed to fetch Cloud SQL purchase orders:', error);
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to fetch purchase orders' });
  }
});

app.post('/api/v1/cloud/companies', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const userEmail = req.user!.email || '';
    const displayName = typeof req.user!.name === 'string' ? req.user!.name : '';
    const body = (req.body ?? {}) as Record<string, unknown>;
    const clientId = String(body.clientId || '').trim().toUpperCase();
    const razonSocial = String(body.razonSocial || '').trim();
    const rfc = String(body.rfc || '').trim().toUpperCase();
    if (!clientId || !razonSocial || !RFC_RX.test(rfc)) {
      res.status(400).json({ error: 'Se requiere clientId, razonSocial y RFC válido.' });
      return;
    }
    const company = await upsertCompanyForFirebaseUser({
      uid,
      userEmail,
      displayName,
      clientId,
      razonSocial,
      rfc,
      regimenFiscal: typeof body.regimenFiscal === 'string' ? body.regimenFiscal : '601',
      email: typeof body.email === 'string' && body.email.trim() ? body.email.trim() : userEmail,
      telefono: typeof body.telefono === 'string' ? body.telefono.trim() : '',
      planCode: typeof body.planCode === 'string' ? body.planCode.trim().toUpperCase() : 'BASICO',
    });
    res.status(201).json({ company });
  } catch (error: unknown) {
    console.error('Failed to upsert Cloud SQL company:', error);
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to save company' });
  }
});

app.get('/api/v1/cloud/licenses/:clientId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const email = req.user!.email || '';
    await getOrCreateUser(uid, email);
    const myCompanies = await getUserCompanies(uid);
    const clientId = String(req.params.clientId || '').trim().toUpperCase();
    if (!myCompanies.some((c) => c.clientId === clientId)) {
      res.status(403).json({ error: 'Acceso denegado a la licencia solicitada.' });
      return;
    }
    const rows = await getLicensesByClientId(clientId);
    res.json({ licenses: rows });
  } catch (error: unknown) {
    console.error('Failed to fetch Cloud SQL licenses:', error);
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to fetch licenses' });
  }
});

// --- Módulo 1: Acceso y Seguridad Inicial ---
app.get('/api/v1/auth/status', (_req, res) => {
  const db = loadEnterpriseDb();
  res.json({
    product: db.visualConfig?.systemName || 'FISCACONTA•v3.0.0',
    owner: db.visualConfig?.companyName || 'SANCHEZ CONSULTING AND PROJECTIONS S.A.S. DE C.V.',
    hasSuperAdmin: hasSuperAdmin(),
    companiesCount: db.companies.length,
    licensesCount: db.licenses.length,
    configRevision: db.visualConfig?.configRevision || 'rev-3.0.0-1',
    security: {
      jwtAlgorithm: 'HS256',
      passwordHash: 'Argon2id',
      encryptionCipher: 'AES-256-GCM',
      tlsPolicy: 'TLS 1.3 Ready',
      deviceBindingRemoved: true,
    },
  });
});

app.post('/api/v1/auth/bootstrap-admin', async (req, res) => {
  try {
    const { fullName, email, password, username } = req.body ?? {};
    const out = await bootstrapSuperAdmin({
      fullName: String(fullName || ''),
      email: String(email || ''),
      password: String(password || ''),
      username: typeof username === 'string' ? username : undefined,
      ip: getClientIp(req),
    });
    res.json(out);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error al inicializar administrador.' });
  }
});

app.post('/api/v1/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body ?? {};
    const out = await authenticateEnterpriseUser({
      username: String(username || ''),
      password: String(password || ''),
      ip: getClientIp(req),
    });
    res.json(out);
  } catch (err) {
    res.status(401).json({ error: err instanceof Error ? err.message : 'Error de autenticación.' });
  }
});

app.post(
  '/api/v1/auth/change-password',
  authenticateRequest({ allowPasswordChangeScope: true }),
  async (req, res) => {
    try {
      if (!req.scpAuth?.claims) {
        res.status(403).json({ error: 'Solo usuarios JWT pueden cambiar contraseña.' });
        return;
      }
      const { currentPassword, newPassword } = req.body ?? {};
      const out = await changeUserPassword({
        claims: req.scpAuth.claims,
        currentPassword: String(currentPassword || ''),
        newPassword: String(newPassword || ''),
        ip: getClientIp(req),
      });
      res.json(out);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudo actualizar la contraseña.' });
    }
  }
);

app.post('/api/v1/auth/forgot-password', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'Ingrese un correo electrónico válido.' });
    return;
  }
  const db = loadEnterpriseDb();
  const user = db.users.find((u) => u.email.toLowerCase() === email && u.status === 'ACTIVO');
  if (!user) {
    res.status(404).json({ error: 'No existe un usuario activo vinculado a ese correo electrónico.' });
    return;
  }
  const code = String(crypto.randomInt(100000, 999999));
  const codeSha256 = crypto.createHash('sha256').update(code).digest('hex');
  db.otpTokens = db.otpTokens.filter((t) => t.email !== email && t.expiresAt > Date.now());
  db.otpTokens.push({
    email,
    username: user.username,
    codeSha256,
    expiresAt: Date.now() + 10 * 60 * 1000,
    used: false,
  });
  saveEnterpriseDb(db);
  appendAuditLog({
    actor: user.username,
    role: user.role,
    companyId: user.companyId,
    module: 'Acceso',
    action: 'OTP_RECOVERY_ISSUED',
    targetId: email,
    detail: 'Código OTP de recuperación de un solo uso generado (10 min).',
    ip: getClientIp(req),
  });
  res.json({
    ok: true,
    email,
    username: user.username,
    expiresInSeconds: 600,
    deliveryMode: db.commercialConfig.smtpWebhookUrl ? 'WEBHOOK_CONFIGURED' : 'DIRECT_SECURE_DISPLAY',
    otpPreview: db.commercialConfig.smtpWebhookUrl ? undefined : code,
  });
});

app.post('/api/v1/auth/reset-password-otp', async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const otpCode = String(req.body?.otpCode || '').trim();
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 10) {
      res.status(400).json({ error: 'La nueva contraseña debe tener al menos 10 caracteres.' });
      return;
    }
    const db = loadEnterpriseDb();
    const otpSha = crypto.createHash('sha256').update(otpCode).digest('hex');
    const tok = db.otpTokens.find(
      (t) => t.email === email && !t.used && t.expiresAt > Date.now() && t.codeSha256 === otpSha
    );
    if (!tok) {
      res.status(400).json({ error: 'Código OTP inválido o expirado.' });
      return;
    }
    const user = db.users.find((u) => u.username === tok.username);
    if (!user) {
      res.status(404).json({ error: 'Usuario no encontrado.' });
      return;
    }
    tok.used = true;
    user.passwordHash = await hashPasswordArgon2id(newPassword);
    user.mustChangePassword = false;
    user.passwordUpdatedAt = new Date().toISOString();
    saveEnterpriseDb(db);
    appendAuditLog({
      actor: user.username,
      role: user.role,
      companyId: user.companyId,
      module: 'Acceso',
      action: 'OTP_PASSWORD_RESET',
      targetId: user.username,
      detail: 'Contraseña restablecida mediante código OTP verificado.',
      ip: getClientIp(req),
    });
    res.json({ ok: true, username: user.username });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error al restablecer contraseña.' });
  }
});

app.get('/api/v1/auth/me', authenticateRequest({ allowPasswordChangeScope: true }), (req, res) => {
  const db = loadEnterpriseDb();
  const user = req.scpAuth?.claims ? db.users.find((u) => u.id === req.scpAuth!.claims!.sub) : null;
  if (!user) {
    res.status(404).json({ error: 'Usuario no encontrado.' });
    return;
  }
  const company = user.companyId ? db.companies.find((c) => c.id === user.companyId) || null : null;
  const branches = user.companyId ? db.branches.filter((b) => b.companyId === user.companyId) : [];
  const license = company
    ? db.licenses.find((l) => l.clientId === company.clientId && l.status === 'ACTIVA') || null
    : null;
  res.json({
    user: sanitizeUser(user),
    company,
    branches,
    license,
    mustChangePassword: user.mustChangePassword,
  });
});

app.post('/api/v1/auth/logout', authenticateRequest({ allowPasswordChangeScope: true }), (req, res) => {
  const db = loadEnterpriseDb();
  if (req.scpAuth?.claims?.jti) {
    const sess = db.sessions.find((s) => s.jti === req.scpAuth!.claims!.jti);
    if (sess) sess.revoked = true;
    saveEnterpriseDb(db);
  }
  res.json({ ok: true });
});

// --- Módulo 3: Clientes (Multiempresa + Multisucursal) ---
app.get('/api/v1/companies', authenticateRequest({ permission: 'clients:read', allowApiKey: true }), (req, res) => {
  const db = loadEnterpriseDb();
  const auth = req.scpAuth!;
  const companies = isGlobalAdmin(auth)
    ? db.companies
    : db.companies.filter((c) => c.id === auth.companyId);
  res.json({ companies, branches: db.branches.filter((b) => companies.some((c) => c.id === b.companyId)) });
});

app.post('/api/v1/companies', authenticateRequest({ permission: 'clients:write' }), async (req, res) => {
  try {
    const auth = req.scpAuth!;
    if (!isGlobalAdmin(auth)) {
      res.status(403).json({ error: 'Solo el Super Administrador o Administrador Global puede dar de alta nuevas empresas cliente.' });
      return;
    }
    const { razonSocial, rfc, regimenFiscal, email, telefono, planCode, autoIssueLicense } = req.body ?? {};
    const out = await provisionClientAndPurchaseOrder({
      razonSocial: String(razonSocial || ''),
      rfc: String(rfc || ''),
      regimenFiscal: typeof regimenFiscal === 'string' ? regimenFiscal : undefined,
      email: String(email || ''),
      telefono: typeof telefono === 'string' ? telefono : undefined,
      planCode: (COMMERCIAL_PLANS[planCode as CommercialPlanCode] ? planCode : 'PROFESIONAL') as CommercialPlanCode,
      durationMonths: 12,
      paymentMethod: 'SPEI',
      autoApprovePayment: Boolean(autoIssueLicense),
      actor: auth.actor,
      actorRole: auth.role,
      ip: getClientIp(req),
    });
    res.json(out);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error al registrar empresa cliente.' });
  }
});

app.get('/api/v1/branches', authenticateRequest({ permission: 'branches:read' }), (req, res) => {
  const db = loadEnterpriseDb();
  const auth = req.scpAuth!;
  const reqCompanyId = typeof req.query.companyId === 'string' ? req.query.companyId : auth.companyId;
  const branches = isGlobalAdmin(auth)
    ? reqCompanyId
      ? db.branches.filter((b) => b.companyId === reqCompanyId)
      : db.branches
    : db.branches.filter((b) => b.companyId === auth.companyId);
  res.json({ branches });
});

app.post('/api/v1/branches', authenticateRequest({ permission: 'branches:write' }), (req, res) => {
  const db = loadEnterpriseDb();
  const auth = req.scpAuth!;
  const companyId = isGlobalAdmin(auth) && req.body?.companyId ? String(req.body.companyId) : auth.companyId;
  const company = db.companies.find((c) => c.id === companyId);
  if (!company) {
    res.status(404).json({ error: 'Empresa cliente no encontrada para agregar sucursal.' });
    return;
  }
  const existingCount = db.branches.filter((b) => b.companyId === company.id).length;
  const plan = COMMERCIAL_PLANS[company.planCode] || COMMERCIAL_PLANS.BASICO;
  if (existingCount >= plan.maxBranches) {
    res.status(400).json({ error: `Límite de sucursales del ${plan.label} (${plan.maxBranches}) alcanzado.` });
    return;
  }
  const branch = {
    id: `SUC-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    companyId: company.id,
    code: String(req.body?.code || `SUC-${String(existingCount + 1).padStart(2, '0')}`).toUpperCase(),
    name: String(req.body?.name || 'Sucursal Nueva').trim(),
    rfc: String(req.body?.rfc || company.rfc).toUpperCase(),
    zipCode: String(req.body?.zipCode || '00000').trim(),
    address: String(req.body?.address || '').trim(),
    phone: String(req.body?.phone || '').trim(),
    isHeadquarters: false,
    active: true,
    createdAt: new Date().toISOString(),
  };
  db.branches.push(branch);
  saveEnterpriseDb(db);
  appendAuditLog({
    actor: auth.actor,
    role: auth.role,
    companyId: company.id,
    module: 'Clientes',
    action: 'BRANCH_CREATED',
    targetId: branch.code,
    detail: `Sucursal "${branch.name}" registrada en ${company.clientId}.`,
    ip: getClientIp(req),
  });
  res.json({ branch });
});

// --- Módulo 16: Usuarios y Roles RBAC ---
app.get('/api/v1/roles', authenticateRequest({ permission: 'users:read' }), (_req, res) => {
  res.json({ roles: ENTERPRISE_ROLES });
});

app.get('/api/v1/users', authenticateRequest({ permission: 'users:read' }), (req, res) => {
  const db = loadEnterpriseDb();
  const auth = req.scpAuth!;
  const users = isGlobalAdmin(auth) ? db.users : db.users.filter((u) => u.companyId === auth.companyId);
  res.json({ users: users.map(sanitizeUser), roles: ENTERPRISE_ROLES });
});

app.post('/api/v1/users', authenticateRequest({ permission: 'users:write' }), async (req, res) => {
  try {
    const db = loadEnterpriseDb();
    const auth = req.scpAuth!;
    const companyId = isGlobalAdmin(auth) ? (req.body?.companyId || null) : auth.companyId;
    const role = (ENTERPRISE_ROLES[req.body?.role as EnterpriseRole] ? req.body.role : 'AUXILIAR_FISCAL') as EnterpriseRole;
    if (!isGlobalAdmin(auth) && (role === 'SUPER_ADMIN' || role === 'ADMIN_DESPACHO')) {
      res.status(403).json({ error: 'No autorizado para asignar ese rol.' });
      return;
    }
    const email = String(req.body?.email || '').trim().toLowerCase();
    const fullName = String(req.body?.fullName || '').trim();
    const rawUsername = String(req.body?.username || '').trim().toUpperCase();
    if (!rawUsername || !fullName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Nombre completo, usuario y correo electrónico válido son obligatorios.' });
      return;
    }
    if (db.users.some((u) => u.username.toUpperCase() === rawUsername)) {
      res.status(409).json({ error: `El usuario "${rawUsername}" ya existe.` });
      return;
    }
    const company = companyId ? db.companies.find((c) => c.id === companyId) : null;
    const initialPass = String(req.body?.initialPassword || (company ? company.rfc : '')).trim();
    if (initialPass.length < 8) {
      res.status(400).json({ error: 'Indique una contraseña inicial válida (o asocie una empresa para usar su RFC).' });
      return;
    }
    const hash = await hashPasswordArgon2id(initialPass);
    const branchIds = Array.isArray(req.body?.branchIds) ? req.body.branchIds.map(String) : [];
    const customPerms = Array.isArray(req.body?.permissions) && req.body.permissions.length
      ? req.body.permissions.map(String)
      : ENTERPRISE_ROLES[role].permissions;
    const newUser = {
      id: `USR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      username: rawUsername,
      fullName,
      email,
      companyId: company ? company.id : null,
      branchIds,
      role,
      permissions: customPerms,
      passwordHash: hash,
      mustChangePassword: true,
      status: 'ACTIVO' as const,
      lastLoginAt: null,
      passwordUpdatedAt: null,
      createdAt: new Date().toISOString(),
    };
    db.users.push(newUser);
    saveEnterpriseDb(db);
    appendAuditLog({
      actor: auth.actor,
      role: auth.role,
      companyId: newUser.companyId,
      module: 'Usuarios',
      action: 'USER_CREATED',
      targetId: newUser.username,
      detail: `Usuario ${newUser.username} creado con rol ${newUser.role} y cambio obligatorio en primer acceso.`,
      ip: getClientIp(req),
    });
    res.json({ user: sanitizeUser(newUser) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error al crear usuario.' });
  }
});

app.patch('/api/v1/users/:id', authenticateRequest({ permission: 'users:write' }), (req, res) => {
  const db = loadEnterpriseDb();
  const auth = req.scpAuth!;
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) {
    res.status(404).json({ error: 'Usuario no encontrado.' });
    return;
  }
  if (!isGlobalAdmin(auth) && user.companyId !== auth.companyId) {
    res.status(403).json({ error: 'Acceso denegado a usuario de otra empresa.' });
    return;
  }
  if (typeof req.body?.status === 'string' && (req.body.status === 'ACTIVO' || req.body.status === 'BLOQUEADO')) {
    user.status = req.body.status;
  }
  if (typeof req.body?.role === 'string' && ENTERPRISE_ROLES[req.body.role as EnterpriseRole]) {
    if (isGlobalAdmin(auth) || (req.body.role !== 'SUPER_ADMIN' && req.body.role !== 'ADMIN_DESPACHO')) {
      user.role = req.body.role as EnterpriseRole;
      user.permissions = ENTERPRISE_ROLES[user.role].permissions;
    }
  }
  if (Array.isArray(req.body?.branchIds)) {
    user.branchIds = req.body.branchIds.map(String);
  }
  saveEnterpriseDb(db);
  appendAuditLog({
    actor: auth.actor,
    role: auth.role,
    companyId: user.companyId,
    module: 'Usuarios',
    action: 'USER_UPDATED',
    targetId: user.username,
    detail: `Rol=${user.role}, Estatus=${user.status}.`,
    ip: getClientIp(req),
  });
  res.json({ user: sanitizeUser(user) });
});

// --- Módulo 4 & 2: Órdenes de Compra (SCP-OC-AAAA-XXXXXX) & Licencias (SCP-LIC-AAAA-XXXXXX) ---
app.get('/api/v1/purchase-orders', authenticateRequest({ permission: 'purchase_orders:read' }), (req, res) => {
  const db = loadEnterpriseDb();
  const auth = req.scpAuth!;
  const orders = isGlobalAdmin(auth)
    ? db.purchaseOrders
    : db.purchaseOrders.filter((p) => p.companyId === auth.companyId);
  res.json({ purchaseOrders: orders, plans: COMMERCIAL_PLANS });
});

app.post('/api/v1/purchase-orders', authenticateRequest({ permission: 'clients:write' }), async (req, res) => {
  try {
    const auth = req.scpAuth!;
    if (!isGlobalAdmin(auth)) {
      res.status(403).json({ error: 'Solo administración comercial puede generar órdenes de alta.' });
      return;
    }
    const { razonSocial, rfc, regimenFiscal, email, telefono, planCode, durationMonths, paymentMethod, autoApprovePayment } =
      req.body ?? {};
    const out = await provisionClientAndPurchaseOrder({
      razonSocial: String(razonSocial || ''),
      rfc: String(rfc || ''),
      regimenFiscal: typeof regimenFiscal === 'string' ? regimenFiscal : undefined,
      email: String(email || ''),
      telefono: typeof telefono === 'string' ? telefono : undefined,
      planCode: (COMMERCIAL_PLANS[planCode as CommercialPlanCode] ? planCode : 'PROFESIONAL') as CommercialPlanCode,
      durationMonths: Number(durationMonths || 12),
      paymentMethod: (paymentMethod === 'TARJETA' || paymentMethod === 'TRANSFERENCIA' ? paymentMethod : 'SPEI'),
      autoApprovePayment: Boolean(autoApprovePayment),
      actor: auth.actor,
      actorRole: auth.role,
      ip: getClientIp(req),
    });
    res.json(out);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error generando Orden de Compra.' });
  }
});

app.post(
  '/api/v1/purchase-orders/:folio/confirm-payment',
  authenticateRequest({ permission: 'clients:write' }),
  (req, res) => {
    try {
      const auth = req.scpAuth!;
      if (!isGlobalAdmin(auth)) {
        res.status(403).json({ error: 'Solo administración comercial puede liberar pagos y licencias.' });
        return;
      }
      const out = confirmPurchaseOrderAndIssueLicense(String(req.params.folio || ''), auth.actor, getClientIp(req));
      res.json(out);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Error confirmando pago de orden.' });
    }
  }
);

app.get('/api/v1/licenses', authenticateRequest({ permission: 'licenses:read' }), (req, res) => {
  const db = loadEnterpriseDb();
  const auth = req.scpAuth!;
  const licenses = isGlobalAdmin(auth)
    ? db.licenses
    : db.licenses.filter((l) => {
        const comp = db.companies.find((c) => c.id === auth.companyId);
        return comp ? l.clientId === comp.clientId : false;
      });
  res.json({ licenses });
});

app.post(
  '/api/v1/licenses/validate',
  authenticateRequest({ permission: 'licenses:read', allowApiKey: true }),
  (req, res) => {
    try {
      const { licenseId, clientId, rfc, userId } = req.body ?? {};
      const out = validateLicenseBinding({
        licenseId: String(licenseId || ''),
        clientId: String(clientId || ''),
        rfc: String(rfc || ''),
        userId: String(userId || ''),
      });
      res.json(out);
    } catch (err) {
      res.status(400).json({ valid: false, error: err instanceof Error ? err.message : 'Licencia inválida.' });
    }
  }
);

app.get('/api/v1/licenses/:licenseId/portable', authenticateRequest({ permission: 'licenses:read' }), (req, res) => {
  const db = loadEnterpriseDb();
  const auth = req.scpAuth!;
  const lic = db.licenses.find((l) => l.licenseId === String(req.params.licenseId || '').toUpperCase());
  if (!lic) {
    res.status(404).json({ error: 'Licencia no encontrada.' });
    return;
  }
  if (!isGlobalAdmin(auth)) {
    const comp = db.companies.find((c) => c.id === auth.companyId);
    if (!comp || comp.clientId !== lic.clientId) {
      res.status(403).json({ error: 'Acceso denegado a licencia de otro cliente.' });
      return;
    }
  }
  res.json({ portable: buildPortableLicensePayload(lic) });
});

app.post('/api/v1/licenses/:licenseId/status', authenticateRequest({ permission: 'clients:write' }), (req, res) => {
  const auth = req.scpAuth!;
  if (!isGlobalAdmin(auth)) {
    res.status(403).json({ error: 'Solo administración global puede suspender o reactivar licencias.' });
    return;
  }
  const db = loadEnterpriseDb();
  const lic = db.licenses.find((l) => l.licenseId === String(req.params.licenseId || '').toUpperCase());
  if (!lic) {
    res.status(404).json({ error: 'Licencia no encontrada.' });
    return;
  }
  const st = String(req.body?.status || '').toUpperCase();
  if (st !== 'ACTIVA' && st !== 'SUSPENDIDA' && st !== 'REVOCADA') {
    res.status(400).json({ error: 'Estatus inválido (use ACTIVA, SUSPENDIDA o REVOCADA).' });
    return;
  }
  lic.status = st;
  saveEnterpriseDb(db);
  appendAuditLog({
    actor: auth.actor,
    role: auth.role,
    companyId: null,
    module: 'Licencias',
    action: 'LICENSE_STATUS_CHANGED',
    targetId: lic.licenseId,
    detail: `Estatus actualizado a ${lic.status}.`,
    ip: getClientIp(req),
  });
  res.json({ license: lic });
});

// --- Módulos 8, 9, 10, 11, 12, 13: XML, e.Firma, CSD, LCO, EFOS 69-B, Riesgo Fiscal ---
app.get('/api/v1/sat/certificates', authenticateRequest({ permission: 'cfdi:read' }), (req, res) => {
  const db = loadEnterpriseDb();
  const auth = req.scpAuth!;
  const certs = isGlobalAdmin(auth)
    ? db.certificates
    : db.certificates.filter((c) => c.companyId === auth.companyId);
  const lco = loadLcoIndexMap();
  const safe = certs.map((c) => {
    const lcoEntry = lco.get(`${c.rfc.toUpperCase()}::${c.serialNumberSat}`) || null;
    const daysRemaining = Math.ceil((Date.parse(c.validTo) - Date.now()) / (1000 * 3600 * 24));
    return {
      id: c.id,
      companyId: c.companyId,
      branchId: c.branchId,
      kind: c.kind,
      rfc: c.rfc,
      curp: c.curp,
      commonName: c.commonName,
      organizationalUnit: c.organizationalUnit,
      serialNumberSat: c.serialNumberSat,
      serialDecimal: c.serialDecimal,
      issuerName: c.issuerName,
      validFrom: c.validFrom,
      validTo: c.validTo,
      daysRemaining,
      status: daysRemaining < 0 ? 'VENCIDO' : daysRemaining <= 45 ? 'POR_VENCER' : 'VIGENTE',
      keyMatched: c.keyMatched,
      fingerprintSha256: c.fingerprintSha256,
      lcoEntry,
      uploadedBy: c.uploadedBy,
      uploadedAt: c.uploadedAt,
    };
  });
  res.json({ certificates: safe });
});

app.post('/api/v1/sat/certificates/inspect', authenticateRequest({ permission: 'sat:execute' }), (req, res) => {
  try {
    const auth = req.scpAuth!;
    const { cerBase64, keyBase64, password, expectedKind, register, companyId, branchId } = req.body ?? {};
    const inspected = inspectSatCertificate({
      cerBase64: String(cerBase64 || ''),
      keyBase64: typeof keyBase64 === 'string' && keyBase64.trim() ? keyBase64 : undefined,
      password: typeof password === 'string' && password ? password : undefined,
      expectedKind: expectedKind === 'CSD' || expectedKind === 'EFIRMA' ? expectedKind : undefined,
    });
    const lco = loadLcoIndexMap();
    const lcoEntry = lco.get(`${inspected.rfc.toUpperCase()}::${inspected.serialNumberSat}`) || null;
    let stored = null;
    if (register) {
      const targetCompanyId = isGlobalAdmin(auth) && companyId ? String(companyId) : auth.companyId || 'GLOBAL';
      stored = registerSatCertificateRecord({
        companyId: targetCompanyId,
        branchId: typeof branchId === 'string' ? branchId : null,
        cerBase64: String(cerBase64),
        inspected,
        uploadedBy: auth.actor,
        ip: getClientIp(req),
      });
    }
    res.json({ inspected, lcoEntry, registeredId: stored?.id || null });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error al validar certificado SAT.' });
  }
});

app.delete('/api/v1/sat/certificates/:id', authenticateRequest({ permission: 'efirma:manage' }), (req, res) => {
  const db = loadEnterpriseDb();
  const auth = req.scpAuth!;
  const idx = db.certificates.findIndex((c) => c.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Certificado no encontrado.' });
    return;
  }
  const cert = db.certificates[idx];
  if (!isGlobalAdmin(auth) && cert.companyId !== auth.companyId) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  db.certificates.splice(idx, 1);
  saveEnterpriseDb(db);
  res.json({ ok: true });
});

app.post(
  '/api/v1/sat/xml/validate',
  authenticateRequest({ permission: 'xml:process', allowApiKey: true }),
  (req, res) => {
    try {
      const files = Array.isArray(req.body?.files) ? req.body.files : [];
      if (!files.length) {
        res.status(400).json({ error: 'Envíe un arreglo files: [{ fileName, xml }] para validar.' });
        return;
      }
      const lco = loadLcoIndexMap();
      const efos = loadEfosIndexMap();
      const results = files.slice(0, 250).map((f: { fileName?: string; xml?: string }) => {
        try {
          const parsed = validateCfdiXml(String(f?.xml || ''), String(f?.fileName || 'cfdi.xml'));
          const lcoRec = parsed.noCertificado ? lco.get(`${parsed.rfcEmisor}::${parsed.noCertificado}`) || null : null;
          const efosEmisor = parsed.rfcEmisor ? efos.get(parsed.rfcEmisor) || null : null;
          const efosReceptor = parsed.rfcReceptor ? efos.get(parsed.rfcReceptor) || null : null;
          return { ...parsed, lcoRec, efosEmisor, efosReceptor };
        } catch (err) {
          return {
            fileName: String(f?.fileName || 'archivo.xml'),
            valid: false,
            error: err instanceof Error ? err.message : 'XML inválido',
            issues: [{ severity: 'CRITICA', code: 'PARSE_ERROR', message: err instanceof Error ? err.message : 'Error XML' }],
          };
        }
      });
      res.json({
        count: results.length,
        validCount: results.filter((r: { valid: boolean }) => r.valid).length,
        results,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Error validando lote XML.' });
    }
  }
);

app.get('/api/v1/sat/lco/status', authenticateRequest({ permission: 'lco:read' }), (_req, res) => {
  const db = loadEnterpriseDb();
  const map = loadLcoIndexMap();
  res.json({
    loadedCount: map.size,
    updatedAt: db.satCatalogMeta.lcoUpdatedAt,
    source: db.satCatalogMeta.lcoSource,
  });
});

app.post('/api/v1/sat/lco/sync', authenticateRequest({ permission: 'lco:manage' }), async (req, res) => {
  try {
    const customUrl = typeof req.body?.satUrl === 'string' && req.body.satUrl.trim() ? req.body.satUrl.trim() : undefined;
    const { sourceUrl, entries } = await syncOfficialSatLco(customUrl);
    const saved = saveLcoEntries(entries, sourceUrl);
    appendAuditLog({
      actor: req.scpAuth!.actor,
      role: req.scpAuth!.role,
      companyId: req.scpAuth!.companyId,
      module: 'LCO',
      action: 'LCO_SYNC_SAT',
      targetId: sourceUrl,
      detail: `${entries.length} certificados LCO sincronizados desde SAT.`,
      ip: getClientIp(req),
    });
    res.json({ ok: true, sourceUrl, imported: entries.length, totalIndexed: saved.count, updatedAt: saved.updatedAt });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error sincronizando catálogo LCO del SAT.' });
  }
});

app.post('/api/v1/sat/lco/import', authenticateRequest({ permission: 'lco:manage' }), async (req, res) => {
  try {
    const { fileName, base64, text } = req.body ?? {};
    const buf = typeof base64 === 'string' && base64.trim()
      ? Buffer.from(base64.trim(), 'base64')
      : Buffer.from(String(text || ''), 'utf8');
    const entries = await parseLcoPayloadBuffer(buf, String(fileName || 'LCO.txt'));
    const saved = saveLcoEntries(entries, `Archivo oficial (${String(fileName || 'LCO.txt')})`);
    appendAuditLog({
      actor: req.scpAuth!.actor,
      role: req.scpAuth!.role,
      companyId: req.scpAuth!.companyId,
      module: 'LCO',
      action: 'LCO_IMPORT_FILE',
      targetId: String(fileName || 'LCO.txt'),
      detail: `${entries.length} certificados LCO importados.`,
      ip: getClientIp(req),
    });
    res.json({ ok: true, imported: entries.length, totalIndexed: saved.count, updatedAt: saved.updatedAt });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error al importar archivo LCO.' });
  }
});

app.get(
  '/api/v1/sat/lco/check',
  authenticateRequest({ permission: 'lco:read', allowApiKey: true }),
  (req, res) => {
    const rfc = String(req.query.rfc || '').trim().toUpperCase();
    const noCert = String(req.query.noCertificado || '').trim();
    if (!RFC_RX.test(rfc)) {
      res.status(400).json({ error: 'RFC inválido.' });
      return;
    }
    const map = loadLcoIndexMap();
    if (noCert) {
      const entry = map.get(`${rfc}::${noCert}`) || null;
      res.json({
        indexSize: map.size,
        found: Boolean(entry),
        entry,
        valid: Boolean(entry && entry.estatusCertificado === 'A' && entry.validezObligaciones !== '0'),
      });
      return;
    }
    const matches = Array.from(map.values()).filter((e) => e.rfc === rfc);
    res.json({ indexSize: map.size, found: matches.length > 0, entries: matches });
  }
);

app.get('/api/v1/sat/efos/status', authenticateRequest({ permission: 'efos:read' }), (_req, res) => {
  const db = loadEnterpriseDb();
  const map = loadEfosIndexMap();
  const breakdown: Record<string, number> = {};
  for (const r of map.values()) {
    const k = r.situacion || 'Otro';
    breakdown[k] = (breakdown[k] || 0) + 1;
  }
  res.json({
    loadedCount: map.size,
    updatedAt: db.satCatalogMeta.efosUpdatedAt,
    source: db.satCatalogMeta.efosSource,
    breakdown,
  });
});

app.post('/api/v1/sat/efos/sync', authenticateRequest({ permission: 'efos:manage' }), async (req, res) => {
  try {
    const customUrl = typeof req.body?.satUrl === 'string' && req.body.satUrl.trim() ? req.body.satUrl.trim() : undefined;
    const { sourceUrl, records } = await syncOfficialSatEfos69B(customUrl);
    const saved = saveEfosRecords(records, sourceUrl);
    appendAuditLog({
      actor: req.scpAuth!.actor,
      role: req.scpAuth!.role,
      companyId: req.scpAuth!.companyId,
      module: 'EFOS',
      action: 'EFOS_69B_SYNC_SAT',
      targetId: sourceUrl,
      detail: `${records.length} contribuyentes Art. 69-B sincronizados desde SAT.`,
      ip: getClientIp(req),
    });
    res.json({ ok: true, sourceUrl, imported: records.length, totalIndexed: saved.count, updatedAt: saved.updatedAt });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error sincronizando listado Art. 69-B del SAT.' });
  }
});

app.post('/api/v1/sat/efos/import', authenticateRequest({ permission: 'efos:manage' }), (req, res) => {
  try {
    const { fileName, base64, text } = req.body ?? {};
    const buf = typeof base64 === 'string' && base64.trim()
      ? Buffer.from(base64.trim(), 'base64')
      : Buffer.from(String(text || ''), 'utf8');
    const records = parseEfos69BCsvBuffer(buf);
    const saved = saveEfosRecords(records, `Archivo oficial SAT (${String(fileName || 'Listado_Completo_69-B.csv')})`);
    appendAuditLog({
      actor: req.scpAuth!.actor,
      role: req.scpAuth!.role,
      companyId: req.scpAuth!.companyId,
      module: 'EFOS',
      action: 'EFOS_69B_IMPORT_CSV',
      targetId: String(fileName || 'Listado_Completo_69-B.csv'),
      detail: `${records.length} RFCs Art. 69-B importados.`,
      ip: getClientIp(req),
    });
    res.json({ ok: true, imported: records.length, totalIndexed: saved.count, updatedAt: saved.updatedAt });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error al importar listado Art. 69-B.' });
  }
});

app.post(
  '/api/v1/sat/efos/check',
  authenticateRequest({ permission: 'efos:read', allowApiKey: true }),
  (req, res) => {
    const rfcs = Array.isArray(req.body?.rfcs)
      ? req.body.rfcs.map((r: unknown) => String(r || '').trim().toUpperCase()).filter(Boolean)
      : req.body?.rfc
      ? [String(req.body.rfc).trim().toUpperCase()]
      : [];
    const map = loadEfosIndexMap();
    const matches = rfcs
      .map((rfc: string) => ({ rfc, match: map.get(rfc) || null }))
      .filter((x: { rfc: string; match: unknown }) => x.match !== null);
    res.json({
      indexSize: map.size,
      checkedCount: rfcs.length,
      matchesCount: matches.length,
      matches,
    });
  }
);

app.post('/api/v1/sat/risk/analyze', authenticateRequest({ permission: 'risk:read' }), (req, res) => {
  const db = loadEnterpriseDb();
  const auth = req.scpAuth!;
  const companyRfc = String(req.body?.companyRfc || '').trim().toUpperCase();
  const cfdis = Array.isArray(req.body?.cfdis) ? req.body.cfdis : [];
  const certs = (isGlobalAdmin(auth) ? db.certificates : db.certificates.filter((c) => c.companyId === auth.companyId)).map(
    (c) => ({
      rfc: c.rfc,
      kind: c.kind,
      serialNumberSat: c.serialNumberSat,
      validTo: c.validTo,
      commonName: c.commonName,
    })
  );
  const analysis = analyzeFiscalRisk({
    companyRfc,
    cfdis,
    efosByRfc: loadEfosIndexMap(),
    lcoByCertKey: loadLcoIndexMap(),
    certificates: certs,
  });
  res.json(analysis);
});

// --- Módulo 15: Firma Digital ---
app.get('/api/v1/digital-signatures', authenticateRequest({ permission: 'signatures:execute' }), (req, res) => {
  const db = loadEnterpriseDb();
  const auth = req.scpAuth!;
  const list = isGlobalAdmin(auth)
    ? db.digitalSignatures
    : db.digitalSignatures.filter((s) => s.companyId === auth.companyId);
  res.json({ signatures: list });
});

app.post('/api/v1/digital-signatures', authenticateRequest({ permission: 'signatures:execute' }), (req, res) => {
  const db = loadEnterpriseDb();
  const auth = req.scpAuth!;
  const rec = {
    id: `SIG-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    companyId: auth.companyId || String(req.body?.companyId || 'GLOBAL'),
    rfc: String(req.body?.rfc || '').toUpperCase(),
    documentType: String(req.body?.documentType || 'ESTADOS_FINANCIEROS'),
    documentFolio: String(req.body?.documentFolio || ''),
    documentHashSha256: String(req.body?.documentHashSha256 || ''),
    signerRole: String(req.body?.signerRole || 'DESPACHO'),
    signerRfc: String(req.body?.signerRfc || '').toUpperCase(),
    signerName: String(req.body?.signerName || ''),
    certSerialSat: String(req.body?.certSerialSat || ''),
    selloDigital: String(req.body?.selloDigital || ''),
    signedAt: new Date().toISOString(),
  };
  db.digitalSignatures.unshift(rec);
  saveEnterpriseDb(db);
  appendAuditLog({
    actor: auth.actor,
    role: auth.role,
    companyId: auth.companyId,
    module: 'Firma Digital',
    action: 'DOCUMENT_SIGNED',
    targetId: rec.documentFolio || rec.id,
    detail: `Firma criptográfica (${rec.signerRole}) RFC=${rec.signerRfc}, Serie=${rec.certSerialSat}.`,
    ip: getClientIp(req),
  });
  res.json({ signature: rec });
});

// --- Módulo 17, 19, 20, 21, 22: Seguridad, Soporte, Auditoría, Respaldos, Configuración Comercial ---
app.get('/api/v1/security/status', authenticateRequest({ permission: 'security:read' }), (req, res) => {
  const db = loadEnterpriseDb();
  const auth = req.scpAuth!;
  const sessions = (isGlobalAdmin(auth) ? db.sessions : db.sessions.filter((s) => s.companyId === auth.companyId)).slice(0, 50);
  const apiKeys = (isGlobalAdmin(auth) ? db.apiKeys : db.apiKeys.filter((k) => k.companyId === auth.companyId)).map((k) => ({
    ...k,
    keySha256: undefined,
  }));
  res.json({
    algorithms: {
      passwordHashing: 'Argon2id (m=32768 KiB, t=3, p=1)',
      encryption: 'AES-256-GCM (IV 96-bit, AuthTag 128-bit)',
      tokenAuth: 'JWT HS256 (En memoria JS, sin localStorage)',
      transport: 'TLS 1.3 + HSTS',
      licenseBinding: 'Cliente + RFC + Licencia + Usuario (Sin Hardware ID)',
    },
    sessions,
    apiKeys,
  });
});

app.post('/api/v1/security/api-keys', authenticateRequest({ permission: 'security:read' }), (req, res) => {
  const auth = req.scpAuth!;
  if (!isGlobalAdmin(auth) && !isMasterAdmin(auth)) {
    res.status(403).json({ error: 'Acceso exclusivo del Panel Maestro / Administración Global.' });
    return;
  }
  const kind = req.body?.kind === 'PUBLIC' ? 'PUBLIC' : 'PRIVATE';
  const scopes = Array.isArray(req.body?.scopes) ? req.body.scopes.map(String) : ['cfdi:read', 'lco:read', 'efos:read'];
  const out = createEnterpriseApiKey({
    name: String(req.body?.name || 'Integración ERP'),
    kind,
    companyId: isGlobalAdmin(auth) ? (req.body?.companyId || null) : auth.companyId,
    scopes,
    createdBy: auth.actor,
    ip: getClientIp(req),
  });
  res.json(out);
});

app.delete('/api/v1/security/api-keys/:id', authenticateRequest({ permission: 'security:read' }), (req, res) => {
  const db = loadEnterpriseDb();
  const auth = req.scpAuth!;
  const key = db.apiKeys.find((k) => k.id === req.params.id);
  if (!key) {
    res.status(404).json({ error: 'API Key no encontrada.' });
    return;
  }
  if (!isGlobalAdmin(auth) && key.companyId !== auth.companyId) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  key.active = false;
  saveEnterpriseDb(db);
  res.json({ ok: true });
});

app.post('/api/v1/security/sessions/:jti/revoke', authenticateRequest({ permission: 'security:read' }), (req, res) => {
  const db = loadEnterpriseDb();
  const auth = req.scpAuth!;
  const sess = db.sessions.find((s) => s.jti === req.params.jti);
  if (!sess) {
    res.status(404).json({ error: 'Sesión no encontrada.' });
    return;
  }
  if (!isGlobalAdmin(auth) && sess.companyId !== auth.companyId) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  sess.revoked = true;
  saveEnterpriseDb(db);
  res.json({ ok: true });
});

app.get('/api/v1/support/tickets', authenticateRequest({ permission: 'support:manage' }), (req, res) => {
  const db = loadEnterpriseDb();
  const auth = req.scpAuth!;
  const tickets = isGlobalAdmin(auth)
    ? db.supportTickets
    : db.supportTickets.filter((t) => t.companyId === auth.companyId);
  res.json({ tickets });
});

app.post('/api/v1/support/tickets', authenticateRequest({ permission: 'support:manage' }), (req, res) => {
  const db = loadEnterpriseDb();
  const auth = req.scpAuth!;
  db.counters.ticketSeq += 1;
  const id = `TKT-${new Date().getFullYear()}-${String(db.counters.ticketSeq).padStart(5, '0')}`;
  const now = new Date().toISOString();
  const comp = auth.companyId ? db.companies.find((c) => c.id === auth.companyId) : null;
  const ticket = {
    id,
    companyId: auth.companyId,
    clientId: comp ? comp.clientId : auth.actor,
    subject: String(req.body?.subject || 'Consulta Técnica').trim(),
    category: req.body?.category || 'SOPORTE_GENERAL',
    priority: req.body?.priority || 'MEDIA',
    status: 'ABIERTO' as const,
    createdBy: auth.actor,
    createdAt: now,
    updatedAt: now,
    messages: [
      {
        id: `MSG-${crypto.randomUUID().slice(0, 8)}`,
        author: auth.actor,
        role: auth.role,
        body: String(req.body?.message || '').trim(),
        createdAt: now,
      },
    ],
  };
  db.supportTickets.unshift(ticket);
  saveEnterpriseDb(db);
  appendAuditLog({
    actor: auth.actor,
    role: auth.role,
    companyId: auth.companyId,
    module: 'Soporte',
    action: 'TICKET_CREATED',
    targetId: ticket.id,
    detail: `${ticket.category} · ${ticket.subject}`,
    ip: getClientIp(req),
  });
  res.json({ ticket });
});

app.post('/api/v1/support/tickets/:id/reply', authenticateRequest({ permission: 'support:manage' }), (req, res) => {
  const db = loadEnterpriseDb();
  const auth = req.scpAuth!;
  const ticket = db.supportTickets.find((t) => t.id === req.params.id);
  if (!ticket) {
    res.status(404).json({ error: 'Ticket no encontrado.' });
    return;
  }
  if (!isGlobalAdmin(auth) && ticket.companyId !== auth.companyId) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  const body = String(req.body?.message || '').trim();
  if (!body) {
    res.status(400).json({ error: 'El mensaje de respuesta no puede estar vacío.' });
    return;
  }
  const now = new Date().toISOString();
  ticket.messages.push({
    id: `MSG-${crypto.randomUUID().slice(0, 8)}`,
    author: auth.actor,
    role: auth.role,
    body,
    createdAt: now,
  });
  if (typeof req.body?.status === 'string') {
    const allowed = ['ABIERTO', 'EN_PROCESO', 'RESUELTO', 'CERRADO'];
    if (allowed.includes(req.body.status)) {
      ticket.status = req.body.status as typeof ticket.status;
    }
  } else if (isGlobalAdmin(auth)) {
    ticket.status = 'EN_PROCESO';
  }
  ticket.updatedAt = now;
  saveEnterpriseDb(db);
  res.json({ ticket });
});

app.get('/api/v1/audit', authenticateRequest({ permission: 'audit:read' }), (req, res) => {
  const db = loadEnterpriseDb();
  const auth = req.scpAuth!;
  const logs = isGlobalAdmin(auth)
    ? db.auditLogs
    : db.auditLogs.filter((l) => l.companyId === auth.companyId);
  res.json({ auditLogs: logs.slice(0, 300) });
});

app.post('/api/v1/backups/export', authenticateRequest({ permission: 'backups:manage' }), (req, res) => {
  try {
    const passphrase = typeof req.body?.passphrase === 'string' && req.body.passphrase.trim()
      ? req.body.passphrase.trim()
      : undefined;
    const out = exportEncryptedEnterpriseBackup(passphrase);
    appendAuditLog({
      actor: req.scpAuth!.actor,
      role: req.scpAuth!.role,
      companyId: req.scpAuth!.companyId,
      module: 'Respaldos',
      action: 'ENTERPRISE_BACKUP_EXPORTED',
      targetId: out.fileName,
      detail: `Respaldo AES-256-GCM exportado (SHA-256 ${out.sha256.slice(0, 16)}...).`,
      ip: getClientIp(req),
    });
    res.json(out);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error exportando respaldo cifrado.' });
  }
});

app.post('/api/v1/backups/verify', authenticateRequest({ permission: 'backups:manage' }), (req, res) => {
  try {
    const rawBackup = String(req.body?.rawBackup || '');
    const passphrase = typeof req.body?.passphrase === 'string' && req.body.passphrase.trim()
      ? req.body.passphrase.trim()
      : undefined;
    const snapshot = verifyEncryptedEnterpriseBackup(rawBackup, passphrase);
    res.json({ ok: true, snapshot });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error descifrando respaldo AES-256-GCM.' });
  }
});

app.get('/api/v1/commercial-config', authenticateRequest(), (req, res) => {
  const db = loadEnterpriseDb();
  const isCreator = isMasterAdmin(req.scpAuth!);
  const cfg = isCreator
    ? db.commercialConfig
    : {
        providerLegalName: db.commercialConfig.providerLegalName,
        providerRfc: db.commercialConfig.providerRfc,
        bankName: db.commercialConfig.bankName,
        accountHolder: db.commercialConfig.accountHolder,
        accountNumber: db.commercialConfig.accountNumber,
        clabe: db.commercialConfig.clabe,
        priceBasicoAnual: db.commercialConfig.priceBasicoAnual,
        priceProfesionalAnual: db.commercialConfig.priceProfesionalAnual,
        priceDespachoFullAnual: db.commercialConfig.priceDespachoFullAnual,
        priceEnterpriseAnual: db.commercialConfig.priceEnterpriseAnual,
        salesEmail: db.commercialConfig.salesEmail,
        poSubmissionEmail: db.commercialConfig.poSubmissionEmail || db.commercialConfig.salesEmail,
        paymentReceiptEmail: db.commercialConfig.paymentReceiptEmail || db.commercialConfig.salesEmail,
        salesWhatsapp: db.commercialConfig.salesWhatsapp,
      };
  res.json({ commercialConfig: cfg, plans: COMMERCIAL_PLANS, visualConfig: db.visualConfig });
});

app.put('/api/v1/commercial-config', authenticateRequest({ permission: '*' }), (req, res) => {
  const auth = req.scpAuth!;
  if (!isMasterAdmin(auth)) {
    res.status(403).json({ error: 'La Configuración Comercial Maestra y Bancos es exclusiva del usuario admin_sanchez.' });
    return;
  }
  const db = loadEnterpriseDb();
  const body = req.body ?? {};
  db.commercialConfig = {
    ...db.commercialConfig,
    providerLegalName: String(body.providerLegalName || db.commercialConfig.providerLegalName).trim(),
    providerRfc: String(body.providerRfc || db.commercialConfig.providerRfc).trim().toUpperCase(),
    bankName: String(body.bankName || db.commercialConfig.bankName).trim(),
    accountHolder: String(body.accountHolder || db.commercialConfig.accountHolder).trim(),
    accountNumber: String(body.accountNumber || db.commercialConfig.accountNumber).trim(),
    clabe: String(body.clabe || db.commercialConfig.clabe).trim(),
    priceBasicoAnual: Number(body.priceBasicoAnual ?? db.commercialConfig.priceBasicoAnual) || 3500,
    priceProfesionalAnual: Number(body.priceProfesionalAnual ?? db.commercialConfig.priceProfesionalAnual) || 6500,
    priceDespachoFullAnual: Number(body.priceDespachoFullAnual ?? db.commercialConfig.priceDespachoFullAnual) || 11500,
    priceEnterpriseAnual: Number(body.priceEnterpriseAnual ?? db.commercialConfig.priceEnterpriseAnual) || 24900,
    salesEmail: String(body.salesEmail || db.commercialConfig.salesEmail).trim(),
    poSubmissionEmail: String(body.poSubmissionEmail ?? db.commercialConfig.poSubmissionEmail ?? db.commercialConfig.salesEmail).trim(),
    paymentReceiptEmail: String(body.paymentReceiptEmail ?? db.commercialConfig.paymentReceiptEmail ?? db.commercialConfig.salesEmail).trim(),
    salesWhatsapp: String(body.salesWhatsapp || db.commercialConfig.salesWhatsapp).trim(),
    smtpHost: String(body.smtpHost ?? db.commercialConfig.smtpHost).trim(),
    smtpPort: Number(body.smtpPort ?? db.commercialConfig.smtpPort) || 587,
    smtpUser: String(body.smtpUser ?? db.commercialConfig.smtpUser).trim(),
    smtpWebhookUrl: String(body.smtpWebhookUrl ?? db.commercialConfig.smtpWebhookUrl).trim(),
  };
  db.visualConfig.configRevision = `rev-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  db.visualConfig.updatedAt = new Date().toISOString();
  saveEnterpriseDb(db);
  appendAuditLog({
    actor: req.scpAuth!.actor,
    role: req.scpAuth!.role,
    companyId: null,
    module: 'Panel Maestro',
    action: 'COMMERCIAL_CONFIG_UPDATED',
    targetId: 'commercialConfig',
    detail: 'Parámetros comerciales, bancarios, correos de OC/pagos y notificaciones SMTP actualizados por admin_sanchez.',
    ip: getClientIp(req),
  });
  res.json({ commercialConfig: db.commercialConfig, visualConfig: db.visualConfig });
});

app.get('/api/v1/visual-config', (_req, res) => {
  const db = loadEnterpriseDb();
  res.json({ visualConfig: db.visualConfig });
});

app.put('/api/v1/visual-config', authenticateRequest({ permission: '*' }), (req, res) => {
  const auth = req.scpAuth!;
  if (!isMasterAdmin(auth)) {
    res.status(403).json({ error: 'La personalización visual del sistema es exclusiva del creador admin_sanchez.' });
    return;
  }
  const body = req.body ?? {};
  if (body.logoDataUrl !== undefined && !isSafeLogoDataUrl(body.logoDataUrl)) {
    res.status(400).json({ error: 'Formato o tamaño inválido en logoDataUrl (use PNG/JPG/WebP base64 <= 2 MB).' });
    return;
  }
  const updated = updateVisualConfig(body, auth.actor, getClientIp(req));
  res.json({ ok: true, visualConfig: updated });
});

app.get('/api/v1/my-company/license', authenticateRequest(), (req, res) => {
  const db = loadEnterpriseDb();
  const auth = req.scpAuth!;
  if (isMasterAdmin(auth)) {
    res.json({ licenses: db.licenses.slice(0, 50), portable: null });
    return;
  }
  const comp = auth.companyId ? db.companies.find((c) => c.id === auth.companyId) || null : null;
  const lic = comp
    ? db.licenses.find((l) => l.clientId === comp.clientId && l.status === 'ACTIVA') ||
      db.licenses.find((l) => l.clientId === comp.clientId) ||
      null
    : null;
  res.json({
    company: comp,
    license: lic,
    portable: lic ? buildPortableLicensePayload(lic) : null,
  });
});

// ============================================================================
// PANEL MAESTRO EXCLUSIVO (admin_sanchez) Y PERSONALIZACIÓN ROL CLIENTE
// ============================================================================
app.get('/api/v1/master-panel/overview', authenticateRequest({ permission: '*' }), (req, res) => {
  const auth = req.scpAuth!;
  if (!isMasterAdmin(auth)) {
    res.status(403).json({ error: 'Acceso denegado. El Panel Maestro es exclusivo del usuario admin_sanchez.' });
    return;
  }
  const db = loadEnterpriseDb();
  const activeLicenses = db.licenses.filter((l) => l.status === 'ACTIVA');
  const openTickets = db.supportTickets.filter((t) => t.status === 'ABIERTO' || t.status === 'EN_PROCESO');
  const expiringCerts = db.certificates.filter((c) => {
    const days = Math.ceil((Date.parse(c.validTo) - Date.now()) / (1000 * 3600 * 24));
    return days <= 45;
  });
  res.json({
    masterUser: auth.actor,
    summary: {
      licensesTotal: db.licenses.length,
      licensesActive: activeLicenses.length,
      companiesCount: db.companies.length,
      branchesCount: db.branches.length,
      certificatesCount: db.certificates.length,
      expiringCertsCount: expiringCerts.length,
      purchaseOrdersCount: db.purchaseOrders.length,
      openTicketsCount: openTickets.length,
      activeSessionsCount: db.sessions.filter((s) => !s.revoked).length,
      apiKeysCount: db.apiKeys.filter((k) => k.active).length,
      updateBackupsCount: listUpdateBackups().length,
    },
    commercialConfig: db.commercialConfig,
    visualConfig: db.visualConfig,
    manifest: getLiveUpdateManifest(resolveRequestOrigin(req)),
    updateBackups: listUpdateBackups(),
    updateNotifications: getUpdateNotifications(),
    recentAudit: db.auditLogs.slice(0, 20),
  });
});

app.put('/api/v1/my-company/profile', authenticateRequest({ permission: 'identity:manage' }), (req, res) => {
  const auth = req.scpAuth!;
  const db = loadEnterpriseDb();
  const targetCompanyId = isMasterAdmin(auth) && req.body?.companyId ? String(req.body.companyId) : auth.companyId;
  if (!targetCompanyId) {
    res.status(400).json({ error: 'No hay empresa cliente vinculada a esta sesión.' });
    return;
  }
  const company = db.companies.find((c) => c.id === targetCompanyId);
  if (!company) {
    res.status(404).json({ error: 'Empresa cliente no encontrada.' });
    return;
  }
  const b = req.body ?? {};
  for (const field of ['logoPrimary', 'logoSecondary', 'logoSeal'] as const) {
    if (b[field] !== undefined && !isSafeLogoDataUrl(b[field])) {
      res.status(400).json({ error: `Formato o tamaño inválido en ${field} (use PNG/JPG/WebP base64 <= 2 MB).` });
      return;
    }
  }
  company.branding = {
    commercialName: typeof b.commercialName === 'string' ? b.commercialName.trim().slice(0, 140) : company.branding?.commercialName,
    consultantName: typeof b.consultantName === 'string' ? b.consultantName.trim().slice(0, 120) : company.branding?.consultantName,
    consultantTitle: typeof b.consultantTitle === 'string' ? b.consultantTitle.trim().slice(0, 120) : company.branding?.consultantTitle,
    contadorNombre: typeof b.contadorNombre === 'string' ? b.contadorNombre.trim().slice(0, 120) : company.branding?.contadorNombre,
    contadorCedula: typeof b.contadorCedula === 'string' ? b.contadorCedula.trim().slice(0, 40) : company.branding?.contadorCedula,
    contadorAcreditacion: typeof b.contadorAcreditacion === 'string' ? b.contadorAcreditacion.trim().slice(0, 80) : company.branding?.contadorAcreditacion,
    logoPrimary: typeof b.logoPrimary === 'string' ? b.logoPrimary : company.branding?.logoPrimary,
    logoSecondary: typeof b.logoSecondary === 'string' ? b.logoSecondary : company.branding?.logoSecondary,
    logoSeal: typeof b.logoSeal === 'string' ? b.logoSeal : company.branding?.logoSeal,
    updatedAt: new Date().toISOString(),
  };
  saveEnterpriseDb(db);
  appendAuditLog({
    actor: auth.actor,
    role: auth.role,
    companyId: company.id,
    module: 'Identidad',
    action: 'COMPANY_BRANDING_UPDATED',
    targetId: company.clientId,
    detail: `Personalización de despacho y logos actualizada para ${company.clientId}.`,
    ip: getClientIp(req),
  });
  res.json({ company });
});

// ============================================================================
// GESTOR AUTOMÁTICO JAVA, DEPENDENCIAS WINDOWS, INSTALADORES Y ACTUALIZACIONES
// ============================================================================
app.get('/api/v1/java/status', authenticateRequest(), async (_req, res) => {
  try {
    const status = await detectJavaRuntime();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Error inspeccionando runtime Java.' });
  }
});

app.post('/api/v1/java/action', authenticateRequest(), async (req, res) => {
  const auth = req.scpAuth!;
  const rawAction = String(req.body?.action || '').trim().toLowerCase();
  if (!['detect', 'install', 'repair', 'update', 'sync'].includes(rawAction)) {
    res.status(400).json({ error: 'Acción Java inválida (use detect, install, repair, update o sync).' });
    return;
  }
  if (['install', 'repair', 'update'].includes(rawAction) && !isMasterAdmin(auth) && !isGlobalAdmin(auth)) {
    res.status(403).json({ error: 'Solo el Panel Maestro o Administración del servidor puede instalar/reparar/actualizar el runtime Java del host.' });
    return;
  }
  try {
    const result = await runJavaManagerAction(rawAction as 'detect' | 'install' | 'repair' | 'update' | 'sync');
    appendAuditLog({
      actor: auth.actor,
      role: auth.role,
      companyId: auth.companyId,
      module: 'Gestor Java',
      action: `JAVA_${rawAction.toUpperCase()}`,
      targetId: result.status.version || 'JVM',
      detail: result.message,
      ip: getClientIp(req),
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error ejecutando operación Java.' });
  }
});

app.get('/api/v1/dependencies/status', authenticateRequest(), async (_req, res) => {
  try {
    const data = await inspectAutomaticDependencies();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Error validando dependencias del sistema.' });
  }
});

app.get('/api/v1/installers/catalog', authenticateRequest(), (req, res) => {
  const clientOnly = !isMasterAdmin(req.scpAuth!);
  res.json({
    clientOnly,
    installers: getFilteredWindowsInstallersCatalog(clientOnly),
    signingPolicy: {
      algorithm: 'Authenticode SHA-256 + RFC3161 Timestamp',
      certificateEnvVar: 'CSC_LINK',
      scriptPath: 'build/sign-windows.ps1 (integrado)',
    },
    nsisScriptPath: 'build/installer.nsh (integrado)',
    dependencyScriptPath: 'build/check-windows-deps.ps1 (integrado)',
  });
});

app.get('/api/v1/updates/backups', authenticateRequest(), (req, res) => {
  res.json({
    manifest: getLiveUpdateManifest(resolveRequestOrigin(req)),
    backups: listUpdateBackups(),
    notifications: getUpdateNotifications(),
  });
});

app.post('/api/v1/updates/publish', authenticateRequest({ permission: '*' }), async (req, res) => {
  const auth = req.scpAuth!;
  if (!isMasterAdmin(auth)) {
    res.status(403).json({ error: 'Solo admin_sanchez puede publicar actualizaciones centralizadas.' });
    return;
  }
  try {
    const body = (req.body ?? {}) as {
      version?: string;
      changelog?: string;
      updateType?: UpdateType;
      forceUpdate?: boolean;
      notifyEmail?: boolean;
    };
    const manifest = publishCreatorRelease({
      version: body.version,
      changelog: body.changelog,
      updateType: body.updateType,
      forceUpdate: body.forceUpdate || body.updateType === 'OBLIGATORIA',
      aiStudioProdUrl: resolveRequestOrigin(req),
    });
    const db = loadEnterpriseDb();
    const recipients = Array.from(new Set(db.companies.map((c) => c.email).filter(Boolean)));
    const notification = await dispatchUpdateNotifications({
      manifest,
      recipients,
      webhookUrl: db.commercialConfig.smtpWebhookUrl,
    });
    appendAuditLog({
      actor: auth.actor,
      role: auth.role,
      companyId: null,
      module: 'Actualizaciones',
      action: 'CENTRAL_UPDATE_PUBLISHED',
      targetId: `v${manifest.version}`,
      detail: `Publicación ${manifest.updateType} v${manifest.version} con respaldo automático previo y aviso Web/Escritorio/Correo.`,
      ip: getClientIp(req),
    });
    res.json({ ok: true, manifest, notification, backups: listUpdateBackups() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error publicando actualización centralizada.' });
  }
});

app.post('/api/v1/updates/backup', authenticateRequest({ permission: '*' }), (req, res) => {
  if (!isMasterAdmin(req.scpAuth!)) {
    res.status(403).json({ error: 'Solo admin_sanchez puede crear respaldos de versión.' });
    return;
  }
  try {
    const entry = createPreUpdateBackup(String(req.body?.reason || 'Respaldo manual previo a actualización'));
    res.json({ ok: true, backup: entry, backups: listUpdateBackups() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error creando respaldo pre-actualización.' });
  }
});

app.post('/api/v1/updates/restore', authenticateRequest({ permission: '*' }), (req, res) => {
  const auth = req.scpAuth!;
  if (!isMasterAdmin(auth)) {
    res.status(403).json({ error: 'Solo admin_sanchez puede restaurar versiones anteriores.' });
    return;
  }
  try {
    const result = restoreUpdateBackup(String(req.body?.backupId || ''));
    appendAuditLog({
      actor: auth.actor,
      role: auth.role,
      companyId: null,
      module: 'Actualizaciones',
      action: 'CENTRAL_UPDATE_RESTORED',
      targetId: result.id,
      detail: `Restauración automática/manual de versión v${result.version}.`,
      ip: getClientIp(req),
    });
    res.json({ ok: true, result, manifest: getLiveUpdateManifest(resolveRequestOrigin(req)) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error restaurando respaldo.' });
  }
});

// ============================================================================
// 15 ENTREGABLES OBLIGATORIOS DE ARQUITECTURA, FLUJOS Y ROADMAP
// ============================================================================
app.get('/api/v1/deliverables', authenticateRequest(), (_req, res) => {
  res.json({
    product: 'SCP ENTERPRISE SaaS',
    owner: 'SANCHEZ CONSULTING AND PROJECTIONS S.A.S. DE C.V.',
    count: 15,
    deliverables: getAllDeliverables(),
    fullMarkdown: buildFullDeliverablesMarkdown(),
  });
});

// ============================================================================
// SAT Descarga Masiva CFDI & Verificación de Estatus (SOAP + e.firma)
// ============================================================================
app.use('/api/sat', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.get('/api/sat/health', async (_req, res) => {
  try {
    const status = await checkSatConnectivity();
    res.json(status);
  } catch (err: unknown) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Error al verificar conectividad con el SAT.',
    });
  }
});

app.post('/api/sat/autenticar', async (req, res) => {
  try {
    const { cerBase64, keyBase64, password } = req.body ?? {};
    if (typeof cerBase64 !== 'string' || typeof keyBase64 !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Se requieren cerBase64, keyBase64 y password.' });
      return;
    }
    const result = await authenticateSatWs(cerBase64, keyBase64, password);
    res.json(result);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error al autenticar con el SAT.' });
  }
});

app.post('/api/sat/solicitar', async (req, res) => {
  try {
    const {
      cerBase64,
      keyBase64,
      password,
      token,
      direction,
      fechaInicial,
      fechaFinal,
      rfcSolicitante,
      estadoComprobante,
    } = req.body ?? {};
    if (!cerBase64 || !keyBase64 || !password || !token || !fechaInicial || !fechaFinal) {
      res.status(400).json({ error: 'Faltan parámetros requeridos para solicitar descarga al SAT.' });
      return;
    }
    const dir = direction === 'RECIBIDOS' ? 'RECIBIDOS' : 'EMITIDOS';
    const result = await requestSatDownload({
      cerBase64,
      keyBase64,
      password,
      token,
      direction: dir,
      fechaInicial: String(fechaInicial),
      fechaFinal: String(fechaFinal),
      rfcSolicitante: typeof rfcSolicitante === 'string' ? rfcSolicitante : undefined,
      estadoComprobante:
        estadoComprobante === 'Vigente' || estadoComprobante === 'Cancelado' || estadoComprobante === 'Todos'
          ? estadoComprobante
          : undefined,
    });
    res.json(result);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error al solicitar descarga al SAT.' });
  }
});

app.post('/api/sat/verificar', async (req, res) => {
  try {
    const { cerBase64, keyBase64, password, token, idSolicitud, rfcSolicitante } = req.body ?? {};
    if (!cerBase64 || !keyBase64 || !password || !token || !idSolicitud) {
      res.status(400).json({ error: 'Faltan parámetros para verificar solicitud SAT.' });
      return;
    }
    const result = await verifySatDownload({
      cerBase64,
      keyBase64,
      password,
      token,
      idSolicitud: String(idSolicitud),
      rfcSolicitante: typeof rfcSolicitante === 'string' ? rfcSolicitante : undefined,
    });
    res.json(result);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error al verificar solicitud SAT.' });
  }
});

app.post('/api/sat/descargar', async (req, res) => {
  try {
    const { cerBase64, keyBase64, password, token, idPaquete, rfcSolicitante } = req.body ?? {};
    if (!cerBase64 || !keyBase64 || !password || !token || !idPaquete) {
      res.status(400).json({ error: 'Faltan parámetros para descargar paquete SAT.' });
      return;
    }
    const result = await downloadSatPackage({
      cerBase64,
      keyBase64,
      password,
      token,
      idPaquete: String(idPaquete),
      rfcSolicitante: typeof rfcSolicitante === 'string' ? rfcSolicitante : undefined,
    });
    res.json(result);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error al descargar paquete SAT.' });
  }
});

app.post('/api/sat/consulta-estatus', async (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) {
      res.status(400).json({ error: 'Se requiere un arreglo items con los CFDI a consultar.' });
      return;
    }
    const limited = items.slice(0, 60);
    const results: Array<{
      uuid: string;
      estado: string;
      codigoEstatus: string;
      esCancelable: string;
      estatusCancelacion: string;
      error?: string;
    }> = [];
    const batchSize = 5;
    for (let i = 0; i < limited.length; i += batchSize) {
      const chunk = limited.slice(i, i + batchSize);
      const settled = await Promise.all(
        chunk.map(async (item: { uuid?: string; rfcEmisor?: string; rfcReceptor?: string; total?: number | string }) => {
          const uuid = String(item?.uuid || '');
          try {
            return await querySatCfdiStatus({
              uuid,
              rfcEmisor: String(item?.rfcEmisor || ''),
              rfcReceptor: String(item?.rfcReceptor || ''),
              total: item?.total ?? 0,
            });
          } catch (err: unknown) {
            return {
              uuid,
              estado: 'Error',
              codigoEstatus: '',
              esCancelable: '',
              estatusCancelacion: '',
              error: err instanceof Error ? err.message : 'Error de consulta SAT',
            };
          }
        })
      );
      results.push(...settled);
    }
    res.json({ results });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error al consultar estatus en SAT.' });
  }
});

// ============================================================================
// Actualizaciones OTA en Vivo y Paquetes Descargables (Windows 32/64 bits)
// ============================================================================
app.use(['/api/updates/manifest', '/api/updates/version', '/api/updates/bundle', '/api/packages/catalog', '/latest.json', '/version.json'], (_req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 'no-store');
  next();
});

app.get(['/api/updates/manifest', '/api/updates/version', '/latest.json', '/version.json'], (req, res) => {
  try {
    const manifest = getLiveUpdateManifest(resolveRequestOrigin(req));
    res.json(manifest);
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Error generando manifiesto OTA.' });
  }
});

app.get('/api/updates/bundle', (req, res) => {
  try {
    const bundle = getLiveUpdateBundle(resolveRequestOrigin(req));
    if (req.query.format === 'html') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('X-App-Sha256', bundle.sha256);
      res.setHeader('X-App-Version', bundle.version);
      res.send(bundle.html);
      return;
    }
    res.json(bundle);
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Error generando paquete OTA.' });
  }
});

app.get('/api/updates/auth/status', (_req, res) => {
  res.json(getCreatorAuthStatus());
});

app.post('/api/updates/auth/claim', (req, res) => {
  try {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const result = claimCreatorPasscode(passcode);
    res.json(result);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Error al registrar clave del Creador.';
    res.status(msg.includes('ya fue') || msg.includes('ya está') ? 409 : 400).json({ error: msg });
  }
});

app.post('/api/updates/auth/login', (req, res) => {
  try {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const result = loginCreatorPasscode(passcode);
    res.json(result);
  } catch (err: unknown) {
    res.status(401).json({ error: err instanceof Error ? err.message : 'Acceso no autorizado.' });
  }
});

app.post('/api/updates/publish', (req, res) => {
  if (!verifyCreatorBearerToken(req.headers.authorization)) {
    res.status(401).json({ error: 'Se requiere sesión válida de Creador para publicar cambios OTA.' });
    return;
  }
  try {
    const body = (req.body ?? {}) as {
      version?: string;
      changelog?: string;
      aiStudioProdUrl?: string;
      aiStudioDevUrl?: string;
      forceUpdate?: boolean;
    };
    const manifest = publishCreatorRelease(body);
    res.json({ ok: true, manifest });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error al publicar versión OTA.' });
  }
});

app.get('/api/packages/catalog', (req, res) => {
  try {
    const manifest = getLiveUpdateManifest(resolveRequestOrigin(req));
    const clientOnly = isClientRestrictedContext(req);
    res.json({
      clientOnly,
      manifest,
      packages: getFilteredPackageCatalog(clientOnly),
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Error consultando catálogo.' });
  }
});

app.get('/api/packages/download/:packageId', async (req, res) => {
  const rawId = String(req.params.packageId || '');
  if (!Object.prototype.hasOwnProperty.call(PACKAGE_CATALOG, rawId)) {
    res.status(404).json({ error: 'Paquete descargable no encontrado.' });
    return;
  }
  const clientOnly = isClientRestrictedContext(req);
  if (clientOnly && !CLIENT_ALLOWED_PACKAGE_IDS.has(rawId as PackageTargetId)) {
    res.status(403).json({
      error: 'El perfil Cliente solo puede descargar los instaladores Windows Cliente de 64 bits y 32 bits.',
    });
    return;
  }
  try {
    const customUrl = typeof req.query.serverUrl === 'string' ? req.query.serverUrl : undefined;
    const { fileName, buffer } = await generateDownloadablePackageBuffer(rawId as PackageTargetId, customUrl);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudo empaquetar el archivo.' });
  }
});

async function startServer() {
  try {
    syncWwwIndexHtml();
    syncStaticManifestFiles();
  } catch (err) {
    console.warn('No se pudo sincronizar www/index.html o manifiestos al iniciar:', err);
  }
  try {
    await ensureEnvAdminSanchezBootstrap();
    writeDeliverablesDocumentationFile();
  } catch (err) {
    console.warn('Advertencia al inicializar documentación o admin_sanchez:', err);
  }
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SCP ENTERPRISE SaaS server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
