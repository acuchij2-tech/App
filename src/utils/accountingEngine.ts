import {
  BalanceSheet,
  CfdiClassification,
  CfdiRecord,
  FirmIdentity,
  IncomeStatement,
  JournalEntry,
  JournalLine,
  LedgerAccount,
  TaxDetermination,
  TrialBalanceRow,
} from '../types/accounting';
import { formatMxn } from './taxEngine';

const ACCOUNT_CATALOG: Record<string, { name: string; nature: 'Deudora' | 'Acreedora' }> = {
  '102.01': { name: 'Bancos Nacionales', nature: 'Deudora' },
  '105.01': { name: 'Clientes Nacionales', nature: 'Deudora' },
  '118.01': { name: 'IVA Acreditable Pagado', nature: 'Deudora' },
  '118.02': { name: 'IVA Pendiente de Acreditar', nature: 'Deudora' },
  '113.01': { name: 'ISR Retenido Acreditable', nature: 'Deudora' },
  '201.01': { name: 'Proveedores y Acreedores', nature: 'Acreedora' },
  '208.01': { name: 'IVA Trasladado Cobrado', nature: 'Acreedora' },
  '209.01': { name: 'IVA Trasladado No Cobrado', nature: 'Acreedora' },
  '213.01': { name: 'ISR Provisional por Pagar', nature: 'Acreedora' },
  '216.01': { name: 'Impuestos Retenidos por Enterar', nature: 'Acreedora' },
  '301.01': { name: 'Capital Social / Patrimonio', nature: 'Acreedora' },
  '401.01': { name: 'Ingresos por Servicios y Ventas', nature: 'Acreedora' },
  '601.01': { name: 'Gastos Generales de Operación', nature: 'Deudora' },
  '611.01': { name: 'Impuesto Sobre la Renta del Periodo', nature: 'Deudora' },
};

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function buildAccountingBooks(
  cfdis: CfdiRecord[],
  identity: FirmIdentity,
  taxes: TaxDetermination
): {
  journal: JournalEntry[];
  ledger: LedgerAccount[];
  trialBalance: TrialBalanceRow[];
  incomeStatement: IncomeStatement;
  balanceSheet: BalanceSheet;
} {
  const journal: JournalEntry[] = [];
  let polizaCounter = 1;

  const sortedCfdis = [...cfdis].sort((a, b) => a.fecha.localeCompare(b.fecha));

  for (const cfdi of sortedCfdis) {
    if (cfdi.classification === CfdiClassification.COMPLEMENTO_PAGO) {
      continue;
    }

    const subtotal = round2((cfdi.subtotal - cfdi.descuento) * cfdi.tipoCambio);
    const iva = round2(cfdi.ivaTrasladado * cfdi.tipoCambio);
    const retIsr = round2(cfdi.retencionIsr * cfdi.tipoCambio);
    const retIva = round2(cfdi.retencionIva * cfdi.tipoCambio);
    const total = round2(cfdi.total * cfdi.tipoCambio);

    if (
      cfdi.classification === CfdiClassification.INGRESO_COBRADO ||
      cfdi.classification === CfdiClassification.INGRESO_PPD
    ) {
      const isCollected = cfdi.classification === CfdiClassification.INGRESO_COBRADO;
      const lines: JournalLine[] = [];

      if (isCollected) {
        lines.push({
          accountCode: '102.01',
          accountName: ACCOUNT_CATALOG['102.01'].name,
          debe: total,
          haber: 0,
        });
      } else {
        lines.push({
          accountCode: '105.01',
          accountName: ACCOUNT_CATALOG['105.01'].name,
          debe: total,
          haber: 0,
        });
      }

      if (retIsr > 0) {
        lines.push({
          accountCode: '113.01',
          accountName: ACCOUNT_CATALOG['113.01'].name,
          debe: retIsr,
          haber: 0,
        });
      }

      lines.push({
        accountCode: '401.01',
        accountName: ACCOUNT_CATALOG['401.01'].name,
        debe: 0,
        haber: subtotal,
      });

      if (iva > 0) {
        const ivaCode = isCollected ? '208.01' : '209.01';
        lines.push({
          accountCode: ivaCode,
          accountName: ACCOUNT_CATALOG[ivaCode].name,
          debe: 0,
          haber: round2(iva - retIva),
        });
      }

      const sumDebe = round2(lines.reduce((s, l) => s + l.debe, 0));
      const sumHaber = round2(lines.reduce((s, l) => s + l.haber, 0));
      // Adjust rounding cent if XML has slight rounding difference
      if (Math.abs(sumDebe - sumHaber) > 0 && Math.abs(sumDebe - sumHaber) <= 1) {
        lines[0].debe = round2(lines[0].debe + (sumHaber - sumDebe));
      }

      journal.push({
        id: `pol_${cfdi.id}`,
        polizaNumber: `${isCollected ? 'I' : 'D'}-${String(polizaCounter++).padStart(3, '0')}`,
        fecha: cfdi.fecha,
        tipo: isCollected ? 'Ingreso' : 'Diario',
        concepto: `Ingreso ${cfdi.nombreReceptor} — ${cfdi.conceptoPrincipal}`,
        uuid: cfdi.uuid,
        lines,
        totalDebe: round2(lines.reduce((s, l) => s + l.debe, 0)),
        totalHaber: round2(lines.reduce((s, l) => s + l.haber, 0)),
      });
    } else if (cfdi.classification === CfdiClassification.GASTO_DEDUCIBLE) {
      const isPaid = cfdi.metodoPago === 'PUE' || cfdi.hasRepPayment;
      const lines: JournalLine[] = [
        {
          accountCode: '601.01',
          accountName: ACCOUNT_CATALOG['601.01'].name,
          debe: subtotal,
          haber: 0,
        },
      ];

      if (iva > 0) {
        const ivaCode = isPaid ? '118.01' : '118.02';
        lines.push({
          accountCode: ivaCode,
          accountName: ACCOUNT_CATALOG[ivaCode].name,
          debe: iva,
          haber: 0,
        });
      }

      const totalRet = round2(retIsr + retIva);
      if (totalRet > 0) {
        lines.push({
          accountCode: '216.01',
          accountName: ACCOUNT_CATALOG['216.01'].name,
          debe: 0,
          haber: totalRet,
        });
      }

      const creditCode = isPaid ? '102.01' : '201.01';
      lines.push({
        accountCode: creditCode,
        accountName: ACCOUNT_CATALOG[creditCode].name,
        debe: 0,
        haber: total,
      });

      const sumDebe = round2(lines.reduce((s, l) => s + l.debe, 0));
      const sumHaber = round2(lines.reduce((s, l) => s + l.haber, 0));
      if (Math.abs(sumDebe - sumHaber) > 0 && Math.abs(sumDebe - sumHaber) <= 1) {
        lines[lines.length - 1].haber = round2(
          lines[lines.length - 1].haber + (sumDebe - sumHaber)
        );
      }

      journal.push({
        id: `pol_${cfdi.id}`,
        polizaNumber: `${isPaid ? 'E' : 'D'}-${String(polizaCounter++).padStart(3, '0')}`,
        fecha: cfdi.fecha,
        tipo: isPaid ? 'Egreso' : 'Diario',
        concepto: `Gasto ${cfdi.nombreEmisor} — ${cfdi.conceptoPrincipal}`,
        uuid: cfdi.uuid,
        lines,
        totalDebe: round2(lines.reduce((s, l) => s + l.debe, 0)),
        totalHaber: round2(lines.reduce((s, l) => s + l.haber, 0)),
      });
    }
  }

  // Póliza de provisión de ISR del periodo (si hay ISR causado)
  if (taxes.isrNetoAPagar > 0) {
    const provLines: JournalLine[] = [
      {
        accountCode: '611.01',
        accountName: ACCOUNT_CATALOG['611.01'].name,
        debe: taxes.isrNetoAPagar,
        haber: 0,
      },
      {
        accountCode: '213.01',
        accountName: ACCOUNT_CATALOG['213.01'].name,
        debe: 0,
        haber: taxes.isrNetoAPagar,
      },
    ];
    journal.push({
      id: 'pol_isr_prov',
      polizaNumber: `D-${String(polizaCounter++).padStart(3, '0')}`,
      fecha: `${identity.fiscalPeriod}-28`,
      tipo: 'Diario',
      concepto: `Provisión mensual de ISR determinado (${identity.fiscalPeriod})`,
      uuid: 'PROVISION-FISCAL-MES',
      lines: provLines,
      totalDebe: taxes.isrNetoAPagar,
      totalHaber: taxes.isrNetoAPagar,
    });
  }

  // Build Ledger Map including opening Capital Social / Bancos balance
  const ledgerMap = new Map<string, LedgerAccount>();

  const ensureAccount = (code: string): LedgerAccount => {
    const existing = ledgerMap.get(code);
    if (existing) return existing;
    const meta = ACCOUNT_CATALOG[code] ?? { name: `Cuenta ${code}`, nature: 'Deudora' };
    const created: LedgerAccount = {
      code,
      name: meta.name,
      nature: meta.nature,
      movements: [],
      totalDebe: 0,
      totalHaber: 0,
      saldoFinal: 0,
    };
    ledgerMap.set(code, created);
    return created;
  };

  for (const entry of journal) {
    for (const line of entry.lines) {
      const acc = ensureAccount(line.accountCode);
      acc.movements.push({
        polizaNumber: entry.polizaNumber,
        fecha: entry.fecha,
        concepto: entry.concepto,
        debe: line.debe,
        haber: line.haber,
      });
      acc.totalDebe = round2(acc.totalDebe + line.debe);
      acc.totalHaber = round2(acc.totalHaber + line.haber);
    }
  }

  const capitalBase = Math.max(0, round2(identity.capitalSocial));

  const ledger: LedgerAccount[] = Array.from(ledgerMap.values())
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((acc) => {
      const saldoFinal =
        acc.nature === 'Deudora'
          ? round2(acc.totalDebe - acc.totalHaber)
          : round2(acc.totalHaber - acc.totalDebe);
      return { ...acc, saldoFinal };
    });

  // Trial Balance (Balanza de Comprobación) including Opening Capital in Bancos (102.01) & Capital Social (301.01)
  const trialBalanceMap = new Map<string, TrialBalanceRow>();
  if (capitalBase > 0) {
    trialBalanceMap.set('102.01', {
      code: '102.01',
      name: ACCOUNT_CATALOG['102.01'].name,
      saldoInicialDebe: capitalBase,
      saldoInicialHaber: 0,
      movimientoDebe: 0,
      movimientoHaber: 0,
      saldoFinalDebe: capitalBase,
      saldoFinalHaber: 0,
    });
    trialBalanceMap.set('301.01', {
      code: '301.01',
      name: ACCOUNT_CATALOG['301.01'].name,
      saldoInicialDebe: 0,
      saldoInicialHaber: capitalBase,
      movimientoDebe: 0,
      movimientoHaber: 0,
      saldoFinalDebe: 0,
      saldoFinalHaber: capitalBase,
    });
  }

  for (const acc of ledger) {
    const row = trialBalanceMap.get(acc.code) ?? {
      code: acc.code,
      name: acc.name,
      saldoInicialDebe: 0,
      saldoInicialHaber: 0,
      movimientoDebe: 0,
      movimientoHaber: 0,
      saldoFinalDebe: 0,
      saldoFinalHaber: 0,
    };
    row.movimientoDebe = acc.totalDebe;
    row.movimientoHaber = acc.totalHaber;
    const net = round2(
      row.saldoInicialDebe - row.saldoInicialHaber + row.movimientoDebe - row.movimientoHaber
    );
    row.saldoFinalDebe = net >= 0 ? net : 0;
    row.saldoFinalHaber = net < 0 ? Math.abs(net) : 0;
    trialBalanceMap.set(acc.code, row);
  }

  const trialBalance = Array.from(trialBalanceMap.values()).sort((a, b) =>
    a.code.localeCompare(b.code)
  );

  // Estado de Resultados Integral (NIF B-3)
  const ingresosOperacion = round2(
    ledger.find((a) => a.code === '401.01')?.saldoFinal ?? 0
  );
  const gastosOperacion = round2(
    ledger.find((a) => a.code === '601.01')?.saldoFinal ?? 0
  );
  const utilidadOperacion = round2(ingresosOperacion - gastosOperacion);
  const isrProvision = round2(
    ledger.find((a) => a.code === '611.01')?.saldoFinal ?? 0
  );
  const utilidadNeta = round2(utilidadOperacion - isrProvision);

  const incomeStatement: IncomeStatement = {
    ingresosOperacion,
    gastosOperacion,
    utilidadOperacion,
    isrProvision,
    utilidadNeta,
  };

  // Estado de Situación Financiera / Balance General (NIF B-6)
  const getNetBalance = (code: string): number => {
    const row = trialBalance.find((r) => r.code === code);
    if (!row) return 0;
    return round2(row.saldoFinalDebe - row.saldoFinalHaber);
  };

  const bancosSaldo = getNetBalance('102.01');
  const clientesSaldo = getNetBalance('105.01');
  const ivaAcredSaldo = getNetBalance('118.01');
  const ivaPendAcredSaldo = getNetBalance('118.02');
  const isrRetAcredSaldo = getNetBalance('113.01');

  const activoCirculante = [
    { name: 'Efectivo y Equivalentes (Bancos Nacionales)', amount: bancosSaldo },
    { name: 'Cuentas por Cobrar (Clientes Nacionales)', amount: clientesSaldo },
    { name: 'IVA Acreditable Pagado', amount: ivaAcredSaldo },
    { name: 'IVA Pendiente de Acreditar', amount: ivaPendAcredSaldo },
    { name: 'ISR Retenido Acreditable', amount: isrRetAcredSaldo },
  ].filter((item) => Math.abs(item.amount) > 0.009);

  const totalActivo = round2(activoCirculante.reduce((s, a) => s + a.amount, 0));

  const proveedoresSaldo = -getNetBalance('201.01');
  const ivaTrasCobradoSaldo = -getNetBalance('208.01');
  const ivaTrasNoCobradoSaldo = -getNetBalance('209.01');
  const isrPorPagarSaldo = -getNetBalance('213.01');
  const retencionesPorEnterarSaldo = -getNetBalance('216.01');

  const pasivoCortoPlazo = [
    { name: 'Proveedores y Acreedores Diversos', amount: proveedoresSaldo },
    { name: 'IVA Trasladado Cobrado por Enterar', amount: ivaTrasCobradoSaldo },
    { name: 'IVA Trasladado No Cobrado (PPD)', amount: ivaTrasNoCobradoSaldo },
    { name: 'ISR Provisional por Pagar', amount: isrPorPagarSaldo },
    { name: 'Impuestos Retenidos por Enterar', amount: retencionesPorEnterarSaldo },
  ].filter((item) => Math.abs(item.amount) > 0.009);

  const totalPasivo = round2(pasivoCortoPlazo.reduce((s, p) => s + p.amount, 0));

  const capitalContable = [
    { name: 'Capital Social / Patrimonio Base', amount: capitalBase },
    { name: 'Resultado Integral del Periodo', amount: utilidadNeta },
  ].filter((item) => Math.abs(item.amount) > 0.009 || item.name.includes('Resultado'));

  const totalCapital = round2(capitalContable.reduce((s, c) => s + c.amount, 0));
  const totalPasivoYCapital = round2(totalPasivo + totalCapital);
  const isBalanced = Math.abs(totalActivo - totalPasivoYCapital) < 0.05;

  return {
    journal,
    ledger,
    trialBalance,
    incomeStatement,
    balanceSheet: {
      activoCirculante,
      totalActivo,
      pasivoCortoPlazo,
      totalPasivo,
      capitalContable,
      totalCapital,
      totalPasivoYCapital,
      isBalanced,
    },
  };
}

