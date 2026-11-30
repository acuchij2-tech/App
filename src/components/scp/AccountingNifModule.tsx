import { CheckCircle2, FileText } from 'lucide-react';
import { useState } from 'react';
import {
  BalanceSheet,
  FirmIdentity,
  IncomeStatement,
  JournalEntry,
  LedgerAccount,
  TaxDetermination,
  TrialBalanceRow,
} from '../../types/accounting';
import { DICTAMEN_TEMPLATES } from '../../utils/accountingEngine';
import { formatMxn } from '../../utils/taxEngine';

interface AccountingNifModuleProps {
  identity: FirmIdentity;
  taxes: TaxDetermination;
  journal: JournalEntry[];
  ledger: LedgerAccount[];
  trialBalance: TrialBalanceRow[];
  incomeStatement: IncomeStatement;
  balanceSheet: BalanceSheet;
  dictamenText: string;
  onChangeDictamen: (text: string) => void;
}

type AccountingSubTab =
  | 'diario'
  | 'mayor'
  | 'balanza'
  | 'resultados'
  | 'balance'
  | 'dictamen';

const SUB_TABS: Array<{ id: AccountingSubTab; label: string }> = [
  { id: 'diario', label: 'Libro Diario' },
  { id: 'mayor', label: 'Libro Mayor' },
  { id: 'balanza', label: 'Balanza de Comprobación' },
  { id: 'resultados', label: 'Estado de Resultados (NIF B-3)' },
  { id: 'balance', label: 'Balance General (NIF B-6)' },
  { id: 'dictamen', label: 'Dictámenes e Informes' },
];

