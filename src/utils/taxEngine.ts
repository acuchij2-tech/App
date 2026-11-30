import {
  CfdiClassification,
  CfdiRecord,
  FirmIdentity,
  TaxDetermination,
  TaxRegime,
  TaxWorkpaperRow,
} from '../types/accounting';

export const TAX_REGIME_LABELS: Record<TaxRegime, string> = {
  [TaxRegime.PM_GENERAL_SAS]: 'Persona Moral — Régimen General / SAS (Título II LISR)',
  [TaxRegime.PF_ACTIVIDAD_EMPRESARIAL]:
    'Persona Física — Actividad Empresarial y Profesional (Art. 100 LISR)',
  [TaxRegime.RESICO_PF]: 'RESICO — Persona Física (Art. 113-E LISR)',
  [TaxRegime.RESICO_PM]: 'RESICO — Persona Moral Flujo de Efectivo (Art. 206 LISR)',
};

// Tarifa mensual Art. 96 / Art. 106 LISR vigente (MXN)
const LISR_MONTHLY_BRACKETS = [
  { min: 0.01, max: 746.04, fixed: 0.0, rate: 0.0192 },
  { min: 746.05, max: 6332.05, fixed: 14.32, rate: 0.064 },
  { min: 6332.06, max: 11128.01, fixed: 371.83, rate: 0.1088 },
  { min: 11128.02, max: 12935.82, fixed: 893.63, rate: 0.16 },
  { min: 12935.83, max: 15487.71, fixed: 1182.88, rate: 0.1792 },
  { min: 15487.72, max: 31236.49, fixed: 1640.18, rate: 0.2136 },
  { min: 31236.5, max: 49233.0, fixed: 5004.12, rate: 0.2352 },
  { min: 49233.01, max: 93993.9, fixed: 9236.89, rate: 0.3 },
  { min: 93993.91, max: 125325.2, fixed: 22665.17, rate: 0.32 },
  { min: 125325.21, max: 375975.61, fixed: 32691.18, rate: 0.34 },
  { min: 375975.62, max: Infinity, fixed: 117912.32, rate: 0.35 },
];

// Tabla mensual RESICO Persona Física (Art. 113-E LISR)
const RESICO_PF_BRACKETS = [
  { max: 25000, rate: 0.01 },
  { max: 50000, rate: 0.011 },
  { max: 83333.33, rate: 0.015 },
  { max: 208333.33, rate: 0.02 },
  { max: Infinity, rate: 0.025 },
];

export function formatMxn(amount: number): string {
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(amount) ? amount : 0);
}

