import { FileDown, Printer } from 'lucide-react';
import {
  BalanceSheet,
  EfirmaSignatureResult,
  FirmIdentity,
  IncomeStatement,
  TaxDetermination,
} from '../../types/accounting';
import { formatMxn } from '../../utils/taxEngine';

interface DeliverablePreviewModuleProps {
  identity: FirmIdentity;
  taxes: TaxDetermination;
  incomeStatement: IncomeStatement;
  balanceSheet: BalanceSheet;
  dictamenText: string;
  signature: EfirmaSignatureResult | null;
  onDownloadPdf: () => void;
  onPrint: () => void;
}

export function DeliverablePreviewModule({
  identity,
  taxes,
  incomeStatement,
  balanceSheet,
  dictamenText,
  signature,
  onDownloadPdf,
  onPrint,
}: DeliverablePreviewModuleProps) {
  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Entregable Corporativo PDF e Impresión
          </h1>
          <p className="text-sm text-slate-600">
            Vista previa editorial lista para firma autógrafa, electrónica e.firma y entrega
            ejecutiva.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onPrint}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-[#0B162C] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Printer className="w-4 h-4" />
            <span>Imprimir</span>
          </button>

          <button
            type="button"
            onClick={onDownloadPdf}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold text-[#0B162C] bg-[#D4AF37] hover:bg-[#c29b29] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <FileDown className="w-4 h-4" />
            <span>Generar Entregable PDF</span>
          </button>
        </div>
      </div>

      {/* Editorial Document Sheet */}
      <article className="print-only-container bg-white border border-slate-200 rounded-xl shadow-sm max-w-4xl mx-auto overflow-hidden">
        {/* Top Corporate Navy & Gold Header */}
        <header className="bg-[#0B162C] text-white px-8 py-6 border-b-4 border-[#C59B27]">
          <div className="flex flex-wrap items-center justify-between gap-6">
            <div className="flex items-center gap-4 min-w-0">
              {identity.logos.primary && (
                <img
                  src={identity.logos.primary}
                  alt="Logo principal del despacho"
                  referrerPolicy="no-referrer"
                  className="h-14 w-auto max-w-[120px] object-contain bg-white/95 p-1.5 rounded"
                />
              )}
              <div className="min-w-0">
                <h2 className="text-lg font-bold tracking-wide text-white">
                  {identity.firmName}
                </h2>
                <div className="mt-1 text-xs text-slate-300 font-mono">
                  RFC: {identity.firmRfc} · Resp. Legal: {identity.consultantName}
                </div>
                <div className="text-xs text-[#D4AF37] mt-0.5">
                  Dictamen Fiscal, Papeles de Trabajo y Estados Financieros (NIF)
                </div>
              </div>
            </div>

            {identity.logos.secondary && (
              <img
                src={identity.logos.secondary}
                alt="Logo secundario o certificación"
                referrerPolicy="no-referrer"
                className="h-14 w-auto max-w-[120px] object-contain bg-white/95 p-1.5 rounded shrink-0"
              />
            )}
          </div>
        </header>

        <div className="p-8 space-y-8 text-slate-900">
          {/* Client Summary */}
          <section className="grid grid-cols-2 md:grid-cols-4 gap-4 pb-6 border-b border-slate-200 text-xs">
            <div>
              <div className="text-slate-500">Contribuyente</div>
              <div className="font-bold text-slate-900 mt-0.5">{identity.clientName}</div>
            </div>
            <div>
              <div className="text-slate-500">RFC Contribuyente</div>
              <div className="font-mono font-bold text-slate-900 mt-0.5">{identity.clientRfc}</div>
            </div>
            <div>
              <div className="text-slate-500">Periodo Evaluado</div>
              <div className="font-mono font-bold text-slate-900 mt-0.5">
                {identity.fiscalPeriod}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Régimen Fiscal</div>
              <div className="font-semibold text-slate-900 mt-0.5">{taxes.regimeLabel}</div>
            </div>
          </section>

          {/* Tax Summary Table */}
          <section className="space-y-3">
            <h3 className="text-sm font-bold text-[#0B162C]">
              1. Resumen de Determinación de Impuestos Mensuales
            </h3>
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-2.5 px-3">Concepto</th>
                    <th className="py-2.5 px-3 text-right">Importe MXN</th>
                    <th className="py-2.5 px-3">Fundamento</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {taxes.workpaperRows.map((row, idx) => (
                    <tr
                      key={`${row.concepto}_${idx}`}
                      className={row.concepto.startsWith('(=)') ? 'bg-slate-50 font-bold' : ''}
                    >
                      <td className="py-2 px-3">{row.concepto}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                        {formatMxn(row.importe)}
                      </td>
                      <td className="py-2 px-3 text-slate-500">{row.fundamento}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* NIF Financial Statements */}
          <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2.5">
              <h3 className="text-sm font-bold text-[#0B162C]">
                2. Estado de Resultados (NIF B-3)
              </h3>
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-xs border-collapse">
                  <tbody className="divide-y divide-slate-100">
                    <tr>
                      <td className="py-2 px-3">Ingresos de Operación</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                        {formatMxn(incomeStatement.ingresosOperacion)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2 px-3">Gastos Generales</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                        {formatMxn(incomeStatement.gastosOperacion)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2 px-3">Provisión ISR</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                        {formatMxn(incomeStatement.isrProvision)}
                      </td>
                    </tr>
                    <tr className="bg-[#0B162C] text-white font-bold">
                      <td className="py-2.5 px-3">Utilidad Neta del Periodo</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#D4AF37]">
                        {formatMxn(incomeStatement.utilidadNeta)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div className="space-y-2.5">
              <h3 className="text-sm font-bold text-[#0B162C]">
                3. Situación Financiera (NIF B-6)
              </h3>
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-xs border-collapse">
                  <tbody className="divide-y divide-slate-100">
                    <tr>
                      <td className="py-2 px-3">Total Activo Circulante</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                        {formatMxn(balanceSheet.totalActivo)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2 px-3">Total Pasivo Corto Plazo</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                        {formatMxn(balanceSheet.totalPasivo)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2 px-3">Total Capital Contable</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                        {formatMxn(balanceSheet.totalCapital)}
                      </td>
                    </tr>
                    <tr className="bg-[#0B162C] text-white font-bold">
                      <td className="py-2.5 px-3">Pasivo + Capital</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#D4AF37]">
                        {formatMxn(balanceSheet.totalPasivoYCapital)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          {/* Dictamen Text */}
          <section className="space-y-2.5">
            <h3 className="text-sm font-bold text-[#0B162C]">
              4. Dictamen e Informe Profesional
            </h3>
            <div className="p-5 bg-slate-50 border border-slate-200 rounded-lg text-xs leading-relaxed whitespace-pre-wrap text-slate-800">
              {dictamenText}
            </div>
          </section>

          {/* Electronic Signature Block */}
          <section className="space-y-3">
            <h3 className="text-sm font-bold text-[#0B162C]">
              5. Sello Digital y Firma Electrónica Avanzada (e.firma SAT)
            </h3>
            {signature ? (
              <div className="border border-slate-300 rounded-lg p-4 bg-slate-50 space-y-2.5 text-[11px]">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pb-2 border-b border-slate-200">
                  <div>
                    <span className="text-slate-500 block">Firmante Certificado</span>
                    <span className="font-bold text-slate-900">
                      {signature.certificate.commonName}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">RFC / CURP</span>
                    <span className="font-mono text-slate-900">
                      {signature.certificate.rfc} · {signature.certificate.curp}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Serie del Certificado / Timestamp</span>
                    <span className="font-mono tabular-nums text-slate-900">
                      {signature.certificate.serialNumberSat} · {signature.signedAtIso}
                    </span>
                  </div>
                </div>
                <div>
                  <span className="font-semibold text-slate-600 block">Cadena Original:</span>
                  <code className="font-mono break-all text-slate-800">
                    {signature.cadenaOriginal}
                  </code>
                </div>
                <div>
                  <span className="font-semibold text-slate-600 block">Sello Digital (RSA-SHA256):</span>
                  <code className="font-mono break-all text-slate-900">
                    {signature.selloDigital}
                  </code>
                </div>
                <div>
                  <span className="font-semibold text-slate-600 block">Hash Sello de Tiempo:</span>
                  <code className="font-mono break-all text-slate-800">
                    {signature.timestampHashSha256}
                  </code>
                </div>
              </div>
            ) : (
              <div className="p-4 border border-dashed border-slate-300 rounded-lg text-xs text-slate-500">
                Pendiente de firma electrónica. Diríjase al módulo &ldquo;e.firma SAT y Sello&rdquo;
                para firmar criptográficamente este entregable.
              </div>
            )}
          </section>

          {/* Footer & Consultant Signature Block */}
          <footer className="pt-8 border-t border-slate-200 flex flex-wrap items-end justify-between gap-6">
            <div className="space-y-1">
              <div className="w-64 border-b border-[#C59B27] pb-2 mb-2" />
              <div className="text-sm font-bold text-[#0B162C]">{identity.consultantName}</div>
              <div className="text-xs text-slate-600">
                {identity.consultantTitle} — {identity.firmName}
              </div>
              <div className="text-xs font-mono text-slate-500">
                RFC Despacho: {identity.firmRfc}
              </div>
            </div>

            {identity.logos.seal && (
              <div className="flex flex-col items-end gap-1">
                <img
                  src={identity.logos.seal}
                  alt="Sello o distintivo oficial del despacho"
                  referrerPolicy="no-referrer"
                  className="h-20 w-auto max-w-[140px] object-contain"
                />
                <span className="text-[11px] text-slate-400">Sello / Distintivo Oficial</span>
              </div>
            )}
          </footer>
        </div>
      </article>
    </div>
  );
}