export function AccountingNifModule({
  identity,
  taxes,
  journal,
  ledger,
  trialBalance,
  incomeStatement,
  balanceSheet,
  dictamenText,
  onChangeDictamen,
}: AccountingNifModuleProps) {
  const [subTab, setSubTab] = useState<AccountingSubTab>('diario');

  const totalMovDebe = trialBalance.reduce((s, r) => s + r.movimientoDebe, 0);
  const totalMovHaber = trialBalance.reduce((s, r) => s + r.movimientoHaber, 0);
  const totalFinDebe = trialBalance.reduce((s, r) => s + r.saldoFinalDebe, 0);
  const totalFinHaber = trialBalance.reduce((s, r) => s + r.saldoFinalHaber, 0);

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-5">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Libros Contables y Estados Financieros (NIF)
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Contabilidad electrónica generada automáticamente a partir de los XML cargados, con
          cuadre de partida doble y dictamen profesional.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-xl w-fit">
        {SUB_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              subTab === tab.id
                ? 'bg-[#0B162C] text-white shadow-sm'
                : 'text-slate-700 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {subTab === 'diario' && (
        <div className="space-y-4">
          {journal.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              Cargue comprobantes XML en el módulo Control de CFDI para generar las pólizas del
              Libro Diario.
            </div>
          ) : (
            journal.map((entry) => (
              <div
                key={entry.id}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden"
              >
                <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 text-xs">
                    <span className="font-mono font-bold text-[#0B162C]">
                      Póliza {entry.polizaNumber}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="font-semibold text-slate-700">{entry.tipo}</span>
                    <span className="text-slate-400">·</span>
                    <span className="font-mono tabular-nums text-slate-600">{entry.fecha}</span>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500 truncate max-w-xs">
                    {entry.uuid}
                  </span>
                </div>

                <div className="px-5 py-2.5 text-xs text-slate-700 border-b border-slate-100">
                  {entry.concepto}
                </div>

                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="text-slate-500 border-b border-slate-100">
                      <th className="py-2 px-5 w-28">Cuenta</th>
                      <th className="py-2 px-5">Nombre de la Cuenta</th>
                      <th className="py-2 px-5 text-right w-36">Debe</th>
                      <th className="py-2 px-5 text-right w-36">Haber</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {entry.lines.map((line, i) => (
                      <tr key={`${entry.id}_${i}`}>
                        <td className="py-2 px-5 font-mono text-slate-600">{line.accountCode}</td>
                        <td className="py-2 px-5 text-slate-900">{line.accountName}</td>
                        <td className="py-2 px-5 text-right font-mono tabular-nums text-slate-900">
                          {line.debe > 0 ? formatMxn(line.debe) : ''}
                        </td>
                        <td className="py-2 px-5 text-right font-mono tabular-nums text-slate-900">
                          {line.haber > 0 ? formatMxn(line.haber) : ''}
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-slate-50 font-bold">
                      <td colSpan={2} className="py-2 px-5 text-right text-slate-600">
                        Sumas Iguales Póliza
                      </td>
                      <td className="py-2 px-5 text-right font-mono tabular-nums text-slate-900">
                        {formatMxn(entry.totalDebe)}
                      </td>
                      <td className="py-2 px-5 text-right font-mono tabular-nums text-slate-900">
                        {formatMxn(entry.totalHaber)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            ))
          )}
        </div>
      )}

      {subTab === 'mayor' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {ledger.length === 0 ? (
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              No hay movimientos en el Libro Mayor todavía.
            </div>
          ) : (
            ledger.map((acc) => (
              <div
                key={acc.code}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
              >
                <div className="px-4 py-3 bg-[#0B162C] text-white flex items-center justify-between gap-3">
                  <div className="text-xs font-semibold truncate">
                    <span className="font-mono text-[#D4AF37] mr-2">{acc.code}</span>
                    {acc.name}
                  </div>
                  <span className="text-[11px] text-slate-300 shrink-0">
                    Nat. {acc.nature}
                  </span>
                </div>

                <div className="flex-1 overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-2 px-3">Póliza</th>
                        <th className="py-2 px-3">Fecha</th>
                        <th className="py-2 px-3 text-right">Debe</th>
                        <th className="py-2 px-3 text-right">Haber</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {acc.movements.map((m, idx) => (
                        <tr key={`${acc.code}_${idx}`}>
                          <td className="py-1.5 px-3 font-mono text-slate-700">{m.polizaNumber}</td>
                          <td className="py-1.5 px-3 font-mono tabular-nums text-slate-500">
                            {m.fecha}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-900">
                            {m.debe > 0 ? formatMxn(m.debe) : '—'}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-900">
                            {m.haber > 0 ? formatMxn(m.haber) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs font-bold">
                  <span className="text-slate-600">Saldo Final de Cuenta</span>
                  <span className="font-mono tabular-nums text-[#0B162C]">
                    {formatMxn(acc.saldoFinal)}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {subTab === 'balanza' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Balanza de Comprobación — {identity.clientName}
              </h2>
              <p className="text-xs text-slate-500">
                Periodo {identity.fiscalPeriod} · Cifras expresadas en Pesos Mexicanos (MXN)
              </p>
            </div>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {Math.abs(totalFinDebe - totalFinHaber) < 0.05
                  ? 'Cuadre Verificado (Debe = Haber)'
                  : 'Revisar diferencias'}
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-3 px-4">Código</th>
                  <th className="py-3 px-4">Cuenta Contable</th>
                  <th className="py-3 px-4 text-right">Saldo Ini. Debe</th>
                  <th className="py-3 px-4 text-right">Saldo Ini. Haber</th>
                  <th className="py-3 px-4 text-right">Mov. Debe</th>
                  <th className="py-3 px-4 text-right">Mov. Haber</th>
                  <th className="py-3 px-4 text-right">Saldo Fin. Debe</th>
                  <th className="py-3 px-4 text-right">Saldo Fin. Haber</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {trialBalance.map((row) => (
                  <tr key={row.code} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono text-slate-600">{row.code}</td>
                    <td className="py-2.5 px-4 font-medium text-slate-900">{row.name}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                      {formatMxn(row.saldoInicialDebe)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                      {formatMxn(row.saldoInicialHaber)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                      {formatMxn(row.movimientoDebe)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                      {formatMxn(row.movimientoHaber)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {formatMxn(row.saldoFinalDebe)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {formatMxn(row.saldoFinalHaber)}
                    </td>
                  </tr>
                ))}
                <tr className="bg-[#0B162C] text-white font-bold">
                  <td colSpan={4} className="py-3 px-4 text-right">
                    SUMAS IGUALES
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {formatMxn(totalMovDebe)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {formatMxn(totalMovHaber)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-[#D4AF37]">
                    {formatMxn(totalFinDebe)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-[#D4AF37]">
                    {formatMxn(totalFinHaber)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'resultados' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-3xl space-y-5">
          <div className="border-b border-slate-200 pb-4">
            <h2 className="text-base font-bold text-slate-900">
              Estado de Resultados Integral (NIF B-3)
            </h2>
            <p className="text-xs text-slate-500">
              {identity.clientName} ({identity.clientRfc}) · Periodo {identity.fiscalPeriod}
            </p>
          </div>

          <table className="w-full text-sm border-collapse">
            <tbody className="divide-y divide-slate-100">
              <tr>
                <td className="py-3 text-slate-800">Ingresos por Servicios y Ventas Netas</td>
                <td className="py-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                  {formatMxn(incomeStatement.ingresosOperacion)}
                </td>
              </tr>
              <tr>
                <td className="py-3 text-slate-800">(-) Gastos Generales de Operación</td>
                <td className="py-3 text-right font-mono tabular-nums text-red-700">
                  ({formatMxn(incomeStatement.gastosOperacion)})
                </td>
              </tr>
              <tr className="bg-slate-50 font-semibold">
                <td className="py-3 px-2 text-slate-900">(=) Utilidad / Pérdida de Operación</td>
                <td className="py-3 px-2 text-right font-mono tabular-nums text-slate-900">
                  {formatMxn(incomeStatement.utilidadOperacion)}
                </td>
              </tr>
              <tr>
                <td className="py-3 text-slate-800">(-) Provisión de ISR del Periodo</td>
                <td className="py-3 text-right font-mono tabular-nums text-slate-700">
                  ({formatMxn(incomeStatement.isrProvision)})
                </td>
              </tr>
              <tr className="bg-[#0B162C] text-white font-bold">
                <td className="py-3.5 px-3">(=) Utilidad / Pérdida Neta Integral</td>
                <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#D4AF37]">
                  {formatMxn(incomeStatement.utilidadNeta)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'balance' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Estado de Situación Financiera / Balance General (NIF B-6)
              </h2>
              <p className="text-xs text-slate-500">
                {identity.clientName} ({identity.clientRfc}) · Al cierre de {identity.fiscalPeriod}
              </p>
            </div>
            <span
              className={`text-xs font-semibold ${
                balanceSheet.isBalanced ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {balanceSheet.isBalanced
                ? 'Ecuación Contable Verificada: Activo = Pasivo + Capital'
                : 'Descuadre detectado'}
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-[#0B162C] border-b border-slate-200 pb-2">
                ACTIVO CIRCULANTE
              </h3>
              <table className="w-full text-sm border-collapse">
                <tbody className="divide-y divide-slate-100">
                  {balanceSheet.activoCirculante.map((row) => (
                    <tr key={row.name}>
                      <td className="py-2.5 text-slate-800">{row.name}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-slate-900">
                        {formatMxn(row.amount)}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-[#0B162C] text-white font-bold">
                    <td className="py-3 px-3">TOTAL ACTIVO</td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-[#D4AF37]">
                      {formatMxn(balanceSheet.totalActivo)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="space-y-6">
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-[#0B162C] border-b border-slate-200 pb-2">
                  PASIVO A CORTO PLAZO
                </h3>
                <table className="w-full text-sm border-collapse">
                  <tbody className="divide-y divide-slate-100">
                    {balanceSheet.pasivoCortoPlazo.length === 0 ? (
                      <tr>
                        <td className="py-2.5 text-slate-400 italic">Sin pasivos acumulados</td>
                        <td className="py-2.5 text-right font-mono tabular-nums">$0.00</td>
                      </tr>
                    ) : (
                      balanceSheet.pasivoCortoPlazo.map((row) => (
                        <tr key={row.name}>
                          <td className="py-2.5 text-slate-800">{row.name}</td>
                          <td className="py-2.5 text-right font-mono tabular-nums text-slate-900">
                            {formatMxn(row.amount)}
                          </td>
                        </tr>
                      ))
                    )}
                    <tr className="bg-slate-100 font-semibold">
                      <td className="py-2.5 px-2 text-slate-900">Total Pasivo</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-900">
                        {formatMxn(balanceSheet.totalPasivo)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="space-y-3">
                <h3 className="text-sm font-bold text-[#0B162C] border-b border-slate-200 pb-2">
                  CAPITAL CONTABLE
                </h3>
                <table className="w-full text-sm border-collapse">
                  <tbody className="divide-y divide-slate-100">
                    {balanceSheet.capitalContable.map((row) => (
                      <tr key={row.name}>
                        <td className="py-2.5 text-slate-800">{row.name}</td>
                        <td className="py-2.5 text-right font-mono tabular-nums text-slate-900">
                          {formatMxn(row.amount)}
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-[#0B162C] text-white font-bold">
                      <td className="py-3 px-3">TOTAL PASIVO + CAPITAL</td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#D4AF37]">
                        {formatMxn(balanceSheet.totalPasivoYCapital)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {subTab === 'dictamen' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Módulo de Dictámenes e Informes Financieros
              </h2>
              <p className="text-xs text-slate-500">
                Seleccione una plantilla técnica auto-calculada o edite libremente el texto antes
                de firmar con e.firma.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {DICTAMEN_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() =>
                    onChangeDictamen(
                      tpl.generate(identity, taxes, incomeStatement, balanceSheet)
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#0B162C] bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <FileText className="w-3.5 h-3.5 text-[#C59B27]" />
                  <span>Aplicar: {tpl.title}</span>
                </button>
              ))}
            </div>
          </div>

          <textarea
            rows={18}
            value={dictamenText}
            onChange={(e) => onChangeDictamen(e.target.value)}
            aria-label="Texto editable del dictamen o informe financiero"
            className="w-full px-4 py-3 text-sm leading-relaxed text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-[#0B162C] resize-y"
          />
        </div>
      )}
    </div>
  );
}
