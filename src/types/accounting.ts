export enum TaxRegime {
  PM_GENERAL_SAS = 'PM_GENERAL_SAS',
  PF_ACTIVIDAD_EMPRESARIAL = 'PF_ACTIVIDAD_EMPRESARIAL',
  RESICO_PF = 'RESICO_PF',
  RESICO_PM = 'RESICO_PM',
}

export enum CfdiClassification {
  INGRESO_COBRADO = 'INGRESO_COBRADO',
  INGRESO_PPD = 'INGRESO_PPD',
  GASTO_DEDUCIBLE = 'GASTO_DEDUCIBLE',
  COMPLEMENTO_PAGO = 'COMPLEMENTO_PAGO',
  EGRESO_NOTA_CREDITO = 'EGRESO_NOTA_CREDITO',
  OTRO = 'OTRO',
}

export interface FirmLogos {
  primary: string | null;
  secondary: string | null;
  seal: string | null;
}

export interface FirmIdentity {
  firmName: string;
  firmRfc: string;
  consultantName: string;
  consultantTitle: string;
  clientName: string;
  clientRfc: string;
  fiscalPeriod: string; // YYYY-MM
  taxRegime: TaxRegime;
  coeficienteUtilidad: number;
  capitalSocial: number;
  saldoFavorIvaAnterior: number;
  pagosProvisionalesAnteriores: number;
  logos: FirmLogos;
}

export interface CfdiRecord {
  id: string;
  fileName: string;
  uuid: string;
  version: string;
  fecha: string;
  tipoComprobante: string; // I, E, P, T, N
  rfcEmisor: string;
  nombreEmisor: string;
  rfcReceptor: string;
  nombreReceptor: string;
  subtotal: number;
  descuento: number;
  ivaTrasladado: number;
  retencionIsr: number;
  retencionIva: number;
  total: number;
  metodoPago: string;
  formaPago: string;
  usoCfdi: string;
  moneda: string;
  tipoCambio: number;
  paidUuids: string[];
  hasRepPayment: boolean;
  classification: CfdiClassification;
  conceptoPrincipal: string;
}

export interface TaxWorkpaperRow {
  concepto: string;
  base: number | null;
  tasaOCuota: string;
  importe: number;
  fundamento: string;
}

export interface TaxDetermination {
  regime: TaxRegime;
  regimeLabel: string;
  ingresosCobradosSubtotal: number;
  ingresosPpdPendientesSubtotal: number;
  gastosDeduciblesSubtotal: number;
  isrBaseGravable: number;
  isrCausado: number;
  isrRetenidoPorTerceros: number;
  pagosProvisionalesAnteriores: number;
  isrNetoAPagar: number;
  isrAFavor: number;
  isrTasaAplicadaLabel: string;
  ivaTrasladadoCobrado: number;
  ivaAcreditablePagado: number;
  ivaRetenidoPorTerceros: number;
  ivaRetenidoATerceros: number;
  saldoFavorIvaAnterior: number;
  ivaNetoAPagar: number;
  ivaAFavor: number;
  isrRetenidoPorEnterar: number;
  workpaperRows: TaxWorkpaperRow[];
}

export interface JournalLine {
  accountCode: string;
  accountName: string;
  debe: number;
  haber: number;
}

export interface JournalEntry {
  id: string;
  polizaNumber: string;
  fecha: string;
  tipo: 'Ingreso' | 'Egreso' | 'Diario';
  concepto: string;
  uuid: string;
  lines: JournalLine[];
  totalDebe: number;
  totalHaber: number;
}

export interface LedgerAccount {
  code: string;
  name: string;
  nature: 'Deudora' | 'Acreedora';
  movements: Array<{
    polizaNumber: string;
    fecha: string;
    concepto: string;
    debe: number;
    haber: number;
  }>;
  totalDebe: number;
  totalHaber: number;
  saldoFinal: number;
}

export interface TrialBalanceRow {
  code: string;
  name: string;
  saldoInicialDebe: number;
  saldoInicialHaber: number;
  movimientoDebe: number;
  movimientoHaber: number;
  saldoFinalDebe: number;
  saldoFinalHaber: number;
}

export interface IncomeStatement {
  ingresosOperacion: number;
  gastosOperacion: number;
  utilidadOperacion: number;
  isrProvision: number;
  utilidadNeta: number;
}

export interface BalanceSheet {
  activoCirculante: Array<{ name: string; amount: number }>;
  totalActivo: number;
  pasivoCortoPlazo: Array<{ name: string; amount: number }>;
  totalPasivo: number;
  capitalContable: Array<{ name: string; amount: number }>;
  totalCapital: number;
  totalPasivoYCapital: number;
  isBalanced: boolean;
}

export interface CertificateInfo {
  fileName: string;
  commonName: string;
  rfc: string;
  curp: string;
  serialNumberHex: string;
  serialNumberSat: string;
  issuerCn: string;
  validFrom: string;
  validTo: string;
  isCurrentlyValid: boolean;
  publicKeyPem: string;
}

export interface EfirmaSignatureResult {
  signedAtIso: string;
  cadenaOriginal: string;
  selloDigital: string;
  timestampHashSha256: string;
  documentHashSha256: string;
  verifiedLocally: boolean;
  certificate: CertificateInfo;
}
