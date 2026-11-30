import { CfdiClassification, CfdiRecord } from '../types/accounting';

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

function toNumber(val: string): number {
  const num = parseFloat(val);
  return Number.isFinite(num) ? num : 0;
}

export function classifyCfdi(
  record: Omit<CfdiRecord, 'classification' | 'hasRepPayment'>,
  entityRfc: string,
  paidByRepSet: Set<string>
): { classification: CfdiClassification; hasRepPayment: boolean } {
  const normEntity = entityRfc.trim().toUpperCase();
  const isEmitter = record.rfcEmisor.trim().toUpperCase() === normEntity;
  const isReceiver = record.rfcReceptor.trim().toUpperCase() === normEntity;
  const hasRepPayment = paidByRepSet.has(record.uuid.toUpperCase());

  if (record.tipoComprobante === 'P') {
    return { classification: CfdiClassification.COMPLEMENTO_PAGO, hasRepPayment: false };
  }

  if (record.tipoComprobante === 'E') {
    return { classification: CfdiClassification.EGRESO_NOTA_CREDITO, hasRepPayment: false };
  }

  if (record.tipoComprobante === 'I') {
    if (isEmitter) {
      if (record.metodoPago === 'PUE' || hasRepPayment) {
        return { classification: CfdiClassification.INGRESO_COBRADO, hasRepPayment };
      }
      return { classification: CfdiClassification.INGRESO_PPD, hasRepPayment: false };
    }
    if (isReceiver || !isEmitter) {
      return { classification: CfdiClassification.GASTO_DEDUCIBLE, hasRepPayment };
    }
  }

  return { classification: CfdiClassification.OTRO, hasRepPayment };
}

export function reclassifyAllCfdis(records: CfdiRecord[], entityRfc: string): CfdiRecord[] {
  const paidByRepSet = new Set<string>();
  for (const r of records) {
    if (r.tipoComprobante === 'P') {
      for (const uid of r.paidUuids) {
        paidByRepSet.add(uid.toUpperCase());
      }
    }
  }

  return records.map((rec) => {
    const { classification, hasRepPayment } = classifyCfdi(rec, entityRfc, paidByRepSet);
    return {
      ...rec,
      classification,
      hasRepPayment,
    };
  });
}

