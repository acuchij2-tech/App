import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  FileUp,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { CfdiClassification, CfdiRecord } from '../../types/accounting';
import { CfdiVerificationResult } from '../../utils/cfdiIntegrity';
import { formatMxn } from '../../utils/taxEngine';

interface CfdiControlModuleProps {
  cfdis: CfdiRecord[];
  entityRfc: string;
  pendingVerifications: CfdiVerificationResult[];
  onVerifyXmlFiles: (files: FileList) => void;
  onSimulateInvalidTest: () => void;
  onCommitVerifiedBatch: () => void;
  onDiscardVerificationBatch: () => void;
  onLoadDemoBatch: () => void;
  onRemoveCfdi: (id: string) => void;
  onClearAllCfdis: () => void;
  onExportExcel: () => void;
  uploadNotice: { type: 'success' | 'error'; message: string } | null;
}

type CfdiFilter = 'ALL' | CfdiClassification;

const CLASSIFICATION_LABELS: Record<CfdiClassification, string> = {
  [CfdiClassification.INGRESO_COBRADO]: 'Ingreso Cobrado',
  [CfdiClassification.INGRESO_PPD]: 'Ingreso PPD (Por Cobrar)',
  [CfdiClassification.GASTO_DEDUCIBLE]: 'Gasto Deducible',
  [CfdiClassification.COMPLEMENTO_PAGO]: 'Complemento Pago (REP)',
  [CfdiClassification.EGRESO_NOTA_CREDITO]: 'Nota de Crédito',
  [CfdiClassification.OTRO]: 'Otro CFDI',
};

