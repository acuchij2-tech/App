import forge from 'node-forge';
import {
  BalanceSheet,
  CertificateInfo,
  EfirmaSignatureResult,
  FirmIdentity,
  IncomeStatement,
  TaxDetermination,
} from '../types/accounting';

function bytesToForgeBuffer(bytes: Uint8Array): forge.util.ByteStringBuffer {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return forge.util.createBuffer(binary, 'raw');
}

function hexToSatSerial(hexSerial: string): string {
  const clean = hexSerial.replace(/[^0-9a-fA-F]/g, '');
  if (clean.length % 2 !== 0 || clean.length < 16) return clean.toUpperCase();
  let ascii = '';
  for (let i = 0; i < clean.length; i += 2) {
    const code = parseInt(clean.slice(i, i + 2), 16);
    if (code >= 48 && code <= 57) {
      ascii += String.fromCharCode(code);
    } else {
      return clean.toUpperCase();
    }
  }
  return ascii || clean.toUpperCase();
}

function getAttrValue(
  attributes: forge.pki.CertificateField[],
  oidOrShort: string[]
): string {
  for (const attr of attributes) {
    if (
      (attr.type && oidOrShort.includes(attr.type)) ||
      (attr.shortName && oidOrShort.includes(attr.shortName)) ||
      (attr.name && oidOrShort.includes(attr.name))
    ) {
      if (typeof attr.value === 'string') return attr.value.trim();
    }
  }
  return '';
}

function extractRfcAndCurp(cert: forge.pki.Certificate): { rfc: string; curp: string } {
  const attrs = cert.subject.attributes;
  const uniqueId = getAttrValue(attrs, ['2.5.4.45', 'x500UniqueIdentifier']);
  const serialAttr = getAttrValue(attrs, ['2.5.4.5', 'serialNumber']);

  let rfc = '';
  let curp = '';

  const rfcMatch = (uniqueId + ' ' + serialAttr).match(/[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}/i);
  if (rfcMatch) rfc = rfcMatch[0].toUpperCase();

  const curpMatch = (serialAttr + ' ' + uniqueId).match(
    /[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d/i
  );
  if (curpMatch) curp = curpMatch[0].toUpperCase();

  return {
    rfc: rfc || uniqueId || 'No especificado en certificado',
    curp: curp || (serialAttr && serialAttr !== rfc ? serialAttr : 'No aplica / No presente'),
  };
}

export function parseSatCertificate(bytes: Uint8Array, fileName: string): CertificateInfo {
  try {
    let cert: forge.pki.Certificate;
    const textProbe = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 64));

    if (textProbe.includes('-----BEGIN CERTIFICATE-----')) {
      const pem = new TextDecoder('utf-8').decode(bytes);
      cert = forge.pki.certificateFromPem(pem);
    } else {
      const derBuffer = bytesToForgeBuffer(bytes);
      const asn1 = forge.asn1.fromDer(derBuffer);
      cert = forge.pki.certificateFromAsn1(asn1);
    }

    const commonName =
      getAttrValue(cert.subject.attributes, ['CN', '2.5.4.3', 'commonName']) ||
      'Titular no especificado';
    const issuerCn =
      getAttrValue(cert.issuer.attributes, ['CN', '2.5.4.3', 'commonName']) ||
      'Autoridad Certificadora';

    const { rfc, curp } = extractRfcAndCurp(cert);
    const serialNumberHex = cert.serialNumber.toUpperCase();
    const serialNumberSat = hexToSatSerial(serialNumberHex);

    const now = new Date();
    const validFrom = cert.validity.notBefore.toISOString();
    const validTo = cert.validity.notAfter.toISOString();
    const isCurrentlyValid =
      now >= cert.validity.notBefore && now <= cert.validity.notAfter;

    const publicKeyPem = forge.pki.publicKeyToPem(cert.publicKey);

    return {
      fileName,
      commonName,
      rfc,
      curp,
      serialNumberHex,
      serialNumberSat,
      issuerCn,
      validFrom,
      validTo,
      isCurrentlyValid,
      publicKeyPem,
    };
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : 'Formato ASN.1 inválido';
    throw new Error(
      `No se pudo leer el certificado .cer (${fileName}). Verifique que sea un archivo X.509 DER/PEM válido del SAT. Detalle: ${detail}`
    );
  }
}

export function decryptSatPrivateKey(
  keyBytes: Uint8Array,
  password: string
): forge.pki.rsa.PrivateKey {
  if (!password) {
    throw new Error('Ingrese la contraseña de su clave privada (.key).');
  }

  try {
    const textProbe = new TextDecoder('utf-8', { fatal: false }).decode(keyBytes.subarray(0, 64));
    if (textProbe.includes('-----BEGIN')) {
      const pem = new TextDecoder('utf-8').decode(keyBytes);
      const priv = forge.pki.decryptRsaPrivateKey(pem, password);
      if (!priv) {
        throw new Error('Contraseña incorrecta para la llave PEM.');
      }
      return priv as forge.pki.rsa.PrivateKey;
    }

    const derBuffer = bytesToForgeBuffer(keyBytes);
    const asn1 = forge.asn1.fromDer(derBuffer);
    const decryptedInfo = forge.pki.decryptPrivateKeyInfo(asn1, password);
    if (!decryptedInfo) {
      throw new Error(
        'Contraseña incorrecta o algoritmo de cifrado no reconocido en el archivo .key.'
      );
    }
    return forge.pki.privateKeyFromAsn1(decryptedInfo) as forge.pki.rsa.PrivateKey;
  } catch (err: unknown) {
    if (err instanceof Error && err.message.includes('Contraseña')) {
      throw err;
    }
    throw new Error(
      'No fue posible desencriptar el archivo .key. Verifique que corresponda a una clave privada PKCS#8 válida y que la contraseña sea correcta.'
    );
  }
}