export interface DictamenTemplate {
  id: string;
  title: string;
  generate: (
    identity: FirmIdentity,
    taxes: TaxDetermination,
    income: IncomeStatement,
    balance: BalanceSheet
  ) => string;
}

export const DICTAMEN_TEMPLATES: DictamenTemplate[] = [
  {
    id: 'dictamen_mensual_integral',
    title: 'Dictamen Fiscal y Financiero Mensual (NIF)',
    generate: (identity, taxes, income, balance) => `DICTAMEN DE RESULTADOS Y CUMPLIMIENTO FISCAL MENSUAL

A la Dirección General de ${identity.clientName} (RFC: ${identity.clientRfc}):

Por medio del presente informe, ${identity.firmName} (RFC: ${identity.firmRfc}), por conducto de su Consultor y Representante Legal, ${identity.consultantName}, emite el dictamen técnico sobre la situación financiera y determinación provisional de impuestos correspondiente al periodo ${identity.fiscalPeriod}, bajo el régimen "${taxes.regimeLabel}".

1. ANÁLISIS DE OPERACIONES Y COMPROBANTES FISCALES (CFDI 4.0)
Durante el periodo analizado se conciliaron los Comprobantes Fiscales Digitales por Internet (CFDI 4.0) vigentes, determinando ingresos efectivamente cobrados por ${formatMxn(taxes.ingresosCobradosSubtotal)} e ingresos pendientes de cobro (PPD sin complemento) por ${formatMxn(taxes.ingresosPpdPendientesSubtotal)}, así como deducciones autorizadas por ${formatMxn(taxes.gastosDeduciblesSubtotal)}.

2. SITUACIÓN FINANCIERA (NORMAS DE INFORMACIÓN FINANCIERA B-3 Y B-6)
De conformidad con la Balanza de Comprobación integrada a partir de la contabilidad electrónica del periodo:
- Ingresos de Operación Devengados: ${formatMxn(income.ingresosOperacion)}
- Gastos Generales de Operación: ${formatMxn(income.gastosOperacion)}
- Utilidad Neta del Periodo: ${formatMxn(income.utilidadNeta)}
- Activo Total al cierre: ${formatMxn(balance.totalActivo)} | Pasivo Total: ${formatMxn(balance.totalPasivo)} | Capital Contable: ${formatMxn(balance.totalCapital)}

3. DETERMINACIÓN PROVISIONAL DE IMPUESTOS FEDERALES
- Impuesto Sobre la Renta (ISR) Causado: ${formatMxn(taxes.isrCausado)} | ISR Neto a Cargo: ${formatMxn(taxes.isrNetoAPagar)}
- Impuesto al Valor Agregado (IVA) Trasladado Cobrado: ${formatMxn(taxes.ivaTrasladadoCobrado)} | IVA Acreditable Pagado: ${formatMxn(taxes.ivaAcreditablePagado)}
- ${taxes.ivaNetoAPagar > 0 ? `IVA Neto a Pagar: ${formatMxn(taxes.ivaNetoAPagar)}` : `Saldo a Favor de IVA del Periodo: ${formatMxn(taxes.ivaAFavor)}`}
- Retenciones por Enterar (ISR + IVA): ${formatMxn(taxes.isrRetenidoPorEnterar + taxes.ivaRetenidoATerceros)}

4. OPINIÓN PROFESIONAL
En nuestra opinión, las cifras reflejadas en los papeles de trabajo y estados financieros adjuntos presentan razonablemente, en todos los aspectos materiales, la posición fiscal y financiera del contribuyente por el periodo señalado, quedando respaldadas mediante firma electrónica avanzada (e.firma SAT) y sello de tiempo criptográfico.`,
  },
  {
    id: 'informe_cumplimiento_cfdi',
    title: 'Informe Ejecutivo de Cumplimiento CFDI 4.0 y Flujo IVA',
    generate: (identity, taxes) => `INFORME EJECUTIVO DE CONTROL CFDI 4.0 Y FLUJO DE IVA

Entidad Evaluada: ${identity.clientName} (${identity.clientRfc})
Periodo Fiscal: ${identity.fiscalPeriod}
Despacho Responsable: ${identity.firmName} (${identity.firmRfc})

RESUMEN DE VALIDACIÓN DOCUMENTAL
1. Efectivo Flujo de Cobranza: Se validaron los métodos de pago PUE y los Complementos de Recepción de Pagos (REP 2.0) asociados a facturas PPD, logrando una base cobrada de ${formatMxn(taxes.ingresosCobradosSubtotal)}.
2. Conciliación de IVA: El IVA trasladado efectivamente cobrado asciende a ${formatMxn(taxes.ivaTrasladadoCobrado)}, frente a un IVA acreditable pagado de ${formatMxn(taxes.ivaAcreditablePagado)}, resultando en ${taxes.ivaNetoAPagar > 0 ? `un entero mensual de ${formatMxn(taxes.ivaNetoAPagar)}` : `un saldo a favor acreditable de ${formatMxn(taxes.ivaAFavor)}`}.
3. Recomendación de Control Interno: Verificar el timbrado oportuno de Complementos de Pago antes del día 5 del mes inmediato posterior respecto a los ${formatMxn(taxes.ingresosPpdPendientesSubtotal)} aún clasificados en cartera PPD.`,
  },
];