export function CfdiControlModule({
  cfdis,
  entityRfc,
  pendingVerifications,
  onVerifyXmlFiles,
  onSimulateInvalidTest,
  onCommitVerifiedBatch,
  onDiscardVerificationBatch,
  onLoadDemoBatch,
  onRemoveCfdi,
  onClearAllCfdis,
  onExportExcel,
  uploadNotice,
}: CfdiControlModuleProps) {
  const [filter, setFilter] = useState<CfdiFilter>('ALL');
  const [search, setSearch] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  const verificationStats = useMemo(() => {
    const validCount = pendingVerifications.filter((v) => v.status === 'VALID').length;
    const warningCount = pendingVerifications.filter((v) => v.status === 'WARNING').length;
    const invalidCount = pendingVerifications.filter((v) => v.status === 'INVALID').length;
    const loadableCount = validCount + warningCount;
    return { validCount, warningCount, invalidCount, loadableCount };
  }, [pendingVerifications]);

  const summary = useMemo(() => {
    const cobrados = cfdis
      .filter((c) => c.classification === CfdiClassification.INGRESO_COBRADO)
      .reduce((s, c) => s + c.subtotal, 0);
    const ppd = cfdis
      .filter((c) => c.classification === CfdiClassification.INGRESO_PPD)
      .reduce((s, c) => s + c.subtotal, 0);
    const gastos = cfdis
      .filter((c) => c.classification === CfdiClassification.GASTO_DEDUCIBLE)
      .reduce((s, c) => s + c.subtotal, 0);
    const retenciones = cfdis
      .filter((c) => c.classification === CfdiClassification.GASTO_DEDUCIBLE)
      .reduce((s, c) => s + c.retencionIsr + c.retencionIva, 0);
    return { cobrados, ppd, gastos, retenciones };
  }, [cfdis]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cfdis.filter((c) => {
      if (filter !== 'ALL' && c.classification !== filter) return false;
      if (!q) return true;
      return (
        c.uuid.toLowerCase().includes(q) ||
        c.rfcEmisor.toLowerCase().includes(q) ||
        c.nombreEmisor.toLowerCase().includes(q) ||
        c.rfcReceptor.toLowerCase().includes(q) ||
        c.nombreReceptor.toLowerCase().includes(q) ||
        c.conceptoPrincipal.toLowerCase().includes(q)
      );
    });
  }, [cfdis, filter, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Control Masivo de CFDI 4.0 (XML)
          </h1>
          <p className="text-sm text-slate-600">
            Verificación previa de integridad Anexo 20 SAT 4.0, lectura con DOMParser y
            clasificación automática para el RFC{' '}
            <span className="font-mono font-semibold text-slate-900">{entityRfc}</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onSimulateInvalidTest}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-red-800 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <ShieldAlert className="w-3.5 h-3.5 text-red-700" />
            <span>Probar Verificador c/Error SAT 4.0</span>
          </button>

          <button
            type="button"
            onClick={onLoadDemoBatch}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#0B162C] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#C59B27]" />
            <span>Cargar Lote XML Demo</span>
          </button>

          <button
            type="button"
            onClick={onExportExcel}
            disabled={cfdis.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0B162C] hover:bg-[#142547] disabled:bg-slate-300 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span>Exportar a Excel (.xlsx)</span>
          </button>
        </div>
      </div>

      {uploadNotice && (
        <div
          role="alert"
          className={`p-4 rounded-xl border text-xs leading-relaxed flex items-start gap-2.5 ${
            uploadNotice.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          {uploadNotice.type === 'error' ? (
            <ShieldAlert className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
          )}
          <span>{uploadNotice.message}</span>
        </div>
      )}

      {/* Pre-Load Integrity Verification Panel */}
      {pendingVerifications.length > 0 && (
        <section
          aria-label="Verificación de integridad XML SAT 4.0"
          className="bg-white border border-slate-300 rounded-xl overflow-hidden shadow-sm"
        >
          {verificationStats.invalidCount > 0 ? (
            <div
              role="alert"
              className="px-5 py-4 bg-red-50 border-b border-red-200 flex flex-wrap items-start justify-between gap-4"
            >
              <div className="flex items-start gap-3">
                <ShieldAlert className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="text-sm font-bold text-red-950">
                    Alerta de Esquema SAT 4.0: {verificationStats.invalidCount}{' '}
                    {verificationStats.invalidCount === 1
                      ? 'archivo no cumple'
                      : 'archivos no cumplen'}{' '}
                    con los requisitos del Anexo 20
                  </div>
                  <p className="text-xs text-red-800 leading-relaxed">
                    Los comprobantes con incumplimientos críticos fueron bloqueados antes de
                    ingresar a la contabilidad. Revise el detalle técnico abajo o procese
                    únicamente los archivos válidos.
                  </p>
                </div>
              </div>

              <div className="text-xs font-mono tabular-nums text-red-900 font-semibold shrink-0">
                Válidos: {verificationStats.loadableCount} · Rechazados:{' '}
                {verificationStats.invalidCount}
              </div>
            </div>
          ) : (
            <div className="px-5 py-4 bg-emerald-50 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0" />
                <div>
                  <div className="text-sm font-bold text-emerald-950">
                    Verificación SAT CFDI 4.0 Aprobada ({verificationStats.loadableCount}{' '}
                    {verificationStats.loadableCount === 1 ? 'archivo' : 'archivos'})
                  </div>
                  <p className="text-xs text-emerald-800">
                    Todos los XML cumplen con la estructura Anexo 20 (Versión 4.0, Emisor, Receptor,
                    ObjetoImp y Timbre Fiscal Digital).
                  </p>
                </div>
              </div>
            </div>
          )}

          <div className="divide-y divide-slate-200 max-h-[380px] overflow-y-auto">
            {pendingVerifications.map((ver) => (
              <div key={ver.id} className="p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {ver.status === 'VALID' && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                    )}
                    {ver.status === 'WARNING' && (
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    )}
                    {ver.status === 'INVALID' && (
                      <XCircle className="w-4 h-4 text-red-700 shrink-0" />
                    )}

                    <span className="text-xs font-mono font-bold text-slate-900 truncate">
                      {ver.fileName}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-slate-600 shrink-0">
                    <span>v{ver.detectedVersion}</span>
                    <span aria-hidden="true">·</span>
                    <span>E: {ver.rfcEmisor}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatMxn(ver.total)}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`font-sans font-bold ${
                        ver.status === 'VALID'
                          ? 'text-emerald-700'
                          : ver.status === 'WARNING'
                          ? 'text-amber-700'
                          : 'text-red-700'
                      }`}
                    >
                      {ver.status === 'VALID'
                        ? 'Cumple SAT 4.0'
                        : ver.status === 'WARNING'
                        ? 'Advertencia'
                        : 'Inválido SAT 4.0'}
                    </span>
                  </div>
                </div>

                {ver.issues.length > 0 && (
                  <ul className="pl-6 space-y-1">
                    {ver.issues.map((issue, idx) => (
                      <li
                        key={`${ver.id}_${issue.code}_${idx}`}
                        className={`text-xs leading-relaxed ${
                          issue.severity === 'error' ? 'text-red-800' : 'text-amber-800'
                        }`}
                      >
                        <span className="font-mono font-semibold mr-1.5">[{issue.code}]</span>
                        <span className="font-mono text-slate-600 mr-1.5">{issue.node}:</span>
                        <span>{issue.message}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>

          <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-slate-600">
              {verificationStats.loadableCount > 0
                ? `Listos para procesar: ${verificationStats.loadableCount} comprobante(s) válidos.`
                : 'Ningún archivo de este lote cumple con el esquema SAT 4.0 para procesarse.'}
            </span>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onDiscardVerificationBatch}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Descartar Lote
              </button>

              <button
                type="button"
                onClick={onCommitVerifiedBatch}
                disabled={verificationStats.loadableCount === 0}
                className="px-4 py-2 text-xs font-bold text-[#0B162C] bg-[#D4AF37] hover:bg-[#c29b29] disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Procesar y Cargar Válidos ({verificationStats.loadableCount})
              </button>
            </div>
          </div>
        </section>
      )}

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (e.dataTransfer.files.length > 0) {
            onVerifyXmlFiles(e.dataTransfer.files);
          }
        }}
        className={`border-2 border-dashed rounded-xl p-6 text-center transition-colors ${
          isDragging
            ? 'border-[#C59B27] bg-amber-50/40'
            : 'border-slate-300 bg-white hover:border-slate-400'
        }`}
      >
        <FileUp className="w-7 h-7 text-[#0B162C] mx-auto mb-2" />
        <p className="text-sm font-semibold text-slate-900">
          Arrastre archivos .xml para verificar integridad SAT 4.0 antes de la carga
        </p>
        <p className="text-xs text-slate-500 mt-1 mb-4">
          Valida Versión 4.0, Exportación, Domicilio y Régimen Receptor, ObjetoImp, Reglas PPD/99,
          Timbre Fiscal y cuadre aritmético antes de guardar.
        </p>
        <label className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-[#0B162C] bg-[#D4AF37] hover:bg-[#c29b29] rounded-lg cursor-pointer transition-colors whitespace-nowrap">
          <span>Verificar y Seleccionar XML</span>
          <input
            type="file"
            accept=".xml,text/xml,application/xml"
            multiple
            className="sr-only"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onVerifyXmlFiles(e.target.files);
                e.target.value = '';
              }
            }}
          />
        </label>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Ingresos Cobrados (PUE + REP)</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
            {formatMxn(summary.cobrados)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Ingresos PPD Sin Cobro</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700">
            {formatMxn(summary.ppd)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Gastos Deducibles (Subtotal)</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
            {formatMxn(summary.gastos)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Retenciones Efectuadas (ISR + IVA)</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
            {formatMxn(summary.retenciones)}
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'ALL', label: 'Todos' },
                { id: CfdiClassification.INGRESO_COBRADO, label: 'Ingresos Cobrados' },
                { id: CfdiClassification.INGRESO_PPD, label: 'PPD Pendiente' },
                { id: CfdiClassification.GASTO_DEDUCIBLE, label: 'Gastos' },
                { id: CfdiClassification.COMPLEMENTO_PAGO, label: 'Pagos REP' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  filter === tab.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar UUID, RFC o razón social..."
                aria-label="Buscar comprobantes CFDI"
                className="w-60 pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#0B162C]"
              />
            </div>

            {cfdis.length > 0 && (
              <button
                type="button"
                onClick={onClearAllCfdis}
                className="px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Limpiar Todo
              </button>
            )}
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-800">
              {cfdis.length === 0
                ? 'Aún no hay comprobantes XML cargados'
                : 'Ningún CFDI coincide con el filtro actual'}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Cargue sus XML 4.0 arriba o utilice el lote de demostración para generar los cálculos
              fiscales y libros contables automáticamente.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-3 whitespace-nowrap">Fecha / UUID</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Clasificación</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Emisor / Receptor</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Pago</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Subtotal</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">IVA</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Retenciones</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Total</th>
                  <th className="py-2.5 px-2 text-right whitespace-nowrap">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filtered.map((item) => {
                  const retTotal = item.retencionIsr + item.retencionIva;
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-3 align-top">
                        <div className="font-mono tabular-nums font-semibold text-slate-900">
                          {item.fecha}
                        </div>
                        <div
                          className="font-mono text-[11px] text-slate-500 max-w-[165px] truncate"
                          title={item.uuid}
                        >
                          {item.uuid}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 align-top">
                        <div className="font-semibold text-slate-900 whitespace-nowrap">
                          {CLASSIFICATION_LABELS[item.classification]}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Tipo {item.tipoComprobante} · CFDI {item.version}
                          {item.hasRepPayment ? ' · Cobrado c/REP' : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 align-top max-w-[240px]">
                        <div className="font-medium text-slate-900 truncate" title={item.nombreEmisor}>
                          E: {item.rfcEmisor} · {item.nombreEmisor}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate" title={item.nombreReceptor}>
                          R: {item.rfcReceptor} · {item.nombreReceptor}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 align-top whitespace-nowrap font-mono tabular-nums text-slate-700">
                        {item.metodoPago} · {item.formaPago}
                      </td>
                      <td className="py-2.5 px-3 align-top text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {formatMxn(item.subtotal)}
                      </td>
                      <td className="py-2.5 px-3 align-top text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatMxn(item.ivaTrasladado)}
                      </td>
                      <td className="py-2.5 px-3 align-top text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {retTotal > 0 ? formatMxn(retTotal) : '—'}
                      </td>
                      <td className="py-2.5 px-3 align-top text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                        {formatMxn(item.total)}
                      </td>
                      <td className="py-2.5 px-2 align-top text-right">
                        <button
                          type="button"
                          onClick={() => onRemoveCfdi(item.id)}
                          aria-label={`Eliminar CFDI ${item.uuid}`}
                          className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
