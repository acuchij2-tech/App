import crypto from 'node:crypto';
import https from 'node:https';
import forge from 'node-forge';
import JSZip from 'jszip';

export interface ParsedEfirma {
  certBase64: string;
  rfc: string;
  commonName: string;
  serialNumberSat: string;
  serialDecimal: string;
  issuerName: string;
  isDemoCert: boolean;
  validFrom: string;
  validTo: string;
  privateKeyPem: string;
}

const SAT_URLS = {
  autentica: 'https://cfdidescargamasivasolicitud.clouda.sat.gob.mx/Autenticacion/Autenticacion.svc',
  solicita: 'https://cfdidescargamasivasolicitud.clouda.sat.gob.mx/SolicitaDescargaService.svc',
  verifica: 'https://cfdidescargamasivasolicitud.clouda.sat.gob.mx/VerificaSolicitudDescargaService.svc',
  descarga: 'https://cfdidescargamasiva.clouda.sat.gob.mx/DescargaMasivaService.svc',
  consultaQr: 'https://consultaqr.facturaelectronica.sat.gob.mx/ConsultaCFDIService.svc',
} as const;

function xmlEscape(val: string): string {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function xmlUnescape(val: string): string {
  return String(val || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function stripBase64(b64: string): string {
  return String(b64 || '')
    .replace(/-----BEGIN[^-]+-----/g, '')
    .replace(/-----END[^-]+-----/g, '')
    .replace(/\s+/g, '');
}

function hexToSatSerial(hex: string): string {
  const clean = String(hex || '').replace(/[^0-9a-fA-F]/g, '');
  if (clean.length % 2 !== 0 || clean.length < 16) return clean.toUpperCase();
  let ascii = '';
  for (let i = 0; i < clean.length; i += 2) {
    const code = parseInt(clean.slice(i, i + 2), 16);
    if (code >= 48 && code <= 57) ascii += String.fromCharCode(code);
    else return clean.toUpperCase();
  }
  return ascii || clean.toUpperCase();
}

function decodeForgeAsn1Value(val: unknown, valueTagClass?: number): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed) return '';
  // node-forge reads ASN.1 UTF8String (tag 12) bytes as Latin-1; decode back to UTF-8
  if (valueTagClass === forge.asn1.Type.UTF8 || /[\u0080-\u00ff]/.test(trimmed)) {
    try {
      return forge.util.decodeUtf8(trimmed);
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

function getCertAttr(attrs: forge.pki.CertificateField[], keys: string[]): string {
  for (const a of attrs) {
    const t = String(a.type || '');
    const sn = String(a.shortName || '');
    const nm = String(a.name || '');
    if (keys.includes(t) || keys.includes(sn) || keys.includes(nm)) {
      if (typeof a.value === 'string') return decodeForgeAsn1Value(a.value, a.valueTagClass);
    }
  }
  return '';
}

function escapeRfc2253Value(v: string): string {
  return String(v || '')
    .replace(/\\/g, '\\\\')
    .replace(/,/g, '\\,')
    .replace(/\+/g, '\\+')
    .replace(/"/g, '\\"')
    .replace(/</g, '\\<')
    .replace(/>/g, '\\>')
    .replace(/;/g, '\\;');
}

function formatIssuerRfc4514(attrs: forge.pki.CertificateField[]): string {
  const oidMap: Record<string, string> = {
    '2.5.4.3': 'CN',
    '2.5.4.10': 'O',
    '2.5.4.11': 'OU',
    '2.5.4.6': 'C',
    '2.5.4.7': 'L',
    '2.5.4.8': 'ST',
    '2.5.4.9': 'STREET',
    '2.5.4.17': 'PostalCode',
    '2.5.4.45': 'OID.2.5.4.45',
    '1.2.840.113549.1.9.1': 'E',
  };
  return attrs
    .slice()
    .reverse()
    .map((a) => {
      const name = a.shortName || oidMap[String(a.type || '')] || `OID.${a.type}`;
      return `${name}=${escapeRfc2253Value(decodeForgeAsn1Value(a.value, a.valueTagClass))}`;
    })
    .join(',');
}

function decryptPrivateKeyWithNodeFallback(keyRaw: Buffer, password: string): string {
  const keyTextProbe = keyRaw.subarray(0, 64).toString('utf8');
  const isPem = keyTextProbe.includes('-----BEGIN');
  try {
    if (isPem) {
      const p = forge.pki.decryptRsaPrivateKey(keyRaw.toString('utf8'), password);
      if (p) return forge.pki.privateKeyToPem(p);
    } else {
      const keyAsn1 = forge.asn1.fromDer(forge.util.createBuffer(keyRaw.toString('binary'), 'raw'));
      const dec = forge.pki.decryptPrivateKeyInfo(keyAsn1, password);
      if (dec) {
        const p = forge.pki.privateKeyFromAsn1(dec) as forge.pki.rsa.PrivateKey;
        return forge.pki.privateKeyToPem(p);
      }
    }
  } catch {
    // Fall through to Node native OpenSSL crypto decryption
  }

  const attempts: Array<() => crypto.KeyObject> = isPem
    ? [
        () => crypto.createPrivateKey({ key: keyRaw, format: 'pem', passphrase: password }),
      ]
    : [
        () => crypto.createPrivateKey({ key: keyRaw, format: 'der', type: 'pkcs8', passphrase: password }),
        () => crypto.createPrivateKey({ key: keyRaw, format: 'der', type: 'pkcs1', passphrase: password }),
      ];

  for (const fn of attempts) {
    try {
      const keyObj = fn();
      return keyObj.export({ type: 'pkcs8', format: 'pem' }).toString();
    } catch {
      // Try next format
    }
  }

  throw new Error(
    isPem
      ? 'Contraseña incorrecta o clave privada PEM (.key) inválida.'
      : 'Contraseña incorrecta o llave privada .key PKCS#8 inválida.'
  );
}

export function parseEfirmaCredentials(cerBase64Input: string, keyBase64Input: string, password: string): ParsedEfirma {
  const trimmedCer = String(cerBase64Input || '').trim();
  if (!trimmedCer) throw new Error('Certificado SAT (.cer) requerido.');
  if (!keyBase64Input) throw new Error('Llave privada SAT (.key) requerida.');
  if (!password) throw new Error('Contraseña de la llave privada (.key) requerida.');

  let cert: forge.pki.Certificate;
  let cleanCerB64 = '';
  try {
    if (trimmedCer.includes('-----BEGIN CERTIFICATE-----')) {
      cert = forge.pki.certificateFromPem(trimmedCer);
      cleanCerB64 = forge.util.encode64(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes());
    } else {
      const rawBuf = Buffer.from(stripBase64(trimmedCer), 'base64');
      const probe = rawBuf.subarray(0, 40).toString('utf8');
      if (probe.includes('-----BEGIN CERTIFICATE-----')) {
        cert = forge.pki.certificateFromPem(rawBuf.toString('utf8'));
        cleanCerB64 = forge.util.encode64(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes());
      } else {
        cleanCerB64 = rawBuf.toString('base64');
        const asn1 = forge.asn1.fromDer(forge.util.createBuffer(rawBuf.toString('binary'), 'raw'));
        cert = forge.pki.certificateFromAsn1(asn1);
      }
    }
  } catch {
    throw new Error('No se pudo leer el certificado .cer como X.509 DER o PEM válido.');
  }

  const keyRaw = Buffer.from(stripBase64(keyBase64Input), 'base64');
  const privateKeyPem = decryptPrivateKeyWithNodeFallback(keyRaw, password);

  // Verify public key of .cer matches private key of .key using Node crypto
  const certPem = forge.pki.certificateToPem(cert);
  const signer = crypto.createSign('RSA-SHA256');
  signer.update('SAT_KEY_MATCH_CHECK', 'utf8');
  const sig = signer.sign(privateKeyPem);
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update('SAT_KEY_MATCH_CHECK', 'utf8');
  if (!verifier.verify(certPem, sig)) {
    throw new Error('La llave privada (.key) no corresponde al certificado (.cer) proporcionado.');
  }

  const rfcAttr = getCertAttr(cert.subject.attributes, ['2.5.4.45', 'x500UniqueIdentifier']);
  const commonName = getCertAttr(cert.subject.attributes, ['commonName', 'CN']) || 'CONTRIBUYENTE';
  const issuerCn = getCertAttr(cert.issuer.attributes, ['commonName', 'CN']);
  const rfcMatch = (rfcAttr || commonName).toUpperCase().match(/[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}/);
  const rfc = rfcMatch ? rfcMatch[0] : (rfcAttr || '').split('/')[0].trim().toUpperCase();
  const serialHex = String(cert.serialNumber || '').replace(/[^0-9a-fA-F]/g, '');
  const serialDecimal = serialHex ? BigInt('0x' + serialHex).toString(10) : '0';

  return {
    certBase64: cleanCerB64,
    rfc,
    commonName,
    serialNumberSat: hexToSatSerial(cert.serialNumber),
    serialDecimal,
    issuerName: formatIssuerRfc4514(cert.issuer.attributes),
    isDemoCert: issuerCn === 'AC SAT Prueba Local',
    validFrom: cert.validity.notBefore.toISOString(),
    validTo: cert.validity.notAfter.toISOString(),
    privateKeyPem,
  };
}

function sha1Base64(canonicalXml: string): string {
  return crypto.createHash('sha1').update(canonicalXml, 'utf8').digest('base64');
}

function rsaSha1SignBase64(canonicalSignedInfo: string, privateKeyPem: string): string {
  const signer = crypto.createSign('RSA-SHA1');
  signer.update(canonicalSignedInfo, 'utf8');
  return signer.sign(privateKeyPem, 'base64');
}

function translateSatNetworkError(err: unknown, hostname: string): Error {
  const anyErr = err as { code?: string; message?: string };
  const code = String(anyErr?.code || '').toUpperCase();
  const msg = String(anyErr?.message || '');
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return new Error(`No se pudo resolver el servidor del SAT (${hostname}). Verifique su conexión a Internet o DNS.`);
  }
  if (code === 'ECONNRESET' || /socket hang up/i.test(msg)) {
    return new Error(`El servidor del SAT (${hostname}) cerró la conexión inesperadamente (ECONNRESET). Intente nuevamente en unos segundos.`);
  }
  if (code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT' || /tiempo de espera/i.test(msg)) {
    return new Error(`Tiempo de espera agotado al conectar con el SAT (${hostname}). El portal del SAT puede estar saturado.`);
  }
  if (code === 'ECONNREFUSED') {
    return new Error(`Conexión rechazada por el servidor del SAT (${hostname}).`);
  }
  if (code.includes('CERT') || code.includes('SSL') || code.includes('TLS') || /certificate/i.test(msg)) {
    return new Error(`Error de validación de certificado TLS al conectar con el SAT (${hostname}): ${msg}`);
  }
  return err instanceof Error ? err : new Error(msg || `Error de red al conectar con ${hostname}.`);
}

function isRetryableNetworkError(err: unknown): boolean {
  const anyErr = err as { code?: string; message?: string };
  const code = String(anyErr?.code || '').toUpperCase();
  const msg = String(anyErr?.message || '');
  return (
    code === 'ECONNRESET' ||
    code === 'EPIPE' ||
    code === 'ETIMEDOUT' ||
    code === 'ECONNABORTED' ||
    code === 'EAI_AGAIN' ||
    /socket hang up|econnreset|tiempo de espera/i.test(msg)
  );
}

function sendSingleSoapRequest(
  url: string,
  soapAction: string,
  xmlBody: string,
  authToken?: string
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.sat.gob.mx')) {
      reject(new Error('Endpoint SAT inválido.'));
      return;
    }

    const cleanAction = String(soapAction || '').replace(/^"|"$/g, '');
    const headers: Record<string, string | number> = {
      'Content-Type': 'text/xml; charset=utf-8',
      'Content-Length': Buffer.byteLength(xmlBody, 'utf8'),
      SOAPAction: `"${cleanAction}"`,
      Connection: 'close',
      Accept: 'text/xml, application/xml, */*',
      'User-Agent': 'Mozilla/5.0 (compatible; SanchezConsultingPro/2.6)',
    };
    if (authToken) {
      headers.Authorization = `WRAP access_token="${authToken}"`;
    }

    const agent = new https.Agent({ keepAlive: false });
    const req = https.request(
      {
        hostname: parsed.hostname,
        port: 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        headers,
        agent,
        timeout: 35000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (d: Buffer) => chunks.push(d));
        res.on('end', () => {
          resolve({
            status: res.statusCode || 500,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Tiempo de espera agotado al conectar con los servidores del SAT (${parsed.hostname}).`));
    });
    req.on('error', (err) => reject(err));
    req.write(xmlBody, 'utf8');
    req.end();
  });
}

async function postSoapXml(
  url: string,
  soapAction: string,
  xmlBody: string,
  authToken?: string
): Promise<{ status: number; body: string }> {
  const parsed = new URL(url);
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await sendSingleSoapRequest(url, soapAction, xmlBody, authToken);
      if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < 3) {
        await new Promise((r) => setTimeout(r, 450 * attempt));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < 3 && isRetryableNetworkError(err)) {
        await new Promise((r) => setTimeout(r, 450 * attempt));
        continue;
      }
      throw translateSatNetworkError(err, parsed.hostname);
    }
  }
  throw translateSatNetworkError(lastErr, parsed.hostname);
}

function extractXmlTag(xml: string, tagName: string): string {
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[a-zA-Z0-9_-]+:)?${tagName}>`, 'i');
  const m = xml.match(re);
  return m ? xmlUnescape(m[1].trim()) : '';
}

function extractLargeBase64Tag(xml: string, tagName: string): string {
  const openRe = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${tagName}(?:\\s[^>]*)?>`, 'i');
  const openMatch = openRe.exec(xml);
  if (!openMatch) return '';
  const startIdx = openMatch.index + openMatch[0].length;
  const closeRe = new RegExp(`</(?:[a-zA-Z0-9_-]+:)?${tagName}>`, 'gi');
  closeRe.lastIndex = startIdx;
  const closeMatch = closeRe.exec(xml);
  if (!closeMatch) return '';
  return xml.slice(startIdx, closeMatch.index).replace(/\s+/g, '');
}

function decodeZipXmlBytes(raw: Uint8Array): string {
  const buf = Buffer.from(raw);
  const head = buf.subarray(0, 180).toString('latin1');
  const encMatch = head.match(/encoding\s*=\s*["']([^"']+)["']/i);
  const enc = encMatch ? encMatch[1].trim().toLowerCase() : 'utf-8';
  let text = '';
  if (enc === 'iso-8859-1' || enc === 'latin1' || enc === 'windows-1252') {
    text = buf.toString('latin1');
  } else {
    text = buf.toString('utf8');
  }
  return text.replace(/^\uFEFF/, '').trim();
}

function extractXmlTags(xml: string, tagName: string): string[] {
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[a-zA-Z0-9_-]+:)?${tagName}>`, 'gi');
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    if (m[1] && m[1].trim()) out.push(xmlUnescape(m[1].trim()));
  }
  return out;
}

function extractXmlAttr(xml: string, attrName: string): string {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*"([^"]*)"`, 'i');
  const m = xml.match(re);
  return m ? xmlUnescape(m[1]) : '';
}

function checkSoapFault(xml: string): string | null {
  if (/<(?:[a-zA-Z0-9_-]+:)?Fault\b/i.test(xml)) {
    const faultString = extractXmlTag(xml, 'faultstring') || extractXmlTag(xml, 'Text') || 'Error SOAP reportado por el SAT.';
    const faultCode = extractXmlTag(xml, 'faultcode') || extractXmlTag(xml, 'Value');
    return faultCode ? `${faultCode}: ${faultString}` : faultString;
  }
  return null;
}

function ensureXmlOrHttpError(resp: { status: number; body: string }, serviceName: string): void {
  const trimmed = (resp.body || '').trim();
  if (!trimmed) {
    throw new Error(`El servicio ${serviceName} del SAT devolvió una respuesta vacía (HTTP ${resp.status}).`);
  }
  if (/^<!doctype\s+html|^<html\b/i.test(trimmed)) {
    throw new Error(
      `El portal del SAT (${serviceName}) devolvió una página HTML en lugar de XML (HTTP ${resp.status}). Es posible que el servicio del SAT esté en mantenimiento.`
    );
  }
}

function buildSignedDataPayloadXml(
  tagName: 'solicitud' | 'peticionDescarga',
  attrsSorted: Array<[string, string]>,
  creds: ParsedEfirma
): string {
  const attrString = attrsSorted.map(([k, v]) => `${k}="${xmlEscape(v)}"`).join(' ');
  const canonicalPayload = `<${tagName} xmlns="http://DescargaMasivaTerceros.sat.gob.mx" ${attrString}></${tagName}>`;
  const digestValue = sha1Base64(canonicalPayload);

  const canonicalSignedInfo =
    `<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#">` +
    `<CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"></CanonicalizationMethod>` +
    `<SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"></SignatureMethod>` +
    `<Reference URI="">` +
    `<Transforms><Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"></Transform></Transforms>` +
    `<DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"></DigestMethod>` +
    `<DigestValue>${digestValue}</DigestValue>` +
    `</Reference>` +
    `</SignedInfo>`;

  const signatureValue = rsaSha1SignBase64(canonicalSignedInfo, creds.privateKeyPem);

  return (
    `<${tagName} ${attrString}>` +
    `<Signature xmlns="http://www.w3.org/2000/09/xmldsig#">` +
    `<SignedInfo>` +
    `<CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>` +
    `<SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"/>` +
    `<Reference URI="">` +
    `<Transforms><Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/></Transforms>` +
    `<DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"/>` +
    `<DigestValue>${digestValue}</DigestValue>` +
    `</Reference>` +
    `</SignedInfo>` +
    `<SignatureValue>${signatureValue}</SignatureValue>` +
    `<KeyInfo>` +
    `<X509Data>` +
    `<X509IssuerSerial>` +
    `<X509IssuerName>${xmlEscape(creds.issuerName)}</X509IssuerName>` +
    `<X509SerialNumber>${xmlEscape(creds.serialDecimal)}</X509SerialNumber>` +
    `</X509IssuerSerial>` +
    `<X509Certificate>${creds.certBase64}</X509Certificate>` +
    `</X509Data>` +
    `</KeyInfo>` +
    `</Signature>` +
    `</${tagName}>`
  );
}

export async function authenticateSatWs(
  cerBase64: string,
  keyBase64: string,
  password: string
): Promise<{
  token: string;
  rfc: string;
  commonName: string;
  serialNumberSat: string;
  expiresAtIso: string;
}> {
  const creds = parseEfirmaCredentials(cerBase64, keyBase64, password);
  if (creds.isDemoCert) {
    throw new Error(
      'El certificado cargado es una FIEL de prueba local ("AC SAT Prueba Local"). Cargue su e.firma oficial emitida por el SAT para conectarse al Web Service de producción.'
    );
  }
  const now = new Date();
  if (now.getTime() > Date.parse(creds.validTo)) {
    throw new Error(
      `El certificado e.firma (.cer) del RFC ${creds.rfc || 'contribuyente'} venció el ${creds.validTo.slice(0, 10)}. Cargue una e.firma vigente.`
    );
  }

  const expires = new Date(now.getTime() + 5 * 60 * 1000);
  const createdIso = now.toISOString();
  const expiresIso = expires.toISOString();
  const bstUuid = `uuid-${crypto.randomUUID()}-1`;

  const canonicalTimestamp =
    `<u:Timestamp xmlns:u="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd" u:Id="_0">` +
    `<u:Created>${createdIso}</u:Created>` +
    `<u:Expires>${expiresIso}</u:Expires>` +
    `</u:Timestamp>`;

  const digestValue = sha1Base64(canonicalTimestamp);
  const canonicalSignedInfo =
    `<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#">` +
    `<CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"></CanonicalizationMethod>` +
    `<SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"></SignatureMethod>` +
    `<Reference URI="#_0">` +
    `<Transforms><Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"></Transform></Transforms>` +
    `<DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"></DigestMethod>` +
    `<DigestValue>${digestValue}</DigestValue>` +
    `</Reference>` +
    `</SignedInfo>`;

  const signatureValue = rsaSha1SignBase64(canonicalSignedInfo, creds.privateKeyPem);

  const envelope =
    `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:u="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd">` +
    `<s:Header>` +
    `<o:Security s:mustUnderstand="1" xmlns:o="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd">` +
    `<u:Timestamp u:Id="_0"><u:Created>${createdIso}</u:Created><u:Expires>${expiresIso}</u:Expires></u:Timestamp>` +
    `<o:BinarySecurityToken u:Id="${bstUuid}" ValueType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-x509-token-profile-1.0#X509v3" EncodingType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary">${creds.certBase64}</o:BinarySecurityToken>` +
    `<Signature xmlns="http://www.w3.org/2000/09/xmldsig#">` +
    `<SignedInfo>` +
    `<CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>` +
    `<SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"/>` +
    `<Reference URI="#_0">` +
    `<Transforms><Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/></Transforms>` +
    `<DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"/>` +
    `<DigestValue>${digestValue}</DigestValue>` +
    `</Reference>` +
    `</SignedInfo>` +
    `<SignatureValue>${signatureValue}</SignatureValue>` +
    `<KeyInfo><o:SecurityTokenReference><o:Reference ValueType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-x509-token-profile-1.0#X509v3" URI="#${bstUuid}"/></o:SecurityTokenReference></KeyInfo>` +
    `</Signature>` +
    `</o:Security>` +
    `</s:Header>` +
    `<s:Body><Autentica xmlns="http://DescargaMasivaTerceros.gob.mx"/></s:Body>` +
    `</s:Envelope>`;

  const resp = await postSoapXml(
    SAT_URLS.autentica,
    'http://DescargaMasivaTerceros.gob.mx/IAutenticacion/Autentica',
    envelope
  );
  ensureXmlOrHttpError(resp, 'Autenticacion.svc');
  const fault = checkSoapFault(resp.body);
  if (fault) {
    throw new Error(`SAT Autenticación rechazó la solicitud: ${fault}`);
  }
  const token = extractXmlTag(resp.body, 'AutenticaResult');
  if (!token) {
    throw new Error(`El SAT respondió HTTP ${resp.status} sin token de acceso.`);
  }

  return {
    token,
    rfc: creds.rfc,
    commonName: creds.commonName,
    serialNumberSat: creds.serialNumberSat,
    expiresAtIso: expiresIso,
  };
}

export async function requestSatDownload(params: {
  cerBase64: string;
  keyBase64: string;
  password: string;
  token: string;
  direction: 'EMITIDOS' | 'RECIBIDOS';
  fechaInicial: string;
  fechaFinal: string;
  rfcSolicitante?: string;
  estadoComprobante?: 'Vigente' | 'Cancelado' | 'Todos';
}): Promise<{ idSolicitud: string; codEstatus: string; mensaje: string; direction: 'EMITIDOS' | 'RECIBIDOS' }> {
  const creds = parseEfirmaCredentials(params.cerBase64, params.keyBase64, params.password);
  const rfc = (params.rfcSolicitante || creds.rfc).trim().toUpperCase();
  if (!rfc) throw new Error('RFC del solicitante no disponible en la e.firma.');

  const fechaIni = params.fechaInicial.includes('T') ? params.fechaInicial : `${params.fechaInicial}T00:00:00`;
  const fechaFin = params.fechaFinal.includes('T') ? params.fechaFinal : `${params.fechaFinal}T23:59:59`;
  if (fechaIni > fechaFin) {
    throw new Error('La Fecha Inicial no puede ser posterior a la Fecha Final para solicitar descarga al SAT.');
  }

  const isEmitidos = params.direction === 'EMITIDOS';
  const methodTag = isEmitidos ? 'SolicitaDescargaEmitidos' : 'SolicitaDescargaRecibidos';
  const soapAction = `http://DescargaMasivaTerceros.sat.gob.mx/ISolicitaDescargaService/${methodTag}`;

  // Canonical alphabetical attribute order required by W3C Exclusive C14N
  const attrs: Array<[string, string]> = [];
  if (params.estadoComprobante && params.estadoComprobante !== 'Todos') {
    attrs.push(['EstadoComprobante', params.estadoComprobante]);
  } else if (!isEmitidos) {
    // SAT SolicitaDescargaRecibidos requires EstadoComprobante="Vigente" when querying received CFDIs
    attrs.push(['EstadoComprobante', 'Vigente']);
  }
  attrs.push(['FechaFinal', fechaFin]);
  attrs.push(['FechaInicial', fechaIni]);
  if (isEmitidos) {
    attrs.push(['RfcEmisor', rfc]);
  } else {
    attrs.push(['RfcReceptor', rfc]);
  }
  attrs.push(['RfcSolicitante', rfc]);
  attrs.push(['TipoSolicitud', 'CFDI']);
  attrs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  const signedSolicitud = buildSignedDataPayloadXml('solicitud', attrs, creds);
  const envelope =
    `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xd="http://www.w3.org/2000/09/xmldsig#">` +
    `<s:Header/>` +
    `<s:Body>` +
    `<${methodTag} xmlns="http://DescargaMasivaTerceros.sat.gob.mx">` +
    signedSolicitud +
    `</${methodTag}>` +
    `</s:Body>` +
    `</s:Envelope>`;

  const resp = await postSoapXml(SAT_URLS.solicita, soapAction, envelope, params.token);
  ensureXmlOrHttpError(resp, 'SolicitaDescargaService.svc');
  const fault = checkSoapFault(resp.body);
  if (fault) throw new Error(`SAT SolicitaDescarga (${params.direction}): ${fault}`);

  const resultTag = isEmitidos ? 'SolicitaDescargaEmitidosResult' : 'SolicitaDescargaRecibidosResult';
  const resFragment = resp.body.match(new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${resultTag}[^>]*>`, 'i'))?.[0] || resp.body;

  const idSolicitud = extractXmlAttr(resFragment, 'IdSolicitud');
  const codEstatus = extractXmlAttr(resFragment, 'CodEstatus');
  const mensaje = extractXmlAttr(resFragment, 'Mensaje');

  if (!idSolicitud) {
    let hint = '';
    if (codEstatus === '5005') hint = ' (Ya existe una solicitud activa en el SAT con los mismos criterios; cambie el rango de fechas o espere a que expire.)';
    else if (codEstatus === '5002') hint = ' (El SAT alcanzó el límite de solicitudes para estos criterios.)';
    else if (codEstatus === '305') hint = ' (Verifique que la e.firma sea vigente y oficial emitida por el SAT.)';
    throw new Error(`SAT rechazó la solicitud (${params.direction}) [${codEstatus || resp.status}]: ${mensaje || 'Sin IdSolicitud devuelto.'}${hint}`);
  }

  return { idSolicitud, codEstatus, mensaje, direction: params.direction };
}

export async function verifySatDownload(params: {
  cerBase64: string;
  keyBase64: string;
  password: string;
  token: string;
  idSolicitud: string;
  rfcSolicitante?: string;
}): Promise<{
  estadoSolicitud: number;
  codigoEstadoSolicitud: string;
  codEstatus: string;
  mensaje: string;
  numeroCfdis: number;
  idsPaquetes: string[];
}> {
  const creds = parseEfirmaCredentials(params.cerBase64, params.keyBase64, params.password);
  const rfc = (params.rfcSolicitante || creds.rfc).trim().toUpperCase();

  const attrs: Array<[string, string]> = [
    ['IdSolicitud', params.idSolicitud],
    ['RfcSolicitante', rfc],
  ];

  const signedSolicitud = buildSignedDataPayloadXml('solicitud', attrs, creds);
  const envelope =
    `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xd="http://www.w3.org/2000/09/xmldsig#">` +
    `<s:Header/>` +
    `<s:Body>` +
    `<VerificaSolicitudDescarga xmlns="http://DescargaMasivaTerceros.sat.gob.mx">` +
    signedSolicitud +
    `</VerificaSolicitudDescarga>` +
    `</s:Body>` +
    `</s:Envelope>`;

  const resp = await postSoapXml(
    SAT_URLS.verifica,
    'http://DescargaMasivaTerceros.sat.gob.mx/IVerificaSolicitudDescargaService/VerificaSolicitudDescarga',
    envelope,
    params.token
  );
  ensureXmlOrHttpError(resp, 'VerificaSolicitudDescargaService.svc');
  const fault = checkSoapFault(resp.body);
  if (fault) throw new Error(`SAT VerificaSolicitud: ${fault}`);

  const resFragment = resp.body.match(/<(?:[a-zA-Z0-9_-]+:)?VerificaSolicitudDescargaResult[^>]*>/i)?.[0] || resp.body;
  const estadoSolicitud = Number(extractXmlAttr(resFragment, 'EstadoSolicitud') || 0);
  const codigoEstadoSolicitud = extractXmlAttr(resFragment, 'CodigoEstadoSolicitud');
  const codEstatus = extractXmlAttr(resFragment, 'CodEstatus');
  const mensaje = extractXmlAttr(resFragment, 'Mensaje');
  const numeroCfdis = Number(extractXmlAttr(resFragment, 'NumeroCFDIs') || 0);
  const idsPaquetes = extractXmlTags(resp.body, 'IdsPaquetes');

  return {
    estadoSolicitud,
    codigoEstadoSolicitud,
    codEstatus,
    mensaje,
    numeroCfdis,
    idsPaquetes,
  };
}

export async function downloadSatPackage(params: {
  cerBase64: string;
  keyBase64: string;
  password: string;
  token: string;
  idPaquete: string;
  rfcSolicitante?: string;
}): Promise<{
  codEstatus: string;
  mensaje: string;
  files: Array<{ fileName: string; xml: string }>;
}> {
  const creds = parseEfirmaCredentials(params.cerBase64, params.keyBase64, params.password);
  const rfc = (params.rfcSolicitante || creds.rfc).trim().toUpperCase();

  const attrs: Array<[string, string]> = [
    ['IdPaquete', params.idPaquete],
    ['RfcSolicitante', rfc],
  ];

  const signedPeticion = buildSignedDataPayloadXml('peticionDescarga', attrs, creds);
  const envelope =
    `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xd="http://www.w3.org/2000/09/xmldsig#">` +
    `<s:Header/>` +
    `<s:Body>` +
    `<PeticionDescargaMasivaTercerosEntrada xmlns="http://DescargaMasivaTerceros.sat.gob.mx">` +
    signedPeticion +
    `</PeticionDescargaMasivaTercerosEntrada>` +
    `</s:Body>` +
    `</s:Envelope>`;

  const resp = await postSoapXml(
    SAT_URLS.descarga,
    'http://DescargaMasivaTerceros.sat.gob.mx/IDescargaMasivaTercerosService/Descargar',
    envelope,
    params.token
  );
  ensureXmlOrHttpError(resp, 'DescargaMasivaService.svc');
  const fault = checkSoapFault(resp.body);
  if (fault) throw new Error(`SAT Descargar Paquete: ${fault}`);

  // SAT WCF devuelve CodEstatus y Mensaje dentro del encabezado <h:respuesta .../>
  const headerTag =
    resp.body.match(/<(?:[a-zA-Z0-9_-]+:)?respuesta[^>]*>/i)?.[0] ||
    resp.body.match(/<(?:[a-zA-Z0-9_-]+:)?RespuestaDescargaMasivaTercerosSalida[^>]*>/i)?.[0] ||
    resp.body;
  const codEstatus = extractXmlAttr(headerTag, 'CodEstatus');
  const mensaje = extractXmlAttr(headerTag, 'Mensaje');
  const pkgB64 = extractLargeBase64Tag(resp.body, 'Paquete');
  if (!pkgB64) {
    let hint = '';
    if (codEstatus === '5008') hint = ' (El paquete alcanzó el límite máximo de 2 descargas en el SAT; genere una nueva solicitud.)';
    else if (codEstatus === '5007') hint = ' (El paquete solicitado ya no existe o expiró en el SAT.)';
    else if (codEstatus === '300') hint = ' (Token de autenticación SAT expirado o inválido.)';
    else if (codEstatus === '305') hint = ' (Certificado e.firma inválido o vencido.)';
    throw new Error(`El SAT no devolvió contenido ZIP para el paquete ${params.idPaquete} [${codEstatus || resp.status}]: ${mensaje}${hint}`);
  }

  const zip = await JSZip.loadAsync(Buffer.from(pkgB64, 'base64'));
  const files: Array<{ fileName: string; xml: string }> = [];
  for (const [name, entry] of Object.entries(zip.files)) {
    if (!entry.dir && name.toLowerCase().endsWith('.xml')) {
      const rawBytes = await entry.async('uint8array');
      const xml = decodeZipXmlBytes(rawBytes);
      if (xml) files.push({ fileName: name, xml });
    }
  }

  return { codEstatus, mensaje, files };
}

export async function querySatCfdiStatus(params: {
  uuid: string;
  rfcEmisor: string;
  rfcReceptor: string;
  total: number | string;
}): Promise<{
  uuid: string;
  estado: string;
  codigoEstatus: string;
  esCancelable: string;
  estatusCancelacion: string;
}> {
  const re = xmlEscape((params.rfcEmisor || '').trim().toUpperCase());
  const rr = xmlEscape((params.rfcReceptor || '').trim().toUpperCase());
  const ttNum = Number(params.total || 0);
  const tt = Number.isFinite(ttNum) ? ttNum.toFixed(2) : '0.00';
  const id = xmlEscape((params.uuid || '').trim().toUpperCase());
  const expr = `?re=${re}&amp;rr=${rr}&amp;tt=${tt}&amp;id=${id}`;

  const envelope =
    `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:tem="http://tempuri.org/">` +
    `<soapenv:Header/>` +
    `<soapenv:Body>` +
    `<tem:Consulta>` +
    `<tem:expresionImpresa>${expr}</tem:expresionImpresa>` +
    `</tem:Consulta>` +
    `</soapenv:Body>` +
    `</soapenv:Envelope>`;

  const resp = await postSoapXml(
    SAT_URLS.consultaQr,
    'http://tempuri.org/IConsultaCFDIService/Consulta',
    envelope
  );
  ensureXmlOrHttpError(resp, 'ConsultaCFDIService.svc');
  const fault = checkSoapFault(resp.body);
  if (fault) throw new Error(fault);

  return {
    uuid: params.uuid,
    estado: extractXmlTag(resp.body, 'Estado') || 'Desconocido',
    codigoEstatus: extractXmlTag(resp.body, 'CodigoEstatus') || '',
    esCancelable: extractXmlTag(resp.body, 'EsCancelable') || '',
    estatusCancelacion: extractXmlTag(resp.body, 'EstatusCancelacion') || '',
  };
}

export interface SatEndpointProbeResult {
  key: string;
  name: string;
  url: string;
  reachable: boolean;
  tlsAuthorized: boolean;
  httpStatus: number | null;
  latencyMs: number;
  error?: string;
}

function probeSingleSatEndpoint(key: string, name: string, urlStr: string): Promise<SatEndpointProbeResult> {
  return new Promise((resolve) => {
    const start = Date.now();
    const parsed = new URL(urlStr);
    const agent = new https.Agent({ keepAlive: false });
    const req = https.request(
      {
        hostname: parsed.hostname,
        port: 443,
        path: `${parsed.pathname}?singleWsdl`,
        method: 'GET',
        agent,
        headers: {
          Connection: 'close',
          'User-Agent': 'Mozilla/5.0 (compatible; SanchezConsultingPro/2.6)',
        },
        timeout: 9000,
      },
      (res) => {
        const socket = res.socket as { authorized?: boolean } | undefined;
        const tlsAuthorized = Boolean(socket?.authorized);
        res.resume();
        res.on('end', () => {
          resolve({
            key,
            name,
            url: urlStr,
            reachable: true,
            tlsAuthorized,
            httpStatus: res.statusCode ?? null,
            latencyMs: Date.now() - start,
          });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('Tiempo de espera agotado (9s)'));
    });
    req.on('error', (err) => {
      resolve({
        key,
        name,
        url: urlStr,
        reachable: false,
        tlsAuthorized: false,
        httpStatus: null,
        latencyMs: Date.now() - start,
        error: translateSatNetworkError(err, parsed.hostname).message,
      });
    });
    req.end();
  });
}

export async function checkSatConnectivity(): Promise<{
  ok: boolean;
  checkedAt: string;
  allReachable: boolean;
  reachableCount: number;
  totalCount: number;
  avgLatencyMs: number;
  endpoints: SatEndpointProbeResult[];
}> {
  const targets: Array<[string, string, string]> = [
    ['autentica', 'Autenticación FIEL (WRAP)', SAT_URLS.autentica],
    ['solicita', 'Solicitud Descarga Masiva', SAT_URLS.solicita],
    ['verifica', 'Verificación de Solicitud', SAT_URLS.verifica],
    ['descarga', 'Descarga de Paquetes ZIP', SAT_URLS.descarga],
    ['consultaQr', 'Consulta Estatus CFDI (QR)', SAT_URLS.consultaQr],
  ];
  const endpoints = await Promise.all(targets.map(([key, name, url]) => probeSingleSatEndpoint(key, name, url)));
  const reachableCount = endpoints.filter((e) => e.reachable).length;
  const totalLatency = endpoints.reduce((sum, e) => sum + (e.reachable ? e.latencyMs : 0), 0);
  const avgLatencyMs = reachableCount ? Math.round(totalLatency / reachableCount) : 0;
  return {
    ok: reachableCount === endpoints.length,
    checkedAt: new Date().toISOString(),
    allReachable: reachableCount === endpoints.length,
    reachableCount,
    totalCount: endpoints.length,
    avgLatencyMs,
    endpoints,
  };
}

