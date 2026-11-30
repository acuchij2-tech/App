import { CfdiRecord } from '../types/accounting';
import { parseCfdiXml } from './cfdiParser';

export type CfdiValidationStatus = 'VALID' | 'WARNING' | 'INVALID';

export interface CfdiValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  node: string;
  message: string;
}

export interface CfdiVerificationResult {
  id: string;
  fileName: string;
  status: CfdiValidationStatus;
  detectedVersion: string;
  uuid: string;
  rfcEmisor: string;
  rfcReceptor: string;
  total: number;
  issues: CfdiValidationIssue[];
  parsedRecord: CfdiRecord | null;
}

const RFC_REGEX = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/i;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CP_REGEX = /^\d{5}$/;
const FECHA_ISO_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

function getAttr(el: Element | null, ...names: string[]): string {
  if (!el) return '';
  for (const name of names) {
    const val = el.getAttribute(name);
    if (val !== null && val !== undefined) return val;
    const lower = name.toLowerCase();
    for (let i = 0; i < el.attributes.length; i++) {
      const attr = el.attributes[i];
      if (attr.localName.toLowerCase() === lower || attr.name.toLowerCase() === lower) {
        return attr.value;
      }
    }
  }
  return '';
}

function findElementsByLocalName(root: Document | Element, localName: string): Element[] {
  const target = localName.toLowerCase();
  const all = root.getElementsByTagName('*');
  const matches: Element[] = [];
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    const elLocal = (el.localName || el.tagName.split(':').pop() || '').toLowerCase();
    if (elLocal === target) {
      matches.push(el);
    }
  }
  return matches;
}