export function parseCfdiXml(
  xmlString: string,
  fileName: string,
  entityRfc: string
): CfdiRecord {
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlString, 'application/xml');

  const parseError = xmlDoc.querySelector('parsererror');
  if (parseError) {
    throw new Error(`El archivo "${fileName}" no contiene un XML válido.`);
  }

  const comprobante = findElementsByLocalName(xmlDoc, 'Comprobante')[0];
  if (!comprobante) {
    throw new Error(`El archivo "${fileName}" no corresponde a un CFDI (falta nodo Comprobante).`);
  }

  const emisor = findElementsByLocalName(xmlDoc, 'Emisor')[0] ?? null;
  const receptor = findElementsByLocalName(xmlDoc, 'Receptor')[0] ?? null;
  const timbre = findElementsByLocalName(xmlDoc, 'TimbreFiscalDigital')[0] ?? null;
  const conceptos = findElementsByLocalName(xmlDoc, 'Concepto');

  // Extract root-level Impuestos node (direct child of Comprobante when available)
  let rootImpuestos: Element | null = null;
  for (let i = 0; i < comprobante.children.length; i++) {
    const child = comprobante.children[i];
    const local = (child.localName || child.tagName.split(':').pop() || '').toLowerCase();
    if (local === 'impuestos') {
      rootImpuestos = child;
      break;
    }
  }

  let ivaTrasladado = 0;
  let retencionIsr = 0;
  let retencionIva = 0;

  if (rootImpuestos) {
    const traslados = findElementsByLocalName(rootImpuestos, 'Traslado');
    for (const t of traslados) {
      const imp = getAttr(t, 'Impuesto');
      if (imp === '002' || imp.toUpperCase() === 'IVA') {
        ivaTrasladado += toNumber(getAttr(t, 'Importe'));
      }
    }
    const retenciones = findElementsByLocalName(rootImpuestos, 'Retencion');
    for (const r of retenciones) {
      const imp = getAttr(r, 'Impuesto');
      const val = toNumber(getAttr(r, 'Importe'));
      if (imp === '001' || imp.toUpperCase() === 'ISR') {
        retencionIsr += val;
      } else if (imp === '002' || imp.toUpperCase() === 'IVA') {
        retencionIva += val;
      }
    }
  } else {
    // Fallback if root Impuestos is omitted (rare in CFDI 4.0)
    const traslados = findElementsByLocalName(xmlDoc, 'Traslado');
    for (const t of traslados) {
      if (getAttr(t, 'Impuesto') === '002') {
        ivaTrasladado += toNumber(getAttr(t, 'Importe'));
      }
    }
  }

  // Payment complement DoctoRelacionado UUIDs
  const doctos = findElementsByLocalName(xmlDoc, 'DoctoRelacionado');
  const paidUuids: string[] = [];
  for (const d of doctos) {
    const idDoc = getAttr(d, 'IdDocumento');
    if (idDoc) paidUuids.push(idDoc.toUpperCase());
  }

  const tipoComprobante = getAttr(comprobante, 'TipoDeComprobante').toUpperCase();
  const uuid = getAttr(timbre, 'UUID').toUpperCase() || `SIN-UUID-${Date.now()}`;
  const fechaRaw = getAttr(comprobante, 'Fecha');
  const fecha = fechaRaw ? fechaRaw.slice(0, 10) : new Date().toISOString().slice(0, 10);

  const baseRecord: Omit<CfdiRecord, 'classification' | 'hasRepPayment'> = {
    id: `${uuid}_${Math.random().toString(36).slice(2, 7)}`,
    fileName,
    uuid,
    version: getAttr(comprobante, 'Version', 'version') || '4.0',
    fecha,
    tipoComprobante: tipoComprobante || 'I',
    rfcEmisor: getAttr(emisor, 'Rfc').toUpperCase(),
    nombreEmisor: getAttr(emisor, 'Nombre') || 'Emisor sin razón social',
    rfcReceptor: getAttr(receptor, 'Rfc').toUpperCase(),
    nombreReceptor: getAttr(receptor, 'Nombre') || 'Receptor sin razón social',
    subtotal: toNumber(getAttr(comprobante, 'SubTotal')),
    descuento: toNumber(getAttr(comprobante, 'Descuento')),
    ivaTrasladado: Number(ivaTrasladado.toFixed(2)),
    retencionIsr: Number(retencionIsr.toFixed(2)),
    retencionIva: Number(retencionIva.toFixed(2)),
    total: toNumber(getAttr(comprobante, 'Total')),
    metodoPago: getAttr(comprobante, 'MetodoPago').toUpperCase() || (tipoComprobante === 'P' ? 'REP' : 'PUE'),
    formaPago: getAttr(comprobante, 'FormaPago') || (tipoComprobante === 'P' ? '99' : '03'),
    usoCfdi: getAttr(receptor, 'UsoCFDI') || 'G03',
    moneda: getAttr(comprobante, 'Moneda') || 'MXN',
    tipoCambio: toNumber(getAttr(comprobante, 'TipoCambio')) || 1,
    paidUuids,
    conceptoPrincipal:
      getAttr(conceptos[0] ?? null, 'Descripcion') ||
      (tipoComprobante === 'P' ? 'Recepción de Pagos (Complemento 2.0)' : 'Servicios profesionales / Operación'),
  };

  const { classification, hasRepPayment } = classifyCfdi(
    baseRecord,
    entityRfc,
    new Set()
  );

  return {
    ...baseRecord,
    classification,
    hasRepPayment,
  };
}