export function calculateMonthlyTaxes(
  cfdis: CfdiRecord[],
  identity: FirmIdentity
): TaxDetermination {
  const ingresosCobrados = cfdis.filter(
    (c) => c.classification === CfdiClassification.INGRESO_COBRADO
  );
  const ingresosPpd = cfdis.filter(
    (c) => c.classification === CfdiClassification.INGRESO_PPD
  );
  const gastosDeducibles = cfdis.filter(
    (c) => c.classification === CfdiClassification.GASTO_DEDUCIBLE
  );
  const notasCredito = cfdis.filter(
    (c) => c.classification === CfdiClassification.EGRESO_NOTA_CREDITO
  );

  const notasCreditoIngreso = notasCredito
    .filter((c) => c.rfcEmisor === identity.clientRfc.trim().toUpperCase())
    .reduce((sum, c) => sum + c.subtotal - c.descuento, 0);

  const ingresosCobradosSubtotal = Math.max(
    0,
    ingresosCobrados.reduce((sum, c) => sum + (c.subtotal - c.descuento) * c.tipoCambio, 0) -
      notasCreditoIngreso
  );

  const ingresosPpdPendientesSubtotal = ingresosPpd.reduce(
    (sum, c) => sum + (c.subtotal - c.descuento) * c.tipoCambio,
    0
  );

  const gastosDeduciblesSubtotal = gastosDeducibles.reduce(
    (sum, c) => sum + (c.subtotal - c.descuento) * c.tipoCambio,
    0
  );

  // Retenciones que nos efectuaron en nuestros ingresos cobrados
  const isrRetenidoPorTerceros = ingresosCobrados.reduce(
    (sum, c) => sum + c.retencionIsr * c.tipoCambio,
    0
  );
  const ivaRetenidoPorTerceros = ingresosCobrados.reduce(
    (sum, c) => sum + c.retencionIva * c.tipoCambio,
    0
  );

  // Retenciones que nosotros efectuamos en gastos (por enterar al SAT)
  const isrRetenidoPorEnterar = gastosDeducibles.reduce(
    (sum, c) => sum + c.retencionIsr * c.tipoCambio,
    0
  );
  const ivaRetenidoATerceros = gastosDeducibles.reduce(
    (sum, c) => sum + c.retencionIva * c.tipoCambio,
    0
  );

  // IVA
  const ivaTrasladadoCobrado = ingresosCobrados.reduce(
    (sum, c) => sum + c.ivaTrasladado * c.tipoCambio,
    0
  );
  const ivaAcreditablePagado = gastosDeducibles
    .filter((c) => c.metodoPago === 'PUE' || c.hasRepPayment)
    .reduce((sum, c) => sum + c.ivaTrasladado * c.tipoCambio, 0);

  // ISR según régimen fiscal seleccionado
  let isrBaseGravable = 0;
  let isrCausado = 0;
  let isrTasaAplicadaLabel = '';
  const workpaperRows: TaxWorkpaperRow[] = [];

  if (identity.taxRegime === TaxRegime.PM_GENERAL_SAS) {
    // Pago Provisional PM Art. 14 LISR: Ingresos nominales (devengados: cobrados + PPD) * CU * 30%
    const ingresosNominales = ingresosCobradosSubtotal + ingresosPpdPendientesSubtotal;
    const utilidadFiscalEstimada = ingresosNominales * identity.coeficienteUtilidad;
    isrBaseGravable = Number(utilidadFiscalEstimada.toFixed(2));
    isrCausado = Number((isrBaseGravable * 0.3).toFixed(2));
    isrTasaAplicadaLabel = `CU ${(identity.coeficienteUtilidad * 100).toFixed(2)}% × 30.00%`;

    workpaperRows.push(
      {
        concepto: 'Ingresos Nominales del Periodo (Cobrados + Devengados PPD)',
        base: ingresosNominales,
        tasaOCuota: '100.00%',
        importe: ingresosNominales,
        fundamento: 'Art. 14 Fracc. I LISR',
      },
      {
        concepto: 'Utilidad Fiscal Estimada (Ingresos × Coeficiente de Utilidad)',
        base: ingresosNominales,
        tasaOCuota: identity.coeficienteUtilidad.toFixed(4),
        importe: isrBaseGravable,
        fundamento: 'Art. 14 Fracc. II LISR',
      },
      {
        concepto: 'ISR Causado del Periodo (Tasa Corporativa 30%)',
        base: isrBaseGravable,
        tasaOCuota: '30.00%',
        importe: isrCausado,
        fundamento: 'Art. 9 y 14 LISR',
      }
    );
  } else if (identity.taxRegime === TaxRegime.PF_ACTIVIDAD_EMPRESARIAL) {
    isrBaseGravable = Math.max(0, Number((ingresosCobradosSubtotal - gastosDeduciblesSubtotal).toFixed(2)));
    if (isrBaseGravable > 0) {
      const bracket =
        LISR_MONTHLY_BRACKETS.find(
          (b) => isrBaseGravable >= b.min && isrBaseGravable <= b.max
        ) ?? LISR_MONTHLY_BRACKETS[LISR_MONTHLY_BRACKETS.length - 1];
      const excedente = Math.max(0, isrBaseGravable - bracket.min);
      isrCausado = Number((bracket.fixed + excedente * bracket.rate).toFixed(2));
      isrTasaAplicadaLabel = `Tarifa Art. 106 (${(bracket.rate * 100).toFixed(2)}% + Cuota Fija)`;
    } else {
      isrTasaAplicadaLabel = 'Base Gravable $0.00 (Sin impuesto)';
    }

    workpaperRows.push(
      {
        concepto: 'Ingresos Efectivamente Cobrados',
        base: null,
        tasaOCuota: '—',
        importe: ingresosCobradosSubtotal,
        fundamento: 'Art. 102 LISR',
      },
      {
        concepto: '(-) Deducciones Autorizadas Pagadas',
        base: null,
        tasaOCuota: '—',
        importe: -gastosDeduciblesSubtotal,
        fundamento: 'Art. 103 y 105 LISR',
      },
      {
        concepto: '(=) Base Gravable Provisional',
        base: isrBaseGravable,
        tasaOCuota: isrTasaAplicadaLabel,
        importe: isrCausado,
        fundamento: 'Art. 106 LISR',
      }
    );
  } else if (identity.taxRegime === TaxRegime.RESICO_PF) {
    isrBaseGravable = Number(ingresosCobradosSubtotal.toFixed(2));
    if (isrBaseGravable > 0) {
      const bracket =
        RESICO_PF_BRACKETS.find((b) => isrBaseGravable <= b.max) ??
        RESICO_PF_BRACKETS[RESICO_PF_BRACKETS.length - 1];
      isrCausado = Number((isrBaseGravable * bracket.rate).toFixed(2));
      isrTasaAplicadaLabel = `Tasa Directa RESICO ${(bracket.rate * 100).toFixed(2)}%`;
    } else {
      isrTasaAplicadaLabel = '0.00%';
    }

    workpaperRows.push(
      {
        concepto: 'Ingresos Efectivamente Cobrados (Sin deducción para ISR)',
        base: isrBaseGravable,
        tasaOCuota: isrTasaAplicadaLabel,
        importe: isrCausado,
        fundamento: 'Art. 113-E LISR',
      }
    );
  } else {
    // RESICO PM (Art. 206 LISR - Flujo de efectivo)
    isrBaseGravable = Math.max(0, Number((ingresosCobradosSubtotal - gastosDeduciblesSubtotal).toFixed(2)));
    isrCausado = Number((isrBaseGravable * 0.3).toFixed(2));
    isrTasaAplicadaLabel = 'Flujo de Efectivo × 30.00%';

    workpaperRows.push(
      {
        concepto: 'Ingresos Cobrados menos Deducciones Pagadas (Flujo)',
        base: isrBaseGravable,
        tasaOCuota: '30.00%',
        importe: isrCausado,
        fundamento: 'Art. 206 y 208 LISR',
      }
    );
  }

  const isrSaldo = Number(
    (isrCausado - isrRetenidoPorTerceros - identity.pagosProvisionalesAnteriores).toFixed(2)
  );
  const isrNetoAPagar = isrSaldo > 0 ? isrSaldo : 0;
  const isrAFavor = isrSaldo < 0 ? Math.abs(isrSaldo) : 0;

  if (isrRetenidoPorTerceros > 0) {
    workpaperRows.push({
      concepto: '(-) ISR Retenido por Personas Morales',
      base: null,
      tasaOCuota: 'Acreditable',
      importe: -isrRetenidoPorTerceros,
      fundamento: 'Art. 106 / 113-J LISR',
    });
  }
  if (identity.pagosProvisionalesAnteriores > 0) {
    workpaperRows.push({
      concepto: '(-) Pagos Provisionales Anteriores Acreditables',
      base: null,
      tasaOCuota: 'Acreditable',
      importe: -identity.pagosProvisionalesAnteriores,
      fundamento: 'Art. 14 LISR',
    });
  }

  workpaperRows.push({
    concepto: isrNetoAPagar >= 0 ? '(=) ISR Propio Neto a Cargo del Mes' : '(=) Saldo a Favor de ISR',
    base: null,
    tasaOCuota: 'Determinado',
    importe: isrNetoAPagar > 0 ? isrNetoAPagar : -isrAFavor,
    fundamento: 'Papel de Trabajo ISR',
  });

  // IVA Mensual (Flujo de efectivo Art. 1-B y 5 LIVA)
  const ivaSaldo = Number(
    (
      ivaTrasladadoCobrado -
      ivaAcreditablePagado -
      ivaRetenidoPorTerceros -
      identity.saldoFavorIvaAnterior
    ).toFixed(2)
  );
  const ivaNetoAPagar = ivaSaldo > 0 ? ivaSaldo : 0;
  const ivaAFavor = ivaSaldo < 0 ? Math.abs(ivaSaldo) : 0;

  workpaperRows.push(
    {
      concepto: 'IVA Trasladado Efectivamente Cobrado (16%)',
      base: ingresosCobradosSubtotal,
      tasaOCuota: '16.00%',
      importe: ivaTrasladadoCobrado,
      fundamento: 'Art. 1 y 1-B LIVA',
    },
    {
      concepto: '(-) IVA Acreditable Efectivamente Pagado',
      base: gastosDeduciblesSubtotal,
      tasaOCuota: '16.00%',
      importe: -ivaAcreditablePagado,
      fundamento: 'Art. 5 LIVA',
    }
  );

  if (ivaRetenidoPorTerceros > 0) {
    workpaperRows.push({
      concepto: '(-) IVA Retenido que nos efectuaron',
      base: null,
      tasaOCuota: 'Retención',
      importe: -ivaRetenidoPorTerceros,
      fundamento: 'Art. 1-A LIVA',
    });
  }
  if (identity.saldoFavorIvaAnterior > 0) {
    workpaperRows.push({
      concepto: '(-) Saldo a Favor de IVA de Periodos Anteriores',
      base: null,
      tasaOCuota: 'Acreditamiento',
      importe: -identity.saldoFavorIvaAnterior,
      fundamento: 'Art. 6 LIVA',
    });
  }

  workpaperRows.push({
    concepto: ivaNetoAPagar > 0 ? '(=) IVA Propio a Cargo del Mes' : '(=) Saldo a Favor de IVA del Mes',
    base: null,
    tasaOCuota: 'Determinado',
    importe: ivaNetoAPagar > 0 ? ivaNetoAPagar : -ivaAFavor,
    fundamento: 'Art. 5-D LIVA',
  });

  if (isrRetenidoPorEnterar > 0 || ivaRetenidoATerceros > 0) {
    workpaperRows.push(
      {
        concepto: 'Retenciones de ISR a Terceros por Enterar',
        base: null,
        tasaOCuota: 'Entero SAT',
        importe: isrRetenidoPorEnterar,
        fundamento: 'Art. 106 LISR',
      },
      {
        concepto: 'Retenciones de IVA a Terceros por Enterar',
        base: null,
        tasaOCuota: 'Entero SAT',
        importe: ivaRetenidoATerceros,
        fundamento: 'Art. 1-A LIVA',
      }
    );
  }

  return {
    regime: identity.taxRegime,
    regimeLabel: TAX_REGIME_LABELS[identity.taxRegime],
    ingresosCobradosSubtotal: Number(ingresosCobradosSubtotal.toFixed(2)),
    ingresosPpdPendientesSubtotal: Number(ingresosPpdPendientesSubtotal.toFixed(2)),
    gastosDeduciblesSubtotal: Number(gastosDeduciblesSubtotal.toFixed(2)),
    isrBaseGravable,
    isrCausado,
    isrRetenidoPorTerceros: Number(isrRetenidoPorTerceros.toFixed(2)),
    pagosProvisionalesAnteriores: identity.pagosProvisionalesAnteriores,
    isrNetoAPagar,
    isrAFavor,
    isrTasaAplicadaLabel,
    ivaTrasladadoCobrado: Number(ivaTrasladadoCobrado.toFixed(2)),
    ivaAcreditablePagado: Number(ivaAcreditablePagado.toFixed(2)),
    ivaRetenidoPorTerceros: Number(ivaRetenidoPorTerceros.toFixed(2)),
    ivaRetenidoATerceros: Number(ivaRetenidoATerceros.toFixed(2)),
    saldoFavorIvaAnterior: identity.saldoFavorIvaAnterior,
    ivaNetoAPagar,
    ivaAFavor,
    isrRetenidoPorEnterar: Number(isrRetenidoPorEnterar.toFixed(2)),
    workpaperRows,
  };
}