export function sha256Hex(text: string): string {
  const md = forge.md.sha256.create();
  md.update(text, 'utf8');
  return md.digest().toHex().toUpperCase();
}

export function signFinancialDeliverable(params: {
  certInfo: CertificateInfo;
  keyBytes: Uint8Array;
  password: string;
  identity: FirmIdentity;
  taxes: TaxDetermination;
  incomeStatement: IncomeStatement;
  balanceSheet: BalanceSheet;
  dictamenText: string;
}): EfirmaSignatureResult {
  const privateKey = decryptSatPrivateKey(params.keyBytes, params.password);
  const signedAtIso = new Date().toISOString();
  const documentHashSha256 = sha256Hex(params.dictamenText);

  const cadenaOriginal = [
    '',
    '',
    '1.0',
    params.identity.firmRfc.trim().toUpperCase(),
    params.identity.firmName.trim().toUpperCase(),
    params.identity.consultantName.trim().toUpperCase(),
    params.identity.clientRfc.trim().toUpperCase(),
    params.identity.fiscalPeriod,
    params.taxes.regime,
    params.taxes.ingresosCobradosSubtotal.toFixed(2),
    params.taxes.gastosDeduciblesSubtotal.toFixed(2),
    params.taxes.isrNetoAPagar.toFixed(2),
    params.taxes.ivaNetoAPagar.toFixed(2),
    params.incomeStatement.utilidadNeta.toFixed(2),
    params.balanceSheet.totalActivo.toFixed(2),
    params.certInfo.serialNumberSat,
    params.certInfo.rfc,
    signedAtIso,
    documentHashSha256,
    '',
    '',
  ].join('|');

  const md = forge.md.sha256.create();
  md.update(cadenaOriginal, 'utf8');
  const signatureBytes = privateKey.sign(md);
  const selloDigital = forge.util.encode64(signatureBytes);

  // Verify mathematical correspondence between .cer public key and .key signature
  const publicKey = forge.pki.publicKeyFromPem(params.certInfo.publicKeyPem) as forge.pki.rsa.PublicKey;
  const verifyMd = forge.md.sha256.create();
  verifyMd.update(cadenaOriginal, 'utf8');
  const verifiedLocally = publicKey.verify(verifyMd.digest().bytes(), signatureBytes);

  if (!verifiedLocally) {
    throw new Error(
      'La llave privada (.key) no corresponde criptográficamente al certificado (.cer) cargado.'
    );
  }

  const timestampHashSha256 = sha256Hex(`${signedAtIso}|${cadenaOriginal}|${selloDigital}`);

  return {
    signedAtIso,
    cadenaOriginal,
    selloDigital,
    timestampHashSha256,
    documentHashSha256,
    verifiedLocally,
    certificate: params.certInfo,
  };
}

export function generateLocalTestEfirma(params: {
  name: string;
  rfc: string;
  curp: string;
  password: string;
}): {
  cerBytes: Uint8Array;
  keyBytes: Uint8Array;
  cerFileName: string;
  keyFileName: string;
} {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;

  // SAT 20-digit ASCII serial encoded as hex
  const satSerialAscii = '00001000000509241872';
  cert.serialNumber = Array.from(satSerialAscii)
    .map((ch) => ch.charCodeAt(0).toString(16).padStart(2, '0'))
    .join('');

  const now = new Date();
  cert.validity.notBefore = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  cert.validity.notAfter = new Date(now.getTime() + 4 * 365 * 24 * 60 * 60 * 1000);

  const attrs: forge.pki.CertificateField[] = [
    { name: 'commonName', value: params.name },
    { type: '2.5.4.45', value: params.rfc.toUpperCase() },
    { type: '2.5.4.5', value: params.curp.toUpperCase() },
    { name: 'countryName', value: 'MX' },
    { name: 'organizationName', value: 'SANCHEZ CONSULTING AND PROJECTIONS' },
  ];

  cert.setSubject(attrs);
  cert.setIssuer([
    { name: 'commonName', value: 'A.C. del Servicio de Administración Tributaria (Prueba Local)' },
    { name: 'countryName', value: 'MX' },
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());

  const certAsn1 = forge.pki.certificateToAsn1(cert);
  const certDerStr = forge.asn1.toDer(certAsn1).getBytes();
  const cerBytes = new Uint8Array(certDerStr.length);
  for (let i = 0; i < certDerStr.length; i++) {
    cerBytes[i] = certDerStr.charCodeAt(i);
  }

  const rsaPrivateKey = forge.pki.privateKeyToAsn1(keys.privateKey);
  const pkcs8 = forge.pki.wrapRsaPrivateKey(rsaPrivateKey);
  const encryptedPkcs8 = forge.pki.encryptPrivateKeyInfo(pkcs8, params.password, {
    algorithm: 'aes256',
  });
  const keyDerStr = forge.asn1.toDer(encryptedPkcs8).getBytes();
  const keyBytes = new Uint8Array(keyDerStr.length);
  for (let i = 0; i < keyDerStr.length; i++) {
    keyBytes[i] = keyDerStr.charCodeAt(i);
  }

  const cleanRfc = params.rfc.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return {
    cerBytes,
    keyBytes,
    cerFileName: `${cleanRfc}_prueba_local.cer`,
    keyFileName: `ClavePrivada_${cleanRfc}_prueba_local.key`,
  };
}
