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

function getCertAttr(attrs: forge.pki.CertificateField[], keys: string[]): string {
  for (const a of attrs) {
    const t = String(a.type || '');
    const sn = String(a.shortName || '');
    const nm = String(a.name || '');
    if (keys.includes(t) || keys.includes(sn) || keys.includes(nm)) {
      if (typeof a.value === 'string') return a.value.trim();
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
      return `${name}=${escapeRfc2253Value(String(a.value || ''))}`;
    })
    .join(',');
}

export function parseEfirmaCredentials(cerBase64Input: string, keyBase64Input: string, password: string): ParsedEfirma {
  const cleanCerB64 = stripBase64(cerBase64Input);
  if (!cleanCerB64) throw new Error('Certificado SAT (.cer) requerido.');
  if (!keyBase64Input) throw new Error('Llave privada SAT (.key) requerida.');
  if (!password) throw new Error('Contraseña de la llave privada (.key) requerida.');

  const cerDer = forge.util.decode64(cleanCerB64);
  let cert: forge.pki.Certificate;
  try {
    const asn1 = forge.asn1.fromDer(cerDer);
    cert = forge.pki.certificateFromAsn1(asn1);
  } catch {
    throw new Error('No se pudo leer el certificado .cer como X.509 DER válido.');
  }

  const keyRaw = Buffer.from(stripBase64(keyBase64Input), 'base64');
  const keyTextProbe = keyRaw.subarray(0, 64).toString('utf8');
  let privateKey: forge.pki.rsa.PrivateKey;
  try {
    if (keyTextProbe.includes('-----BEGIN')) {
      const p = forge.pki.decryptRsaPrivateKey(keyRaw.toString('utf8'), password);
      if (!p) throw new Error('Contraseña incorrecta para clave PEM.');
      privateKey = p;
    } else {
      const keyAsn1 = forge.asn1.fromDer(forge.util.createBuffer(keyRaw.toString('binary'), 'raw'));
      const dec = forge.pki.decryptPrivateKeyInfo(keyAsn1, password);
      if (!dec) throw new Error('Contraseña incorrecta o llave privada .key PKCS#8 inválida.');
      privateKey = forge.pki.privateKeyFromAsn1(dec) as forge.pki.rsa.PrivateKey;
    }
  } catch (err) {
    throw new Error(err instanceof Error ? err.message : 'Contraseña incorrecta o archivo .key inválido.');
  }

  // Verify public key of .cer matches private key of .key
  const testMd = forge.md.sha256.create();
  testMd.update('SAT_KEY_MATCH_CHECK', 'utf8');
  const testSig = privateKey.sign(testMd);
  const pubKey = cert.publicKey as forge.pki.rsa.PublicKey;
  const vMd = forge.md.sha256.create();
  vMd.update('SAT_KEY_MATCH_CHECK', 'utf8');
  if (!pubKey.verify(vMd.digest().bytes(), testSig)) {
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
    privateKeyPem: forge.pki.privateKeyToPem(privateKey),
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

function postSoapXml(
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

    const headers: Record<string, string | number> = {
      'Content-Type': 'text/xml; charset=utf-8',
      'Content-Length': Buffer.byteLength(xmlBody, 'utf8'),
      SOAPAction: soapAction,
      'User-Agent': 'SanchezConsultingPro/1.0',
    };
    if (authToken) {
      headers.Authorization = `WRAP access_token="${authToken}"`;
    }

    const req = https.request(
      {
        hostname: parsed.hostname,
        port: 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        headers,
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
      req.destroy(new Error('Tiempo de espera agotado al conectar con los servidores del SAT.'));
    });
    req.on('error', (err) => reject(err));
    req.write(xmlBody, 'utf8');
    req.end();
  });
}

function extractXmlTag(xml: string, tagName: string): string {
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[a-zA-Z0-9_-]+:)?${tagName}>`, 'i');
  const m = xml.match(re);
  return m ? m[1].trim() : '';
}

function extractXmlTags(xml: string, tagName: string): string[] {
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[a-zA-Z0-9_-]+:)?${tagName}>`, 'gi');
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    if (m[1] && m[1].trim()) out.push(m[1].trim());
  }
  return out;
}

function extractXmlAttr(xml: string, attrName: string): string {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*"([^"]*)"`, 'i');
  const m = xml.match(re);
  return m ? m[1] : '';
}

function checkSoapFault(xml: string): string | null {
  if (/<(?:[a-zA-Z0-9_-]+:)?Fault\b/i.test(xml)) {
    const faultString = extractXmlTag(xml, 'faultstring') || extractXmlTag(xml, 'Text') || 'Error SOAP reportado por el SAT.';
    const faultCode = extractXmlTag(xml, 'faultcode') || extractXmlTag(xml, 'Value');
    return faultCode ? `${faultCode}: ${faultString}` : faultString;
  }
  return null;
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
  const fault = checkSoapFault(resp.body);
  if (fault) throw new Error(`SAT SolicitaDescarga (${params.direction}): ${fault}`);

  const resultTag = isEmitidos ? 'SolicitaDescargaEmitidosResult' : 'SolicitaDescargaRecibidosResult';
  const resFragment = resp.body.match(new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${resultTag}[^>]*>`, 'i'))?.[0] || resp.body;

  const idSolicitud = extractXmlAttr(resFragment, 'IdSolicitud');
  const codEstatus = extractXmlAttr(resFragment, 'CodEstatus');
  const mensaje = extractXmlAttr(resFragment, 'Mensaje');

  if (!idSolicitud) {
    throw new Error(`SAT rechazó la solicitud (${params.direction}) [${codEstatus || resp.status}]: ${mensaje || 'Sin IdSolicitud devuelto.'}`);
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
    'http://DescargaMasivaTerceros.sat.gob.mx/IDescargaMasivaService/Descargar',
    envelope,
    params.token
  );
  const fault = checkSoapFault(resp.body);
  if (fault) throw new Error(`SAT Descargar Paquete: ${fault}`);

  const headerTag = resp.body.match(/<(?:[a-zA-Z0-9_-]+:)?RespuestaDescargaMasivaTercerosSalida[^>]*>/i)?.[0] || resp.body;
  const codEstatus = extractXmlAttr(headerTag, 'CodEstatus');
  const mensaje = extractXmlAttr(headerTag, 'Mensaje');
  const pkgB64 = extractXmlTag(resp.body, 'Paquete');
  if (!pkgB64) {
    throw new Error(`El SAT no devolvió contenido ZIP para el paquete ${params.idPaquete} [${codEstatus}]: ${mensaje}`);
  }

  const zip = await JSZip.loadAsync(Buffer.from(pkgB64, 'base64'));
  const files: Array<{ fileName: string; xml: string }> = [];
  for (const [name, entry] of Object.entries(zip.files)) {
    if (!entry.dir && name.toLowerCase().endsWith('.xml')) {
      const xml = await entry.async('string');
      files.push({ fileName: name, xml });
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
