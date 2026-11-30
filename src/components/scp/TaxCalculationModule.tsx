import { FileSpreadsheet } from 'lucide-react';
import { FirmIdentity, TaxDetermination, TaxRegime } from '../../types/accounting';
import { TAX_REGIME_LABELS, formatMxn } from '../../utils/taxEngine';

interface TaxCalculationModuleProps {
  identity: FirmIdentity;
  taxes: TaxDetermination;
  onChangeIdentity: (updater: (prev: FirmIdentity) => FirmIdentity) => void;
  onExportExcel: () => void;
}

export function TaxCalculationModule({
  identity,
  taxes,
  onChangeIdentity,
  onExportExcel,
}: TaxCalculationModuleProps) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Determinación de Impuestos Mensuales (México)
          </h1>
          <p className="text-sm text-slate-600">
            Cálculo automático de ISR e IVA conforme a LISR y LIVA vigentes para el periodo{' '}
            <span className="font-mono font-semibold text-slate-900">
              {identity.fiscalPeriod}
            </span>
            .
          </p>
        </div>

        <button
          type="button"
          onClick={onExportExcel}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0B162C] hover:bg-[#142547] rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <FileSpreadsheet className="w-3.5 h-3.5 text-[#D4AF37]" />
          <span>Exportar Papeles de Trabajo (.xlsx)</span>
        </button>
      </div>

      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="space-y-1.5 md:col-span-2">
            <label htmlFor="tax-regime-calc" className="block text-xs font-semibold text-slate-700">
              Régimen de Tributación
            </label>
            <select
              id="tax-regime-calc"
              value={identity.taxRegime}
              onChange={(e) =>
                onChangeIdentity((prev) => ({
                  ...prev,
                  taxRegime: e.target.value as TaxRegime,
                }))
              }
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-[#0B162C]"
            >
              {Object.values(TaxRegime).map((regime) => (
                <option key={regime} value={regime}>
                  {TAX_REGIME_LABELS[regime]}
                </option>
              ))}
            </select>
          </div>

          {identity.taxRegime === TaxRegime.PM_GENERAL_SAS && (
            <div className="space-y-1.5">
              <label htmlFor="coef-utilidad" className="block text-xs font-semibold text-slate-700">
                Coeficiente de Utilidad (Art. 14)
              </label>
              <input
                id="coef-utilidad"
                type="number"
                min={0}
                max={1}
                step="0.0001"
                value={identity.coeficienteUtilidad}
                onChange={(e) =>
                  onChangeIdentity((prev) => ({
                    ...prev,
                    coeficienteUtilidad: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-[#0B162C]"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="pagos-prov-ant" className="block text-xs font-semibold text-slate-700">
              Pagos Provisionales ISR Anteriores
            </label>
            <input
              id="pagos-prov-ant"
              type="number"
              min={0}
              step="100"
              value={identity.pagosProvisionalesAnteriores}
              onChange={(e) =>
                onChangeIdentity((prev) => ({
                  ...prev,
                  pagosProvisionalesAnteriores: Math.max(0, Number(e.target.value) || 0),
                }))
              }
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-[#0B162C]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="saldo-favor-iva" className="block text-xs font-semibold text-slate-700">
              Saldo a Favor IVA Periodos Ant.
            </label>
            <input
              id="saldo-favor-iva"
              type="number"
              min={0}
              step="100"
              value={identity.saldoFavorIvaAnterior}
              onChange={(e) =>
                onChangeIdentity((prev) => ({
                  ...prev,
                  saldoFavorIvaAnterior: Math.max(0, Number(e.target.value) || 0),
                }))
              }
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-[#0B162C]"
            />
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-[#0B162C] text-white rounded-xl p-5">
          <div className="text-xs text-slate-300">
            {taxes.isrNetoAPagar > 0 ? 'ISR Propio a Pagar' : 'ISR a Favor / Cero'}
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#D4AF37]">
            {formatMxn(taxes.isrNetoAPagar > 0 ? taxes.isrNetoAPagar : taxes.isrAFavor)}
          </div>
          <div className="mt-1 text-xs text-slate-300 font-mono">{taxes.isrTasaAplicadaLabel}</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">
            {taxes.ivaNetoAPagar > 0 ? 'IVA Mensual a Cargo' : 'IVA a Favor del Periodo'}
          </div>
          <div
            className={`mt-1.5 text-2xl font-bold font-mono tabular-nums ${
              taxes.ivaNetoAPagar > 0 ? 'text-slate-900' : 'text-emerald-700'
            }`}
          >
            {formatMxn(taxes.ivaNetoAPagar > 0 ? taxes.ivaNetoAPagar : taxes.ivaAFavor)}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            Trasladado {formatMxn(taxes.ivaTrasladadoCobrado)} · Acred.{' '}
            {formatMxn(taxes.ivaAcreditablePagado)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Retenciones por Enterar al SAT</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatMxn(taxes.isrRetenidoPorEnterar + taxes.ivaRetenidoATerceros)}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            ISR {formatMxn(taxes.isrRetenidoPorEnterar)} · IVA{' '}
            {formatMxn(taxes.ivaRetenidoATerceros)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Total Contribuciones a Enterar</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatMxn(
              taxes.isrNetoAPagar +
                taxes.ivaNetoAPagar +
                taxes.isrRetenidoPorEnterar +
                taxes.ivaRetenidoATerceros
            )}
          </div>
          <div className="mt-1 text-xs text-slate-500">ISR propio + IVA + Retenciones</div>
        </div>
      </div>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Papeles de Trabajo — Resumen Fiscal Determinado
            </h2>
            <p className="text-xs text-slate-500">{taxes.regimeLabel}</p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {taxes.workpaperRows.length} conceptos
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Concepto Fiscal</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Base Gravable</th>
                <th className="py-3 px-4 whitespace-nowrap">Tasa / Cuota</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Importe MXN</th>
                <th className="py-3 px-4 whitespace-nowrap">Fundamento Legal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {taxes.workpaperRows.map((row, index) => {
                const isTotalRow = row.concepto.startsWith('(=)');
                return (
                  <tr
                    key={`${row.concepto}_${index}`}
                    className={isTotalRow ? 'bg-slate-50 font-semibold' : 'hover:bg-slate-50/70'}
                  >
                    <td className="py-2.5 px-4 text-slate-900">{row.concepto}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {row.base !== null ? formatMxn(row.base) : '—'}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                      {row.tasaOCuota}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                        row.importe < 0 ? 'text-emerald-700' : 'text-slate-900'
                      }`}
                    >
                      {formatMxn(row.importe)}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-500 whitespace-nowrap">
                      {row.fundamento}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
