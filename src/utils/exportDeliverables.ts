import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  BalanceSheet,
  CfdiRecord,
  EfirmaSignatureResult,
  FirmIdentity,
  IncomeStatement,
  TaxDetermination,
  TrialBalanceRow,
} from '../types/accounting';
import { formatMxn } from './taxEngine';

export function exportCfdiAndWorkpapersToXlsx(params: {
  cfdis: CfdiRecord[];
  taxes: TaxDetermination;
  trialBalance: TrialBalanceRow[];
  identity: FirmIdentity;
}) {
  const wb = XLSX.utils.book_new();

  // Sheet 1: CFDI Database
  const cfdiRows = params.cfdis.map((c) => ({
    UUID: c.uuid,
    Fecha: c.fecha,
    Tipo: c.tipoComprobante,
    Clasificacion: c.classification,
    MetodoPago: c.metodoPago,
    FormaPago: c.formaPago,
    RFC_Emisor: c.rfcEmisor,
    Nombre_Emisor: c.nombreEmisor,
    RFC_Receptor: c.rfcReceptor,
    Nombre_Receptor: c.nombreReceptor,
    Subtotal_MXN: c.subtotal,
    Descuento_MXN: c.descuento,
    IVA_Trasladado_MXN: c.ivaTrasladado,
    Retencion_ISR_MXN: c.retencionIsr,
    Retencion_IVA_MXN: c.retencionIva,
    Total_MXN: c.total,
    Moneda: c.moneda,
    Uso_CFDI: c.usoCfdi,
    Concepto: c.conceptoPrincipal,
  }));

  const wsCfdi = XLSX.utils.json_to_sheet(cfdiRows);
  XLSX.utils.book_append_sheet(wb, wsCfdi, 'Base_CFDI_4_0');

  // Sheet 2: Papeles de Trabajo Impuestos
  const taxRows = params.taxes.workpaperRows.map((r) => ({
    Concepto: r.concepto,
    Base_Gravable: r.base ?? '',
    Tasa_o_Cuota: r.tasaOCuota,
    Importe_MXN: r.importe,
    Fundamento_Legal: r.fundamento,
  }));
  const wsTaxes = XLSX.utils.json_to_sheet(taxRows);
  XLSX.utils.book_append_sheet(wb, wsTaxes, 'Impuestos_Mensuales');

  // Sheet 3: Balanza de Comprobación
  const balanzaRows = params.trialBalance.map((r) => ({
    Codigo: r.code,
    Cuenta: r.name,
    Saldo_Inicial_Debe: r.saldoInicialDebe,
    Saldo_Inicial_Haber: r.saldoInicialHaber,
    Movimientos_Debe: r.movimientoDebe,
    Movimientos_Haber: r.movimientoHaber,
    Saldo_Final_Debe: r.saldoFinalDebe,
    Saldo_Final_Haber: r.saldoFinalHaber,
  }));
  const wsBalanza = XLSX.utils.json_to_sheet(balanzaRows);
  XLSX.utils.book_append_sheet(wb, wsBalanza, 'Balanza_NIF');

  const safePeriod = params.identity.fiscalPeriod || 'periodo';
  const safeRfc = params.identity.clientRfc || 'SCP250915SA9';
  XLSX.writeFile(wb, `SCP_Papeles_Trabajo_${safeRfc}_${safePeriod}.xlsx`);
}

function getImageFormatFromDataUrl(dataUrl: string): 'PNG' | 'JPEG' | 'WEBP' {
  if (dataUrl.startsWith('data:image/jpeg') || dataUrl.startsWith('data:image/jpg')) {
    return 'JPEG';
  }
  if (dataUrl.startsWith('data:image/webp')) {
    return 'WEBP';
  }
  return 'PNG';
}

function renderLogoSafe(
  doc: jsPDF,
  dataUrl: string | null,
  x: number,
  y: number,
  maxW: number,
  maxH: number
) {
  if (!dataUrl || dataUrl.startsWith('data:image/svg+xml')) return;
  try {
    const fmt = getImageFormatFromDataUrl(dataUrl);
    doc.addImage(dataUrl, fmt, x, y, maxW, maxH, undefined, 'FAST');
  } catch {
    // Skip unreadable image formats gracefully without aborting PDF generation
  }
}

