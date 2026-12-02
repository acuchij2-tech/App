import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import forge from 'node-forge';
import JSZip from 'jszip';

export type SatCertKind = 'EFIRMA' | 'CSD' | 'INDETERMINADO';

export interface InspectedSatCertificate {
  kind: SatCertKind;
  rfc: string;
  curp: string;
  commonName: string;
  organization: string;
  organizationalUnit: string;
  serialNumberSat: string;
  serialDecimal: string;
  issuerName: string;
  validFrom: string;
  validTo: string;
  daysRemaining: number;
  status: 'VIGENTE' | 'POR_VENCER' | 'VENCIDO';
  keyMatched: boolean | null;
  isDemoCert: boolean;
  keyUsageFlags: string[];
  fingerprintSha256: string;
}

export interface LcoEntry {
  rfc: string;
  noCertificado: string;
  validezObligaciones: string;
  estatusCertificado: string;
  fechaInicio: string;
  fechaFinal: string;
}

export interface EfosRecord {
  no: string;
  rfc: string;
  contribuyente: string;
  situacion: 'Definitivo' | 'Presunto' | 'Desvirtuado' | 'Sentencia Favorable' | string;
  numeroOficioPresuntos: string;
  publicacionSatPresuntos: string;
  publicacionDofPresuntos: string;
  numeroOficioDesvirtuados: string;
  publicacionSatDesvirtuados: string;
  numeroOficioDefinitivos: string;
  publicacionSatDefinitivos: string;
  publicacionDofDefinitivos: string;
  sentenciaFavorable: string;
}

export interface XmlValidationIssue {
  severity: 'CRITICA' | 'ADVERTENCIA';
  code: string;
  message: string;
}

export interface ParsedCfdiValidation {
  fileName: string;
  valid: boolean;
  version: string;
  uuid: string;
  serie: string;
  folio: string;
  fecha: string;
  tipoComprobante: string;
  metodoPago: string;
  formaPago: string;
  usoCfdi: string;
  moneda: string;
  tipoCambio: number;
  rfcEmisor: string;
  nombreEmisor: string;
  regimenEmisor: string;
  rfcReceptor: string;
  nombreReceptor: string;
  regimenReceptor: string;
  domicilioFiscalReceptor: string;
  noCertificado: string;
  noCertificadoSat: string;
  subtotal: number;
  descuento: number;
  traslados: number;
  retenciones: number;
  total: number;
  issues: XmlValidationIssue[];
}

export interface FiscalRiskFinding {
  id: string;
  severity: 'CRITICA' | 'ALTA' | 'MEDIA' | 'BAJA';
  category: 'EFOS_69B' | 'LCO_CSD' | 'CFDI_CANCELADO' | 'PUE_PPD' | 'CERTIFICADO';
  rfcRelacionado: string;
  nombreRelacionado: string;
  uuid: string;
  montoExpuestoMxn: number;
  fundamento: string;
  descripcion: string;
  recomendacion: string;
}

function stripPemB64(input: string): string {
  return String(input || '')
    .replace(/-----BEGIN[^-]+-----/g, '')
    .replace(/-----END[^-]+-----/g, '')
    .replace(/\s+/g, '');
}