export function generateDemoCfdiXmlBatch(entityRfc: string, entityName: string, period: string): Array<{ fileName: string; xml: string }> {
  const ym = period || '2026-11';
  const rfc = entityRfc.trim().toUpperCase() || 'SCP250915SA9';
  const name = entityName.trim() || 'SANCHEZ CONSULTING AND PROJECTIONS';

  return [
    {
      fileName: `CFDI40_INGRESO_PUE_${ym}_001.xml`,
      xml: `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Serie="SCP" Folio="1042" Fecha="${ym}-05T11:20:00" FormaPago="03" SubTotal="85000.00" Moneda="MXN" Total="98600.00" TipoDeComprobante="I" Exportacion="01" MetodoPago="PUE" LugarExpedicion="06600">
  <cfdi:Emisor Rfc="${rfc}" Nombre="${name}" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="GIC180412AB4" Nombre="GRUPO INDUSTRIAL CENTRO SA DE CV" DomicilioFiscalReceptor="06700" RegimenFiscalReceptor="601" UsoCFDI="G03"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="84111500" Cantidad="1" ClaveUnidad="E48" Descripcion="Asesoría fiscal estratégica y proyección financiera mensual" ValorUnitario="85000.00" Importe="85000.00" ObjetoImp="02"/>
  </cfdi:Conceptos>
  <cfdi:Impuestos TotalImpuestosTrasladados="13600.00">
    <cfdi:Traslados>
      <cfdi:Traslado Base="85000.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="13600.00"/>
    </cfdi:Traslados>
  </cfdi:Impuestos>
  <cfdi:Complemento>
    <tfd:TimbreFiscalDigital Version="1.1" UUID="A1F49E20-8B31-4C19-9D22-104200000001" FechaTimbrado="${ym}-05T11:20:14"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`,
    },
    {
      fileName: `CFDI40_INGRESO_PPD_${ym}_002.xml`,
      xml: `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Serie="SCP" Folio="1043" Fecha="${ym}-08T09:45:00" FormaPago="99" SubTotal="120000.00" Moneda="MXN" Total="139200.00" TipoDeComprobante="I" Exportacion="01" MetodoPago="PPD" LugarExpedicion="06600">
  <cfdi:Emisor Rfc="${rfc}" Nombre="${name}" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="MNO200105KL9" Nombre="MANUFACTURAS DEL NORTE SAPI DE CV" DomicilioFiscalReceptor="64000" RegimenFiscalReceptor="601" UsoCFDI="G03"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="80101500" Cantidad="1" ClaveUnidad="E48" Descripcion="Auditoría integral de control interno y cumplimiento NIF" ValorUnitario="120000.00" Importe="120000.00" ObjetoImp="02"/>
  </cfdi:Conceptos>
  <cfdi:Impuestos TotalImpuestosTrasladados="19200.00">
    <cfdi:Traslados>
      <cfdi:Traslado Base="120000.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="19200.00"/>
    </cfdi:Traslados>
  </cfdi:Impuestos>
  <cfdi:Complemento>
    <tfd:TimbreFiscalDigital Version="1.1" UUID="B2C81D14-5A72-4E44-8A10-104300000002" FechaTimbrado="${ym}-08T09:45:08"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`,
    },
    {
      fileName: `CFDI40_REP_PAGO_${ym}_003.xml`,
      xml: `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:pago20="http://www.sat.gob.mx/Pagos20" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Serie="REP" Folio="312" Fecha="${ym}-15T16:10:00" SubTotal="0" Moneda="XXX" Total="0" TipoDeComprobante="P" Exportacion="01" LugarExpedicion="06600">
  <cfdi:Emisor Rfc="${rfc}" Nombre="${name}" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="MNO200105KL9" Nombre="MANUFACTURAS DEL NORTE SAPI DE CV" DomicilioFiscalReceptor="64000" RegimenFiscalReceptor="601" UsoCFDI="CP01"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="84111506" Cantidad="1" ClaveUnidad="ACT" Descripcion="Pago" ValorUnitario="0" Importe="0" ObjetoImp="01"/>
  </cfdi:Conceptos>
  <cfdi:Complemento>
    <pago20:Pagos Version="2.0">
      <pago20:Pago FechaPago="${ym}-15T12:00:00" FormaDePagoP="03" MonedaP="MXN" Monto="139200.00">
        <pago20:DoctoRelacionado IdDocumento="B2C81D14-5A72-4E44-8A10-104300000002" MonedaDR="MXN" NumParcialidad="1" ImpSaldoAnt="139200.00" ImpPagado="139200.00" ImpSaldoInsoluto="0.00"/>
      </pago20:Pago>
    </pago20:Pagos>
    <tfd:TimbreFiscalDigital Version="1.1" UUID="C3D92A88-1122-4B33-9F01-031200000003" FechaTimbrado="${ym}-15T16:10:09"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`,
    },
    {
      fileName: `CFDI40_INGRESO_PPD_ABIERTA_${ym}_004.xml`,
      xml: `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Serie="SCP" Folio="1044" Fecha="${ym}-21T14:00:00" FormaPago="99" SubTotal="45000.00" Moneda="MXN" Total="52200.00" TipoDeComprobante="I" Exportacion="01" MetodoPago="PPD" LugarExpedicion="06600">
  <cfdi:Emisor Rfc="${rfc}" Nombre="${name}" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="LOG190722TT1" Nombre="LOGISTICA AVANZADA PACIFICO SA DE CV" DomicilioFiscalReceptor="44100" RegimenFiscalReceptor="601" UsoCFDI="G03"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="84111500" Cantidad="1" ClaveUnidad="E48" Descripcion="Dictamen financiero y valuación de flujos proyectados" ValorUnitario="45000.00" Importe="45000.00" ObjetoImp="02"/>
  </cfdi:Conceptos>
  <cfdi:Impuestos TotalImpuestosTrasladados="7200.00">
    <cfdi:Traslados>
      <cfdi:Traslado Base="45000.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="7200.00"/>
    </cfdi:Traslados>
  </cfdi:Impuestos>
  <cfdi:Complemento>
    <tfd:TimbreFiscalDigital Version="1.1" UUID="D4E10F55-4455-4D66-8E11-104400000004" FechaTimbrado="${ym}-21T14:00:12"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`,
    },
    {
      fileName: `CFDI40_GASTO_HONORARIOS_${ym}_005.xml`,
      xml: `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Serie="HON" Folio="88" Fecha="${ym}-12T10:30:00" FormaPago="03" SubTotal="28000.00" Moneda="MXN" Total="26693.33" TipoDeComprobante="I" Exportacion="01" MetodoPago="PUE" LugarExpedicion="03100">
  <cfdi:Emisor Rfc="VARM880514H22" Nombre="MARIANA VARGAS MENDOZA" RegimenFiscal="612"/>
  <cfdi:Receptor Rfc="${rfc}" Nombre="${name}" DomicilioFiscalReceptor="06600" RegimenFiscalReceptor="601" UsoCFDI="G03"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="80121600" Cantidad="1" ClaveUnidad="E48" Descripcion="Servicios legales corporativos y revisión contractual" ValorUnitario="28000.00" Importe="28000.00" ObjetoImp="02"/>
  </cfdi:Conceptos>
  <cfdi:Impuestos TotalImpuestosTrasladados="4480.00" TotalImpuestosRetenidos="5786.67">
    <cfdi:Retenciones>
      <cfdi:Retencion Impuesto="001" Importe="2800.00"/>
      <cfdi:Retencion Impuesto="002" Importe="2986.67"/>
    </cfdi:Retenciones>
    <cfdi:Traslados>
      <cfdi:Traslado Base="28000.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="4480.00"/>
    </cfdi:Traslados>
  </cfdi:Impuestos>
  <cfdi:Complemento>
    <tfd:TimbreFiscalDigital Version="1.1" UUID="E5F22B99-7788-4A11-B233-008800000005" FechaTimbrado="${ym}-12T10:30:11"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`,
    },
    {
      fileName: `CFDI40_GASTO_TECNOLOGIA_${ym}_006.xml`,
      xml: `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Serie="TEC" Folio="509" Fecha="${ym}-18T17:15:00" FormaPago="04" SubTotal="16500.00" Moneda="MXN" Total="19140.00" TipoDeComprobante="I" Exportacion="01" MetodoPago="PUE" LugarExpedicion="11560">
  <cfdi:Emisor Rfc="SNT170319PL0" Nombre="SOLUCIONES EN LA NUBE TECNOLOGICA SA DE CV" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="${rfc}" Nombre="${name}" DomicilioFiscalReceptor="06600" RegimenFiscalReceptor="601" UsoCFDI="G03"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="43232400" Cantidad="1" ClaveUnidad="E48" Descripcion="Licenciamiento anual ERP contable y timbrado digital" ValorUnitario="16500.00" Importe="16500.00" ObjetoImp="02"/>
  </cfdi:Conceptos>
  <cfdi:Impuestos TotalImpuestosTrasladados="2640.00">
    <cfdi:Traslados>
      <cfdi:Traslado Base="16500.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="2640.00"/>
    </cfdi:Traslados>
  </cfdi:Impuestos>
  <cfdi:Complemento>
    <tfd:TimbreFiscalDigital Version="1.1" UUID="F6A33C77-9900-4E22-C344-050900000006" FechaTimbrado="${ym}-18T17:15:05"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`,
    },
  ];
}

export function generateInvalidDemoCfdiXml(entityRfc: string, period: string): {
  fileName: string;
  xml: string;
} {
  const ym = period || '2026-11';
  const rfc = entityRfc.trim().toUpperCase() || 'SCP250915SA9';
  return {
    fileName: `CFDI_NO_VALIDO_ESQUEMA_33_${ym}.xml`,
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/3" Version="3.3" Fecha="${ym}-19T10:00:00" FormaPago="03" SubTotal="10000.00" Moneda="MXN" Total="11600.00" TipoDeComprobante="I" MetodoPago="PPD" LugarExpedicion="06600">
  <cfdi:Emisor Rfc="${rfc}" Nombre="PROVEEDOR SIN REGIMEN"/>
  <cfdi:Receptor Rfc="XAXX010101000" Nombre="" UsoCFDI="G03"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="84111500" Cantidad="1" ClaveUnidad="E48" Descripcion="Servicio sin ObjetoImp" ValorUnitario="10000.00" Importe="10000.00"/>
  </cfdi:Conceptos>
</cfdi:Comprobante>`,
  };
}