export function exportCorporatePdfDeliverable(params: {
  identity: FirmIdentity;
  taxes: TaxDetermination;
  incomeStatement: IncomeStatement;
  balanceSheet: BalanceSheet;
  dictamenText: string;
  signature: EfirmaSignatureResult | null;
}) {
  const { identity, taxes, incomeStatement, balanceSheet, dictamenText, signature } = params;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 16;

  // Header band
  doc.setFillColor(11, 22, 44); // Deep Corporate Navy #0B162C
  doc.rect(0, 0, pageWidth, 30, 'F');
  doc.setFillColor(197, 155, 39); // Corporate Gold #C59B27
  doc.rect(0, 30, pageWidth, 1.4, 'F');

  // Primary & secondary logos inside header if uploaded
  renderLogoSafe(doc, identity.logos.primary, margin, 5, 20, 20);
  const titleX = identity.logos.primary ? margin + 24 : margin;

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(identity.firmName.toUpperCase(), titleX, 13);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(218, 224, 236);
  doc.text(
    `RFC Despacho: ${identity.firmRfc}  |  Consultor / Rep. Legal: ${identity.consultantName}`,
    titleX,
    19
  );
  doc.text(
    `Entregable Fiscal, Contable (NIF) y Dictamen  —  Periodo: ${identity.fiscalPeriod}`,
    titleX,
    24.5
  );

  if (identity.logos.secondary) {
    renderLogoSafe(doc, identity.logos.secondary, pageWidth - margin - 20, 5, 20, 20);
  }

  let cursorY = 39;

  // Client metadata block
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('1. DATOS GENERALES DEL CONTRIBUYENTE Y RÉGIMEN', margin, cursorY);
  cursorY += 5;

  autoTable(doc, {
    startY: cursorY,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.5, textColor: [15, 23, 42] },
    headStyles: { fillColor: [15, 33, 64], textColor: [255, 255, 255], fontStyle: 'bold' },
    head: [['Contribuyente / Entidad', 'RFC', 'Periodo Fiscal', 'Régimen Tributario']],
    body: [[identity.clientName, identity.clientRfc, identity.fiscalPeriod, taxes.regimeLabel]],
  });

  cursorY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;

  // Tax Determination Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('2. DETERMINACIÓN DE IMPUESTOS MENSUALES (ISR E IVA)', margin, cursorY);
  cursorY += 4;

  autoTable(doc, {
    startY: cursorY,
    margin: { left: margin, right: margin },
    theme: 'striped',
    styles: { fontSize: 8, cellPadding: 2.2, textColor: [15, 23, 42] },
    headStyles: { fillColor: [15, 33, 64], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'center' },
      3: { halign: 'right', fontStyle: 'bold' },
    },
    head: [['Concepto Fiscal', 'Base', 'Tasa / Tipo', 'Importe MXN', 'Fundamento']],
    body: taxes.workpaperRows.map((row) => [
      row.concepto,
      row.base !== null ? formatMxn(row.base) : '—',
      row.tasaOCuota,
      formatMxn(row.importe),
      row.fundamento,
    ]),
  });

  cursorY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;

  // Financial Statements (NIF B-3 & NIF B-6)
  if (cursorY > pageHeight - 75) {
    doc.addPage();
    cursorY = 18;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('3. ESTADOS FINANCIEROS BAJO NIF (B-3 Y B-6)', margin, cursorY);
  cursorY += 4;

  autoTable(doc, {
    startY: cursorY,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 2.2, textColor: [15, 23, 42] },
    headStyles: { fillColor: [15, 33, 64], textColor: [255, 255, 255] },
    columnStyles: { 1: { halign: 'right' } },
    head: [['Estado de Resultados Integral (NIF B-3)', 'Importe MXN']],
    body: [
      ['Ingresos Netos de Operación', formatMxn(incomeStatement.ingresosOperacion)],
      ['Gastos Generales de Operación', formatMxn(incomeStatement.gastosOperacion)],
      ['Utilidad / Pérdida de Operación', formatMxn(incomeStatement.utilidadOperacion)],
      ['Provisión de ISR del Periodo', formatMxn(incomeStatement.isrProvision)],
      ['Utilidad Neta Integral del Periodo', formatMxn(incomeStatement.utilidadNeta)],
    ],
  });

  cursorY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5;

  const balanceRows: Array<[string, string]> = [
    ...balanceSheet.activoCirculante.map((a): [string, string] => [
      `Activo: ${a.name}`,
      formatMxn(a.amount),
    ]),
    ['TOTAL ACTIVO', formatMxn(balanceSheet.totalActivo)],
    ...balanceSheet.pasivoCortoPlazo.map((p): [string, string] => [
      `Pasivo: ${p.name}`,
      formatMxn(p.amount),
    ]),
    ['TOTAL PASIVO', formatMxn(balanceSheet.totalPasivo)],
    ...balanceSheet.capitalContable.map((c): [string, string] => [
      `Capital: ${c.name}`,
      formatMxn(c.amount),
    ]),
    ['TOTAL PASIVO + CAPITAL CONTABLE', formatMxn(balanceSheet.totalPasivoYCapital)],
  ];

  autoTable(doc, {
    startY: cursorY,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 2.2, textColor: [15, 23, 42] },
    headStyles: { fillColor: [15, 33, 64], textColor: [255, 255, 255] },
    columnStyles: { 1: { halign: 'right' } },
    head: [['Estado de Situación Financiera (NIF B-6)', 'Importe MXN']],
    body: balanceRows,
  });

  cursorY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 9;

  // Dictamen Section
  if (cursorY > pageHeight - 60) {
    doc.addPage();
    cursorY = 18;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('4. DICTAMEN E INFORME FINANCIERO PROFESIONAL', margin, cursorY);
  cursorY += 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const splitDictamen = doc.splitTextToSize(dictamenText || 'Sin dictamen redactado.', pageWidth - margin * 2);
  for (const line of splitDictamen) {
    if (cursorY > pageHeight - 28) {
      doc.addPage();
      cursorY = 18;
    }
    doc.text(line, margin, cursorY);
    cursorY += 4.2;
  }

  cursorY += 6;

  // Cryptographic e.firma Block
  if (cursorY > pageHeight - 85) {
    doc.addPage();
    cursorY = 18;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(11, 22, 44);
  doc.text('5. BLOQUE CRIPTOGRÁFICO DE FIRMA ELECTRÓNICA (e.firma SAT)', margin, cursorY);
  cursorY += 4;

  if (signature) {
    autoTable(doc, {
      startY: cursorY,
      margin: { left: margin, right: margin },
      theme: 'grid',
      styles: { fontSize: 7.2, cellPadding: 2.2, textColor: [15, 23, 42], overflow: 'linebreak' },
      headStyles: { fillColor: [11, 22, 44], textColor: [212, 175, 55] },
      columnStyles: { 0: { cellWidth: 44, fontStyle: 'bold' } },
      head: [['Atributo Criptográfico', 'Evidencia Verificada Localmente (SHA256withRSA)']],
      body: [
        ['Titular Firmante', signature.certificate.commonName],
        ['RFC / CURP Certificada', `${signature.certificate.rfc}  |  CURP: ${signature.certificate.curp}`],
        ['Serie del Certificado SAT', signature.certificate.serialNumberSat],
        ['Vigencia del Certificado', `${signature.certificate.validFrom.slice(0, 10)} al ${signature.certificate.validTo.slice(0, 10)}`],
        ['Sello de Tiempo (ISO 8601)', signature.signedAtIso],
        ['Hash Sello de Tiempo (SHA-256)', signature.timestampHashSha256],
        ['Cadena Original', signature.cadenaOriginal],
        ['Sello Digital (Base64)', signature.selloDigital],
      ],
    });
    cursorY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
  } else {
    doc.setDrawColor(203, 213, 225);
    doc.rect(margin, cursorY, pageWidth - margin * 2, 14);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Documento pendiente de firma criptográfica e.firma SAT. Firme en el módulo "e.firma SAT y Sello" para incluir Cadena Original y Sello Digital.',
      margin + 4,
      cursorY + 8.5
    );
    cursorY += 20;
  }

  // Final Signature Block with Seal Logo & Consultant Data
  if (cursorY > pageHeight - 42) {
    doc.addPage();
    cursorY = 24;
  }

  if (identity.logos.seal) {
    renderLogoSafe(doc, identity.logos.seal, pageWidth - margin - 24, cursorY, 22, 22);
  }

  doc.setDrawColor(197, 155, 39);
  doc.line(margin, cursorY + 14, margin + 84, cursorY + 14);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(11, 22, 44);
  doc.text(identity.consultantName, margin, cursorY + 19);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(`${identity.consultantTitle} — ${identity.firmName}`, margin, cursorY + 23.5);
  doc.text(`RFC Despacho: ${identity.firmRfc}`, margin, cursorY + 28);

  // Consistent Footer on all pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, pageHeight - 13, pageWidth - margin, pageHeight - 13);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${identity.firmName} (${identity.firmRfc}) · Resp. ${identity.consultantName}`,
      margin,
      pageHeight - 8
    );
    doc.text(`Página ${p} de ${totalPages}`, pageWidth - margin, pageHeight - 8, {
      align: 'right',
    });
  }

  doc.save(`Entregable_${identity.clientRfc}_${identity.fiscalPeriod}.pdf`);
}