function decodeForgeValue(val: unknown, tag?: number): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed) return '';
  if (tag === forge.asn1.Type.UTF8 || /[\u0080-\u00ff]/.test(trimmed)) {
    try {
      return forge.util.decodeUtf8(trimmed);
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

function readAttr(attrs: forge.pki.CertificateField[], keys: string[]): string {
  for (const a of attrs) {
    const t = String(a.type || '');
    const sn = String(a.shortName || '');
    const nm = String(a.name || '');
    if (keys.includes(t) || keys.includes(sn) || keys.includes(nm)) {
      if (typeof a.value === 'string') return decodeForgeValue(a.value, a.valueTagClass);
    }
  }
  return '';
}

function hexToSatSerial(hex: string): string {
  const clean = String(hex || '').replace(/[^0-9a-fA-F]/g, '');
  if (clean.length % 2 !== 0 || clean.length < 16) return clean.toUpperCase();
  let ascii = '';
  for (let i = 0; i < clean.length; i += 2) {
    const code = parseInt(clean.slice(i, i + 2), i + 2 > clean.length ? 16 : 16);
    if (code >= 48 && code <= 57) ascii += String.fromCharCode(code);
    else return clean.toUpperCase();
  }
  return ascii || clean.toUpperCase();
}

function decryptKeyPairCheck(certPem: string, keyBase64: string, password: string): boolean {
  const keyRaw = Buffer.from(stripPemB64(keyBase64), 'base64');
  const probe = keyRaw.subarray(0, 64).toString('utf8');
  const isPem = probe.includes('-----BEGIN');
  let privateKeyPem = '';

  try {
    if (isPem) {
      const p = forge.pki.decryptRsaPrivateKey(keyRaw.toString('utf8'), password);
      if (p) privateKeyPem = forge.pki.privateKeyToPem(p);
    } else {
      const keyAsn1 = forge.asn1.fromDer(forge.util.createBuffer(keyRaw.toString('binary'), 'raw'));
      const dec = forge.pki.decryptPrivateKeyInfo(keyAsn1, password);
      if (dec) {
        const p = forge.pki.privateKeyFromAsn1(dec) as forge.pki.rsa.PrivateKey;
        privateKeyPem = forge.pki.privateKeyToPem(p);
      }
    }
  } catch {
    // Fallback to OpenSSL native crypto
  }

  if (!privateKeyPem) {
    const attempts = isPem
      ? [() => crypto.createPrivateKey({ key: keyRaw, format: 'pem', passphrase: password })]
      : [
          () => crypto.createPrivateKey({ key: keyRaw, format: 'der', type: 'pkcs8', passphrase: password }),
          () => crypto.createPrivateKey({ key: keyRaw, format: 'der', type: 'pkcs1', passphrase: password }),
        ];
    for (const fn of attempts) {
      try {
        privateKeyPem = fn().export({ type: 'pkcs8', format: 'pem' }).toString();
        break;
      } catch {
        // continue
      }
    }
  }

  if (!privateKeyPem) {
    throw new Error('Contraseña incorrecta o archivo .key PKCS#8 inválido.');
  }

  const signer = crypto.createSign('RSA-SHA256');
  signer.update('SCP_SAT_KEY_VERIFY', 'utf8');
  const sig = signer.sign(privateKeyPem);
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update('SCP_SAT_KEY_VERIFY', 'utf8');
  if (!verifier.verify(certPem, sig)) {
    throw new Error('La llave privada (.key) no corresponde criptográficamente al certificado (.cer).');
  }
  return true;
}

export function inspectSatCertificate(params: {
  cerBase64: string;
  keyBase64?: string;
  password?: string;
  expectedKind?: SatCertKind;
}): InspectedSatCertificate {
  const trimmed = String(params.cerBase64 || '').trim();
  if (!trimmed) throw new Error('Archivo .cer requerido.');

  let cert: forge.pki.Certificate;
  let derBytes: Buffer;
  try {
    if (trimmed.includes('-----BEGIN CERTIFICATE-----')) {
      cert = forge.pki.certificateFromPem(trimmed);
      derBytes = Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes(), 'binary');
    } else {
      const rawBuf = Buffer.from(stripPemB64(trimmed), 'base64');
      if (rawBuf.subarray(0, 40).toString('utf8').includes('-----BEGIN CERTIFICATE-----')) {
        cert = forge.pki.certificateFromPem(rawBuf.toString('utf8'));
        derBytes = Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes(), 'binary');
      } else {
        derBytes = rawBuf;
        const asn1 = forge.asn1.fromDer(forge.util.createBuffer(rawBuf.toString('binary'), 'raw'));
        cert = forge.pki.certificateFromAsn1(asn1);
      }
    }
  } catch {
    throw new Error('No se pudo analizar el certificado .cer como archivo X.509 válido del SAT.');
  }

  const issuerCn = readAttr(cert.issuer.attributes, ['commonName', 'CN']);
  const isDemoCert = issuerCn === 'AC SAT Prueba Local';
  if (isDemoCert) {
    throw new Error('Se rechazó el certificado de prueba local ("AC SAT Prueba Local"). Utilice únicamente certificados oficiales emitidos por el SAT.');
  }

  const rfcRaw = readAttr(cert.subject.attributes, ['2.5.4.45', 'x500UniqueIdentifier']);
  const curpRaw = readAttr(cert.subject.attributes, ['serialNumber', '2.5.4.5']);
  const commonName = readAttr(cert.subject.attributes, ['commonName', 'CN']) || 'CONTRIBUYENTE';
  const organization = readAttr(cert.subject.attributes, ['organizationName', 'O']);
  const organizationalUnit = readAttr(cert.subject.attributes, ['organizationalUnitName', 'OU']);

  const rfcMatch = (rfcRaw || commonName).toUpperCase().match(/[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}/);
  const rfc = rfcMatch ? rfcMatch[0] : (rfcRaw || '').split('/')[0].trim().toUpperCase();
  const curpMatch = curpRaw.toUpperCase().match(/[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d/);
  const curp = curpMatch ? curpMatch[0] : curpRaw.split('/')[0].trim().toUpperCase();

  const keyUsageExt = cert.getExtension('keyUsage') as Record<string, unknown> | null;
  const keyUsageFlags: string[] = [];
  if (keyUsageExt) {
    for (const flag of ['digitalSignature', 'nonRepudiation', 'keyEncipherment', 'dataEncipherment', 'keyAgreement']) {
      if (keyUsageExt[flag] === true) keyUsageFlags.push(flag);
    }
  }

  // En certificados SAT México:
  // - CSD suele incluir OU (sucursal/matriz) o solo digitalSignature/nonRepudiation sin keyAgreement, y no tiene CURP/keyEncipherment como e.firma.
  // - e.Firma suele incluir keyEncipherment/dataEncipherment o keyAgreement para autenticación FIEL/SOAP.
  let detectedKind: SatCertKind = 'INDETERMINADO';
  const hasKeyEncOrAgree = Boolean(keyUsageExt?.keyEncipherment || keyUsageExt?.keyAgreement || keyUsageExt?.dataEncipherment);
  if (/csd|sello\s+digital/i.test(organizationalUnit)) {
    detectedKind = 'CSD';
  } else if (hasKeyEncOrAgree) {
    detectedKind = 'EFIRMA';
  } else if (organizationalUnit && !curp) {
    detectedKind = 'CSD';
  } else if (keyUsageFlags.includes('digitalSignature') && keyUsageFlags.includes('nonRepudiation')) {
    detectedKind = params.expectedKind || (organizationalUnit ? 'CSD' : 'EFIRMA');
  } else if (params.expectedKind) {
    detectedKind = params.expectedKind;
  }

  const validFrom = cert.validity.notBefore.toISOString();
  const validTo = cert.validity.notAfter.toISOString();
  const daysRemaining = Math.ceil((cert.validity.notAfter.getTime() - Date.now()) / (1000 * 3600 * 24));
  const status: 'VIGENTE' | 'POR_VENCER' | 'VENCIDO' =
    daysRemaining < 0 ? 'VENCIDO' : daysRemaining <= 45 ? 'POR_VENCER' : 'VIGENTE';

  let keyMatched: boolean | null = null;
  if (params.keyBase64 && params.password) {
    const certPem = forge.pki.certificateToPem(cert);
    keyMatched = decryptKeyPairCheck(certPem, params.keyBase64, params.password);
  }

  const serialHex = String(cert.serialNumber || '').replace(/[^0-9a-fA-F]/g, '');
  const serialDecimal = serialHex ? BigInt('0x' + serialHex).toString(10) : '0';
  const fingerprintSha256 = crypto.createHash('sha256').update(derBytes).digest('hex').toUpperCase();

  return {
    kind: detectedKind,
    rfc,
    curp,
    commonName,
    organization,
    organizationalUnit,
    serialNumberSat: hexToSatSerial(cert.serialNumber),
    serialDecimal,
    issuerName: cert.issuer.attributes
      .slice()
      .reverse()
      .map((a) => `${a.shortName || a.type}=${decodeForgeValue(a.value, a.valueTagClass)}`)
      .join(', '),
    validFrom,
    validTo,
    daysRemaining,
    status,
    keyMatched,
    isDemoCert,
    keyUsageFlags,
    fingerprintSha256,
  };
}

// ============================================================================
// Validador Real de CFDI 4.0 / 3.3 (Anexo 20 SAT)
// ============================================================================
function unescapeXml(val: string): string {
  return String(val || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function getTagAttrs(tagText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const rx = /([A-Za-z0-9_:-]+)\s*=\s*"([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(tagText)) !== null) {
    attrs[m[1]] = unescapeXml(m[2]);
  }
  return attrs;
}

function findFirstOpenTag(xml: string, localName: string): Record<string, string> | null {
  const rx = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${localName}\\b([^>]*)>`, 'i');
  const m = xml.match(rx);
  if (!m) return null;
  return getTagAttrs(m[1]);
}

export function validateCfdiXml(xmlText: string, fileName = 'cfdi.xml'): ParsedCfdiValidation {
  const xml = String(xmlText || '').trim();
  const issues: XmlValidationIssue[] = [];
  if (!xml || !xml.includes('<')) {
    throw new Error(`El archivo "${fileName}" no contiene XML válido.`);
  }

  const comp = findFirstOpenTag(xml, 'Comprobante');
  if (!comp) {
    throw new Error(`El archivo "${fileName}" no contiene nodo cfdi:Comprobante.`);
  }
  const emisor = findFirstOpenTag(xml, 'Emisor') || {};
  const receptor = findFirstOpenTag(xml, 'Receptor') || {};
  const tfd = findFirstOpenTag(xml, 'TimbreFiscalDigital') || {};

  const version = comp.Version || comp.version || '';
  const uuid = (tfd.UUID || '').toUpperCase().trim();
  const serie = comp.Serie || comp.serie || '';
  const folio = comp.Folio || comp.folio || '';
  const fecha = comp.Fecha || comp.fecha || '';
  const tipoComprobante = (comp.TipoDeComprobante || comp.tipoDeComprobante || 'I').toUpperCase();
  const metodoPago = (comp.MetodoPago || comp.metodoPago || '').toUpperCase();
  const formaPago = (comp.FormaPago || comp.formaPago || '').trim();
  const usoCfdi = (receptor.UsoCFDI || receptor.usoCFDI || '').toUpperCase();
  const moneda = (comp.Moneda || 'MXN').toUpperCase();
  const tipoCambio = Number(comp.TipoCambio || 1) || 1;
  const rfcEmisor = (emisor.Rfc || emisor.rfc || '').toUpperCase().trim();
  const nombreEmisor = emisor.Nombre || emisor.nombre || '';
  const regimenEmisor = emisor.RegimenFiscal || '';
  const rfcReceptor = (receptor.Rfc || receptor.rfc || '').toUpperCase().trim();
  const nombreReceptor = receptor.Nombre || receptor.nombre || '';
  const regimenReceptor = receptor.RegimenFiscalReceptor || '';
  const domicilioFiscalReceptor = receptor.DomicilioFiscalReceptor || '';
  const noCertificado = (comp.NoCertificado || comp.noCertificado || '').trim();
  const noCertificadoSat = (tfd.NoCertificadoSAT || '').trim();

  const subtotal = Number(comp.SubTotal || comp.subTotal || 0) || 0;
  const descuento = Number(comp.Descuento || comp.descuento || 0) || 0;
  const total = Number(comp.Total || comp.total || 0) || 0;

  let traslados = 0;
  let retenciones = 0;
  const impTopMatch = xml.match(/<(?:cfdi:)?Impuestos\b([^>]*)>(?:[\s\S]*?)<\/(?:cfdi:)?Impuestos>\s*(?:<(?:cfdi:)?Complemento|<\/(?:cfdi:)?Comprobante)/i);
  if (impTopMatch) {
    const impAttrs = getTagAttrs(impTopMatch[1]);
    traslados = Number(impAttrs.TotalImpuestosTrasladados || 0) || 0;
    retenciones = Number(impAttrs.TotalImpuestosRetenidos || 0) || 0;
  }

  const rfcRx = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;
  const uuidRx = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;

  if (version !== '4.0' && version !== '3.3') {
    issues.push({ severity: 'CRITICA', code: 'CFDI_VERSION', message: `Versión CFDI no estándar ("${version || 'vacía'}"). Anexo 20 exige 4.0.` });
  }
  if (!uuidRx.test(uuid)) {
    issues.push({ severity: 'CRITICA', code: 'TFD_UUID', message: 'TimbreFiscalDigital ausente o UUID inválido.' });
  }
  if (!rfcRx.test(rfcEmisor)) {
    issues.push({ severity: 'CRITICA', code: 'RFC_EMISOR', message: `RFC Emisor inválido: "${rfcEmisor || 'vacío'}".` });
  }
  if (!rfcRx.test(rfcReceptor)) {
    issues.push({ severity: 'CRITICA', code: 'RFC_RECEPTOR', message: `RFC Receptor inválido: "${rfcReceptor || 'vacío'}".` });
  }
  if (version === '4.0') {
    if (!regimenReceptor) issues.push({ severity: 'CRITICA', code: 'CFDI40_REGIMEN_REC', message: 'CFDI 4.0 requiere RegimenFiscalReceptor.' });
    if (!domicilioFiscalReceptor || !/^\d{5}$/.test(domicilioFiscalReceptor)) {
      issues.push({ severity: 'CRITICA', code: 'CFDI40_CP_REC', message: 'CFDI 4.0 requiere DomicilioFiscalReceptor (CP de 5 dígitos).' });
    }
    if (!usoCfdi) issues.push({ severity: 'ADVERTENCIA', code: 'CFDI40_USO', message: 'UsoCFDI faltante en nodo Receptor.' });
  }
  if (tipoComprobante === 'I' || tipoComprobante === 'E') {
    if (metodoPago === 'PPD' && formaPago !== '99') {
      issues.push({ severity: 'CRITICA', code: 'PPD_FORMA99', message: `MetodoPago=PPD exige FormaPago="99" (Por definir), pero tiene "${formaPago}".` });
    }
    if (metodoPago === 'PUE' && formaPago === '99') {
      issues.push({ severity: 'CRITICA', code: 'PUE_FORMA99', message: 'MetodoPago=PUE no puede utilizar FormaPago="99" (regla SAT).' });
    }
  }
  if (!noCertificado || !/^\d{20}$/.test(noCertificado)) {
    issues.push({ severity: 'ADVERTENCIA', code: 'NO_CERT', message: `NoCertificado emisor no tiene formato SAT de 20 dígitos ("${noCertificado}").` });
  }
  if (tipoComprobante !== 'P' && tipoComprobante !== 'T') {
    const expectedTotal = Math.round((subtotal - descuento + traslados - retenciones) * 100) / 100;
    if (Math.abs(expectedTotal - total) > 1.0) {
      issues.push({
        severity: 'CRITICA',
        code: 'CUADRE_TOTAL',
        message: `Diferencia aritmética: SubTotal(${subtotal.toFixed(2)}) - Desc(${descuento.toFixed(2)}) + Tras(${traslados.toFixed(2)}) - Ret(${retenciones.toFixed(2)}) = ${expectedTotal.toFixed(2)} vs Total XML ${total.toFixed(2)}.`,
      });
    }
  }

  return {
    fileName,
    valid: !issues.some((i) => i.severity === 'CRITICA'),
    version,
    uuid,
    serie,
    folio,
    fecha,
    tipoComprobante,
    metodoPago,
    formaPago,
    usoCfdi,
    moneda,
    tipoCambio,
    rfcEmisor,
    nombreEmisor,
    regimenEmisor,
    rfcReceptor,
    nombreReceptor,
    regimenReceptor,
    domicilioFiscalReceptor,
    noCertificado,
    noCertificadoSat,
    subtotal,
    descuento,
    traslados,
    retenciones,
    total,
    issues,
  };
}

// ============================================================================
// HTTP Helper seguro para catálogos oficiales SAT (LCO y Art. 69-B)
// ============================================================================
function isAllowedSatCatalogUrl(urlStr: string): URL {
  const parsed = new URL(urlStr.trim());
  const h = parsed.hostname.toLowerCase();
  if (!h.endsWith('.sat.gob.mx') && h !== 'sat.gob.mx') {
    throw new Error('Solo se permiten descargas oficiales desde dominios *.sat.gob.mx.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Protocolo inválido para URL SAT.');
  }
  return parsed;
}

function downloadSatResource(urlStr: string, redirectsLeft = 3): Promise<{ buffer: Buffer; contentType: string; finalUrl: string }> {
  return new Promise((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = isAllowedSatCatalogUrl(urlStr);
    } catch (err) {
      reject(err);
      return;
    }

    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; SCPEnterprise/3.0)',
          Accept: '*/*',
          Connection: 'close',
        },
        timeout: 30000,
      },
      (res) => {
        const status = res.statusCode || 500;
        const loc = res.headers.location;
        if ((status === 301 || status === 302 || status === 307 || status === 308) && loc && redirectsLeft > 0) {
          res.resume();
          const nextUrl = new URL(loc, parsed).toString();
          downloadSatResource(nextUrl, redirectsLeft - 1).then(resolve).catch(reject);
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > 80 * 1024 * 1024) {
            req.destroy(new Error('El archivo SAT supera el límite máximo permitido de 80 MB.'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (status < 200 || status >= 300) {
            reject(new Error(`El servidor SAT (${parsed.hostname}) respondió HTTP ${status}.`));
            return;
          }
          resolve({
            buffer: Buffer.concat(chunks),
            contentType: String(res.headers['content-type'] || ''),
            finalUrl: parsed.toString(),
          });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error(`Tiempo de espera agotado al descargar catálogo SAT (${parsed.hostname}).`)));
    req.on('error', (err) => reject(err));
    req.end();
  });
}

// ============================================================================
// LCO (Lista de Contribuyentes Obligados SAT) Parser & Sync
// ============================================================================
export async function parseLcoPayloadBuffer(buf: Buffer, fileName = 'LCO.txt'): Promise<LcoEntry[]> {
  let text = '';
  const lower = fileName.toLowerCase();

  if (lower.endsWith('.gz') || (buf[0] === 0x1f && buf[1] === 0x8b)) {
    const raw = zlib.gunzipSync(buf);
    text = raw.toString('utf8');
  } else if (lower.endsWith('.zip') || (buf[0] === 0x50 && buf[1] === 0x4b)) {
    const zip = await JSZip.loadAsync(buf);
    const parts: string[] = [];
    for (const [name, entry] of Object.entries(zip.files)) {
      if (!entry.dir && /\.(txt|csv|xml)$/i.test(name)) {
        parts.push(await entry.async('text'));
      }
    }
    text = parts.join('\n');
  } else {
    text = buf.toString('utf8');
  }

  const trimmed = text.replace(/^\uFEFF/, '').trim();
  if (!trimmed) throw new Error('El archivo LCO está vacío.');
  if (/^<!doctype\s+html|^<html\b/i.test(trimmed)) {
    throw new Error('El origen devolvió HTML en lugar de datos LCO del SAT.');
  }

  const entries: LcoEntry[] = [];
  const rfcRx = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;

  if (trimmed.startsWith('<') && trimmed.includes('Contribuyente')) {
    // Formato XML LCO SAT: <lco:Contribuyente RFC="..."><lco:Certificado ValidezObligaciones="1" EstatusCertificado="A" FechaFinal="..." FechaInicio="..." noCertificado="..."/>
    const contribRx = /<(?:[a-zA-Z0-9_-]+:)?Contribuyente\b([^>]*)>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?Contribuyente>/gi;
    let cm: RegExpExecArray | null;
    while ((cm = contribRx.exec(trimmed)) !== null) {
      const cAttrs = getTagAttrs(cm[1]);
      const rfc = (cAttrs.RFC || cAttrs.Rfc || cAttrs.rfc || '').toUpperCase().trim();
      if (!rfcRx.test(rfc)) continue;
      const inner = cm[2];
      const certRx = /<(?:[a-zA-Z0-9_-]+:)?Certificado\b([^>]*)\/?\s*>/gi;
      let certM: RegExpExecArray | null;
      while ((certM = certRx.exec(inner)) !== null) {
        const ca = getTagAttrs(certM[1]);
        const noCert = (ca.noCertificado || ca.NoCertificado || '').trim();
        if (!noCert) continue;
        entries.push({
          rfc,
          noCertificado: noCert,
          validezObligaciones: ca.ValidezObligaciones || ca.validezObligaciones || '1',
          estatusCertificado: (ca.EstatusCertificado || ca.estatusCertificado || 'A').toUpperCase(),
          fechaInicio: ca.FechaInicio || ca.fechaInicio || '',
          fechaFinal: ca.FechaFinal || ca.fechaFinal || '',
        });
      }
    }
  } else {
    // Formato texto pipe (|) o CSV LCO SAT
    const lines = trimmed.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const cols = line.includes('|') ? line.split('|') : line.split(',');
      if (cols.length < 2) continue;
      const c0 = cols[0].trim().replace(/^"|"$/g, '').toUpperCase();
      if (!rfcRx.test(c0)) continue;
      const noCert = (cols[1] || '').trim().replace(/^"|"$/g, '');
      if (!noCert) continue;
      entries.push({
        rfc: c0,
        noCertificado: noCert,
        fechaInicio: (cols[2] || '').trim().replace(/^"|"$/g, ''),
        fechaFinal: (cols[3] || '').trim().replace(/^"|"$/g, ''),
        estatusCertificado: ((cols[4] || 'A').trim().replace(/^"|"$/g, '') || 'A').toUpperCase(),
        validezObligaciones: (cols[5] || '1').trim().replace(/^"|"$/g, '') || '1',
      });
    }
  }

  if (!entries.length) {
    throw new Error('No se encontraron registros válidos de RFC + NoCertificado en el archivo LCO proporcionado.');
  }
  return entries;
}

export async function syncOfficialSatLco(customSatUrl?: string): Promise<{ sourceUrl: string; entries: LcoEntry[] }> {
  const candidates = customSatUrl
    ? [customSatUrl]
    : [
        'https://portalcfdi.facturaelectronica.sat.gob.mx/LCO/LCO.txt',
        'https://rdc.sat.gob.mx/rccf/LCO.txt',
      ];
  let lastError = 'No fue posible obtener el catálogo LCO directamente desde el SAT.';
  for (const url of candidates) {
    try {
      const { buffer, finalUrl } = await downloadSatResource(url);
      const entries = await parseLcoPayloadBuffer(buffer, finalUrl);
      return { sourceUrl: finalUrl, entries };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  throw new Error(
    `${lastError} Puede cargar directamente el archivo LCO oficial del SAT (.txt, .xml, .gz o .zip) desde su equipo.`
  );
}

// ============================================================================
// EFOS Artículo 69-B SAT (Listado Completo) Parser & Sync
// ============================================================================
function splitCsvRow(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function parseEfos69BCsvBuffer(buf: Buffer): EfosRecord[] {
  let text = buf.toString('utf8');
  if (text.includes('\uFFFD') || (!/[áéíóúñÁÉÍÓÚÑ]/.test(text) && /[\xC0-\xFF]/.test(buf.toString('latin1')))) {
    text = buf.toString('latin1');
  }
  const clean = text.replace(/^\uFEFF/, '').trim();
  if (!clean) throw new Error('El archivo del Art. 69-B (EFOS) está vacío.');
  if (/^<!doctype\s+html|^<html\b/i.test(clean)) {
    throw new Error('El servidor del SAT devolvió HTML en lugar del CSV del Art. 69-B.');
  }

  const lines = clean.split(/\r?\n/);
  const rfcRx = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;
  const records: EfosRecord[] = [];

  for (const rawLine of lines) {
    if (!rawLine.trim()) continue;
    const cols = rawLine.includes('|') ? rawLine.split('|').map((s) => s.trim()) : splitCsvRow(rawLine);
    if (cols.length < 4) continue;

    // El CSV oficial del SAT Art. 69-B coloca No. en col 0, RFC en col 1, Nombre en col 2, Situacion en col 3
    let rfcIdx = cols.findIndex((c) => rfcRx.test(c.toUpperCase()));
    if (rfcIdx === -1) continue;
    const rfc = cols[rfcIdx].toUpperCase();
    const no = rfcIdx > 0 ? cols[0] : '';
    const contribuyente = cols[rfcIdx + 1] || '';
    const situacion = cols[rfcIdx + 2] || 'Presunto';

    records.push({
      no,
      rfc,
      contribuyente,
      situacion,
      numeroOficioPresuntos: cols[rfcIdx + 3] || '',
      publicacionSatPresuntos: cols[rfcIdx + 4] || '',
      publicacionDofPresuntos: cols[rfcIdx + 6] || '',
      numeroOficioDesvirtuados: cols[rfcIdx + 7] || '',
      publicacionSatDesvirtuados: cols[rfcIdx + 8] || '',
      numeroOficioDefinitivos: cols[rfcIdx + 10] || '',
      publicacionSatDefinitivos: cols[rfcIdx + 11] || '',
      publicacionDofDefinitivos: cols[rfcIdx + 13] || '',
      sentenciaFavorable: cols[rfcIdx + 14] || '',
    });
  }

  if (!records.length) {
    throw new Error('No se encontraron RFCs válidos en el listado del Art. 69-B proporcionado.');
  }
  return records;
}

export const OFFICIAL_SAT_EFOS_69B_URLS = [
  'https://omawww.sat.gob.mx/cifras_sat/Documents/Listado_Completo_69-B.csv',
  'http://omawww.sat.gob.mx/cifras_sat/Documents/Listado_Completo_69-B.csv',
] as const;

export async function syncOfficialSatEfos69B(customUrl?: string): Promise<{ sourceUrl: string; records: EfosRecord[] }> {
  const candidates = customUrl ? [customUrl] : [...OFFICIAL_SAT_EFOS_69B_URLS];
  let lastError = 'No fue posible descargar el listado Art. 69-B del SAT.';
  for (const url of candidates) {
    try {
      const { buffer, finalUrl } = await downloadSatResource(url);
      const records = parseEfos69BCsvBuffer(buffer);
      return { sourceUrl: finalUrl, records };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  throw new Error(
    `${lastError} Puede descargar Listado_Completo_69-B.csv del portal del SAT e importarlo aquí.`
  );
}

// ============================================================================
// Motor de Análisis Real de Riesgo Fiscal (CFDI + EFOS 69-B + LCO + Certificados)
// ============================================================================
export interface RiskAnalysisCfdiInput {
  uuid?: string;
  rfcEmisor?: string;
  nombreEmisor?: string;
  rfcReceptor?: string;
  nombreReceptor?: string;
  noCertificado?: string;
  tipoComprobante?: string;
  metodoPago?: string;
  formaPago?: string;
  satStatus?: string;
  total?: number;
  subtotal?: number;
  ivaTrasladado?: number;
}

export function analyzeFiscalRisk(params: {
  companyRfc: string;
  cfdis: RiskAnalysisCfdiInput[];
  efosByRfc: Map<string, EfosRecord>;
  lcoByCertKey: Map<string, LcoEntry>;
  certificates: Array<{ rfc: string; kind: string; serialNumberSat: string; validTo: string; commonName: string }>;
}): {
  scoreCompliance: number;
  riskLevel: 'BAJO' | 'MEDIO' | 'ALTO' | 'CRITICO';
  totalExposedMxn: number;
  efosHitsCount: number;
  lcoMismatchesCount: number;
  cancelledCount: number;
  ppdMismatchCount: number;
  expiringCertsCount: number;
  findings: FiscalRiskFinding[];
} {
  const findings: FiscalRiskFinding[] = [];
  const companyRfc = params.companyRfc.trim().toUpperCase();
  const hasLco = params.lcoByCertKey.size > 0;
  let efosHitsCount = 0;
  let lcoMismatchesCount = 0;
  let cancelledCount = 0;
  let ppdMismatchCount = 0;
  let expiringCertsCount = 0;
  let totalExposedMxn = 0;

  for (const cert of params.certificates) {
    const days = Math.ceil((Date.parse(cert.validTo) - Date.now()) / (1000 * 3600 * 24));
    if (Number.isFinite(days) && days <= 45) {
      expiringCertsCount++;
      findings.push({
        id: `CERT-${cert.serialNumberSat}`,
        severity: days < 0 ? 'CRITICA' : 'MEDIA',
        category: 'CERTIFICADO',
        rfcRelacionado: cert.rfc,
        nombreRelacionado: cert.commonName,
        uuid: cert.serialNumberSat,
        montoExpuestoMxn: 0,
        fundamento: 'Art. 17-D y 29 CFF (Vigencia e.Firma / CSD)',
        descripcion:
          days < 0
            ? `El certificado ${cert.kind} (${cert.serialNumberSat}) venció hace ${Math.abs(days)} días.`
            : `El certificado ${cert.kind} (${cert.serialNumberSat}) vence en ${days} días.`,
        recomendacion: 'Renovar certificado ante el SAT antes del vencimiento para evitar suspensión de timbrado o descargas.',
      });
    }
  }

  for (const c of params.cfdis) {
    const uuid = String(c.uuid || '').toUpperCase();
    const emisor = String(c.rfcEmisor || '').toUpperCase();
    const receptor = String(c.rfcReceptor || '').toUpperCase();
    const total = Number(c.total || 0) || 0;
    const isReceived = emisor && emisor !== companyRfc;
    const counterpartyRfc = isReceived ? emisor : receptor;
    const counterpartyName = isReceived ? String(c.nombreEmisor || emisor) : String(c.nombreReceptor || receptor);

    if (String(c.satStatus || '').toUpperCase() === 'CANCELADO') {
      cancelledCount++;
      totalExposedMxn += total;
      findings.push({
        id: `CAN-${uuid || emisor}`,
        severity: 'ALTA',
        category: 'CFDI_CANCELADO',
        rfcRelacionado: counterpartyRfc,
        nombreRelacionado: counterpartyName,
        uuid,
        montoExpuestoMxn: total,
        fundamento: 'Art. 27 LISR / Art. 5 LIVA (Requisitos de deducción y acreditamiento)',
        descripcion: `CFDI ${uuid} aparece con estatus CANCELADO ante el SAT por $${total.toFixed(2)}.`,
        recomendacion: 'Excluir de deducciones/acreditamiento y solicitar refacturación o nota de crédito vigente.',
      });
    }

    if (counterpartyRfc && params.efosByRfc.has(counterpartyRfc)) {
      const ef = params.efosByRfc.get(counterpartyRfc)!;
      const sit = String(ef.situacion || '');
      const isDefOrPres = /definitivo|presunto/i.test(sit);
      if (isDefOrPres) {
        efosHitsCount++;
        totalExposedMxn += total;
        findings.push({
          id: `EFOS-${counterpartyRfc}-${uuid}`,
          severity: /definitivo/i.test(sit) ? 'CRITICA' : 'ALTA',
          category: 'EFOS_69B',
          rfcRelacionado: counterpartyRfc,
          nombreRelacionado: ef.contribuyente || counterpartyName,
          uuid,
          montoExpuestoMxn: total,
          fundamento: 'Art. 69-B CFF — Operaciones Inexistentes (EFOS)',
          descripcion: `El RFC ${counterpartyRfc} figura en el listado oficial Art. 69-B del SAT con estatus "${sit}" (Oficio ${ef.numeroOficioDefinitivos || ef.numeroOficioPresuntos || 'N/D'}).`,
          recomendacion: 'Integrar expediente de materialidad de operaciones o presentar declaración complementaria corrigiendo situación fiscal dentro del plazo de 30 días.',
        });
      }
    }

    const noCert = String(c.noCertificado || '').trim();
    if (hasLco && emisor && noCert) {
      const lcoEntry = params.lcoByCertKey.get(`${emisor}::${noCert}`);
      if (!lcoEntry || lcoEntry.estatusCertificado !== 'A' || lcoEntry.validezObligaciones === '0') {
        lcoMismatchesCount++;
        totalExposedMxn += total;
        findings.push({
          id: `LCO-${emisor}-${noCert}-${uuid}`,
          severity: 'ALTA',
          category: 'LCO_CSD',
          rfcRelacionado: emisor,
          nombreRelacionado: String(c.nombreEmisor || emisor),
          uuid,
          montoExpuestoMxn: total,
          fundamento: 'Art. 17-H y 29 CFF — Lista de Contribuyentes Obligados (LCO)',
          descripcion: !lcoEntry
            ? `El certificado ${noCert} del emisor ${emisor} no aparece activo en el índice LCO cargado.`
            : `El certificado ${noCert} en LCO presenta estatus="${lcoEntry.estatusCertificado}" y ValidezObligaciones="${lcoEntry.validezObligaciones}".`,
          recomendacion: 'Verificar la vigencia del CSD del proveedor al momento de emisión del CFDI en el portal SAT.',
        });
      }
    }

    const metodo = String(c.metodoPago || '').toUpperCase();
    const forma = String(c.formaPago || '').trim();
    if ((metodo === 'PPD' && forma !== '99') || (metodo === 'PUE' && forma === '99')) {
      ppdMismatchCount++;
      findings.push({
        id: `PUEPPD-${uuid || emisor}`,
        severity: 'MEDIA',
        category: 'PUE_PPD',
        rfcRelacionado: counterpartyRfc,
        nombreRelacionado: counterpartyName,
        uuid,
        montoExpuestoMxn: total,
        fundamento: 'Guía de llenado Anexo 20 CFDI 4.0 / Regla RMF 2.7.1.32',
        descripcion: `Inconsistencia Método/Forma de Pago en CFDI ${uuid}: MetodoPago=${metodo}, FormaPago=${forma || 'vacío'}.`,
        recomendacion: 'Solicitar cancelación y reemisión con FormaPago="99" para PPD o forma efectiva para PUE.',
      });
    }
  }

  const penalty = Math.min(
    95,
    efosHitsCount * 22 + cancelledCount * 8 + lcoMismatchesCount * 10 + ppdMismatchCount * 5 + expiringCertsCount * 6
  );
  const scoreCompliance = Math.max(5, 100 - penalty);
  const riskLevel: 'BAJO' | 'MEDIO' | 'ALTO' | 'CRITICO' =
    efosHitsCount > 0 || scoreCompliance < 45
      ? 'CRITICO'
      : scoreCompliance < 70
      ? 'ALTO'
      : scoreCompliance < 90
      ? 'MEDIO'
      : 'BAJO';

  return {
    scoreCompliance,
    riskLevel,
    totalExposedMxn: Math.round(totalExposedMxn * 100) / 100,
    efosHitsCount,
    lcoMismatchesCount,
    cancelledCount,
    ppdMismatchCount,
    expiringCertsCount,
    findings: findings.slice(0, 200),
  };
}