export function verifyCfdi40Xml(
  xmlString: string,
  fileName: string,
  entityRfc: string
): CfdiVerificationResult {
  const issues: CfdiValidationIssue[] = [];
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlString, 'application/xml');

  const parseError = xmlDoc.querySelector('parsererror');
  if (parseError) {
    return {
      id: `ver_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      fileName,
      status: 'INVALID',
      detectedVersion: 'No legible',
      uuid: '—',
      rfcEmisor: '—',
      rfcReceptor: '—',
      total: 0,
      issues: [
        {
          severity: 'error',
          code: 'XML-001',
          node: 'Documento XML',
          message: 'El archivo no está bien formado (error de sintaxis XML).',
        },
      ],
      parsedRecord: null,
    };
  }

  const comprobante = findElementsByLocalName(xmlDoc, 'Comprobante')[0] ?? null;
  if (!comprobante) {
    return {
      id: `ver_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      fileName,
      status: 'INVALID',
      detectedVersion: 'Desconocida',
      uuid: '—',
      rfcEmisor: '—',
      rfcReceptor: '—',
      total: 0,
      issues: [
        {
          severity: 'error',
          code: 'SAT-001',
          node: 'cfdi:Comprobante',
          message: 'No se encontró el nodo raíz cfdi:Comprobante requerido por el SAT.',
        },
      ],
      parsedRecord: null,
    };
  }

  // 1. Version & Namespace SAT 4.0
  const version = getAttr(comprobante, 'Version', 'version');
  if (version !== '4.0') {
    issues.push({
      severity: 'error',
      code: 'CFDI40-101',
      node: 'cfdi:Comprobante/@Version',
      message: `Se requiere Version="4.0" (el archivo indica "${version || 'vacío'}").`,
    });
  }

  const ns = comprobante.namespaceURI || comprobante.getAttribute('xmlns:cfdi') || '';
  if (ns && !ns.includes('http://www.sat.gob.mx/cfd/4')) {
    issues.push({
      severity: 'error',
      code: 'CFDI40-102',
      node: 'cfdi:Comprobante/@xmlns:cfdi',
      message: `Namespace incorrecto para CFDI 4.0 (${ns}). Se esperaba http://www.sat.gob.mx/cfd/4.`,
    });
  }

  // 2. Comprobante required attributes
  const fecha = getAttr(comprobante, 'Fecha');
  if (!FECHA_ISO_REGEX.test(fecha)) {
    issues.push({
      severity: 'error',
      code: 'CFDI40-103',
      node: 'cfdi:Comprobante/@Fecha',
      message: 'Fecha faltante o fuera del formato ISO 8601 (YYYY-MM-DDTHH:MM:SS).',
    });
  }

  const tipoComprobante = getAttr(comprobante, 'TipoDeComprobante').toUpperCase();
  if (!['I', 'E', 'T', 'N', 'P'].includes(tipoComprobante)) {
    issues.push({
      severity: 'error',
      code: 'CFDI40-104',
      node: 'cfdi:Comprobante/@TipoDeComprobante',
      message: `TipoDeComprobante inválido ("${tipoComprobante || 'vacío'}"). Valores válidos: I, E, T, N, P.`,
    });
  }

  const lugarExpedicion = getAttr(comprobante, 'LugarExpedicion');
  if (!CP_REGEX.test(lugarExpedicion)) {
    issues.push({
      severity: 'error',
      code: 'CFDI40-105',
      node: 'cfdi:Comprobante/@LugarExpedicion',
      message: 'LugarExpedicion debe ser un código postal mexicano válido de 5 dígitos.',
    });
  }

  const exportacion = getAttr(comprobante, 'Exportacion');
  if (!['01', '02', '03', '04'].includes(exportacion)) {
    issues.push({
      severity: 'error',
      code: 'CFDI40-106',
      node: 'cfdi:Comprobante/@Exportacion',
      message: 'Falta el atributo obligatorio Exportacion (01, 02, 03 o 04) exigido en CFDI 4.0.',
    });
  }

  const moneda = getAttr(comprobante, 'Moneda');
  if (!moneda || moneda.length !== 3) {
    issues.push({
      severity: 'error',
      code: 'CFDI40-107',
      node: 'cfdi:Comprobante/@Moneda',
      message: 'Atributo Moneda faltante o inválido (clave ISO de 3 letras, ej. MXN o XXX).',
    });
  }

  const subTotalRaw = getAttr(comprobante, 'SubTotal');
  const totalRaw = getAttr(comprobante, 'Total');
  const subTotalNum = parseFloat(subTotalRaw);
  const totalNum = parseFloat(totalRaw);
  if (!Number.isFinite(subTotalNum) || !Number.isFinite(totalNum)) {
    issues.push({
      severity: 'error',
      code: 'CFDI40-108',
      node: 'cfdi:Comprobante/@SubTotal|Total',
      message: 'SubTotal o Total no tienen un valor numérico válido.',
    });
  }

  const metodoPago = getAttr(comprobante, 'MetodoPago').toUpperCase();
  const formaPago = getAttr(comprobante, 'FormaPago');
  if (tipoComprobante === 'I' || tipoComprobante === 'E') {
    if (!['PUE', 'PPD'].includes(metodoPago)) {
      issues.push({
        severity: 'error',
        code: 'CFDI40-109',
        node: 'cfdi:Comprobante/@MetodoPago',
        message: 'Para comprobantes tipo I/E, MetodoPago debe ser PUE o PPD.',
      });
    }
    if (!/^\d{2}$/.test(formaPago)) {
      issues.push({
        severity: 'error',
        code: 'CFDI40-110',
        node: 'cfdi:Comprobante/@FormaPago',
        message: 'Para comprobantes tipo I/E, FormaPago debe ser una clave SAT de 2 dígitos.',
      });
    } else if (metodoPago === 'PPD' && formaPago !== '99') {
      issues.push({
        severity: 'error',
        code: 'CFDI40-111',
        node: 'cfdi:Comprobante/@FormaPago',
        message: `Regla SAT: Cuando MetodoPago="PPD", FormaPago debe ser "99" (actual: "${formaPago}").`,
      });
    } else if (metodoPago === 'PUE' && formaPago === '99') {
      issues.push({
        severity: 'warning',
        code: 'CFDI40-W01',
        node: 'cfdi:Comprobante/@FormaPago',
        message: 'MetodoPago="PUE" no debería utilizar FormaPago="99" (Por definir).',
      });
    }
  }

  // 3. Emisor (CFDI 4.0)
  const emisor = findElementsByLocalName(xmlDoc, 'Emisor')[0] ?? null;
  const rfcEmisor = getAttr(emisor, 'Rfc').toUpperCase();
  const nombreEmisor = getAttr(emisor, 'Nombre');
  const regimenEmisor = getAttr(emisor, 'RegimenFiscal');

  if (!emisor) {
    issues.push({
      severity: 'error',
      code: 'CFDI40-201',
      node: 'cfdi:Emisor',
      message: 'Falta el nodo obligatorio cfdi:Emisor.',
    });
  } else {
    if (!RFC_REGEX.test(rfcEmisor)) {
      issues.push({
        severity: 'error',
        code: 'CFDI40-202',
        node: 'cfdi:Emisor/@Rfc',
        message: `RFC del Emisor inválido ("${rfcEmisor || 'vacío'}").`,
      });
    }
    if (!nombreEmisor.trim()) {
      issues.push({
        severity: 'error',
        code: 'CFDI40-203',
        node: 'cfdi:Emisor/@Nombre',
        message: 'En CFDI 4.0 el Nombre o Razón Social del Emisor es obligatorio.',
      });
    }
    if (!/^\d{3}$/.test(regimenEmisor)) {
      issues.push({
        severity: 'error',
        code: 'CFDI40-204',
        node: 'cfdi:Emisor/@RegimenFiscal',
        message: 'RegimenFiscal del Emisor debe ser una clave SAT de 3 dígitos.',
      });
    }
  }

  // 4. Receptor (CFDI 4.0 strict fields)
  const receptor = findElementsByLocalName(xmlDoc, 'Receptor')[0] ?? null;
  const rfcReceptor = getAttr(receptor, 'Rfc').toUpperCase();
  const nombreReceptor = getAttr(receptor, 'Nombre');
  const domicilioReceptor = getAttr(receptor, 'DomicilioFiscalReceptor');
  const regimenReceptor = getAttr(receptor, 'RegimenFiscalReceptor');
  const usoCfdi = getAttr(receptor, 'UsoCFDI');

  if (!receptor) {
    issues.push({
      severity: 'error',
      code: 'CFDI40-301',
      node: 'cfdi:Receptor',
      message: 'Falta el nodo obligatorio cfdi:Receptor.',
    });
  } else {
    if (!RFC_REGEX.test(rfcReceptor)) {
      issues.push({
        severity: 'error',
        code: 'CFDI40-302',
        node: 'cfdi:Receptor/@Rfc',
        message: `RFC del Receptor inválido ("${rfcReceptor || 'vacío'}").`,
      });
    }
    if (!nombreReceptor.trim()) {
      issues.push({
        severity: 'error',
        code: 'CFDI40-303',
        node: 'cfdi:Receptor/@Nombre',
        message: 'En CFDI 4.0 el Nombre del Receptor es obligatorio.',
      });
    }
    if (!CP_REGEX.test(domicilioReceptor)) {
      issues.push({
        severity: 'error',
        code: 'CFDI40-304',
        node: 'cfdi:Receptor/@DomicilioFiscalReceptor',
        message: 'En CFDI 4.0 es obligatorio DomicilioFiscalReceptor (código postal de 5 dígitos).',
      });
    }
    if (!/^\d{3}$/.test(regimenReceptor)) {
      issues.push({
        severity: 'error',
        code: 'CFDI40-305',
        node: 'cfdi:Receptor/@RegimenFiscalReceptor',
        message: 'En CFDI 4.0 es obligatorio RegimenFiscalReceptor (clave SAT de 3 dígitos).',
      });
    }
    if (!usoCfdi) {
      issues.push({
        severity: 'error',
        code: 'CFDI40-306',
        node: 'cfdi:Receptor/@UsoCFDI',
        message: 'Falta el atributo obligatorio UsoCFDI en cfdi:Receptor.',
      });
    }
  }

  // 5. Conceptos & ObjetoImp (CFDI 4.0)
  const conceptos = findElementsByLocalName(xmlDoc, 'Concepto');
  if (conceptos.length === 0) {
    issues.push({
      severity: 'error',
      code: 'CFDI40-401',
      node: 'cfdi:Conceptos',
      message: 'Debe existir al menos un nodo cfdi:Concepto.',
    });
  } else {
    conceptos.forEach((c, idx) => {
      const objImp = getAttr(c, 'ObjetoImp');
      if (!['01', '02', '03', '04'].includes(objImp)) {
        issues.push({
          severity: 'error',
          code: 'CFDI40-402',
          node: `cfdi:Concepto[${idx + 1}]/@ObjetoImp`,
          message: `El Concepto #${idx + 1} requiere atributo ObjetoImp (01, 02, 03 o 04) en CFDI 4.0.`,
        });
      }
      if (!getAttr(c, 'ClaveProdServ') || !getAttr(c, 'Descripcion')) {
        issues.push({
          severity: 'error',
          code: 'CFDI40-403',
          node: `cfdi:Concepto[${idx + 1}]`,
          message: `El Concepto #${idx + 1} carece de ClaveProdServ o Descripcion.`,
        });
      }
    });
  }

  // 6. Complemento de Pago 2.0 validation if TipoDeComprobante === 'P'
  if (tipoComprobante === 'P') {
    const pagosNode = findElementsByLocalName(xmlDoc, 'Pagos')[0] ?? null;
    if (!pagosNode) {
      issues.push({
        severity: 'error',
        code: 'PAGOS20-501',
        node: 'pago20:Pagos',
        message: 'Un CFDI de tipo P debe incluir el complemento pago20:Pagos.',
      });
    } else if (getAttr(pagosNode, 'Version') !== '2.0') {
      issues.push({
        severity: 'error',
        code: 'PAGOS20-502',
        node: 'pago20:Pagos/@Version',
        message: 'Para CFDI 4.0, el Complemento para Recepción de Pagos debe ser Version="2.0".',
      });
    }
    if (subTotalNum !== 0 || totalNum !== 0) {
      issues.push({
        severity: 'error',
        code: 'PAGOS20-503',
        node: 'cfdi:Comprobante/@SubTotal|Total',
        message: 'En un Complemento de Pago (tipo P), SubTotal y Total deben ser 0.',
      });
    }
  }

  // 7. Timbre Fiscal Digital
  const timbre = findElementsByLocalName(xmlDoc, 'TimbreFiscalDigital')[0] ?? null;
  const uuid = getAttr(timbre, 'UUID').toUpperCase();
  if (!timbre) {
    issues.push({
      severity: 'error',
      code: 'TFD-601',
      node: 'tfd:TimbreFiscalDigital',
      message: 'El XML no contiene el nodo TimbreFiscalDigital (comprobante sin timbrar).',
    });
  } else if (!UUID_REGEX.test(uuid)) {
    issues.push({
      severity: 'error',
      code: 'TFD-602',
      node: 'tfd:TimbreFiscalDigital/@UUID',
      message: `UUID inválido en TimbreFiscalDigital ("${uuid || 'vacío'}").`,
    });
  }

  // 8. Arithmetic integrity check + Parse record
  let parsedRecord: CfdiRecord | null = null;
  try {
    parsedRecord = parseCfdiXml(xmlString, fileName, entityRfc);
    if (tipoComprobante !== 'P' && Number.isFinite(subTotalNum) && Number.isFinite(totalNum)) {
      const expectedTotal =
        parsedRecord.subtotal -
        parsedRecord.descuento +
        parsedRecord.ivaTrasladado -
        parsedRecord.retencionIsr -
        parsedRecord.retencionIva;
      if (Math.abs(expectedTotal - parsedRecord.total) > 1.5) {
        issues.push({
          severity: 'warning',
          code: 'ARIT-701',
          node: 'cfdi:Comprobante/@Total',
          message: `Diferencia aritmética detectada: Total declarado (${parsedRecord.total.toFixed(
            2
          )}) difiere del cálculo (${expectedTotal.toFixed(2)}).`,
        });
      }
    }
  } catch {
    parsedRecord = null;
  }

  const hasError = issues.some((i) => i.severity === 'error');
  const hasWarning = issues.some((i) => i.severity === 'warning');
  const status: CfdiValidationStatus = hasError
    ? 'INVALID'
    : hasWarning
    ? 'WARNING'
    : 'VALID';

  return {
    id: `ver_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    fileName,
    status,
    detectedVersion: version || 'Sin versión',
    uuid: uuid || 'Sin UUID',
    rfcEmisor: rfcEmisor || 'Sin RFC',
    rfcReceptor: rfcReceptor || 'Sin RFC',
    total: Number.isFinite(totalNum) ? totalNum : 0,
    issues,
    parsedRecord: hasError ? null : parsedRecord,
  };
}
