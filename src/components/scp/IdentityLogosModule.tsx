import { ImagePlus, Trash2 } from 'lucide-react';
import { FirmIdentity, FirmLogos, TaxRegime } from '../../types/accounting';
import { TAX_REGIME_LABELS } from '../../utils/taxEngine';

interface IdentityLogosModuleProps {
  identity: FirmIdentity;
  onChangeIdentity: (updater: (prev: FirmIdentity) => FirmIdentity) => void;
}

interface LogoSlotMeta {
  key: keyof FirmLogos;
  title: string;
  description: string;
}

const LOGO_SLOTS: LogoSlotMeta[] = [
  {
    key: 'primary',
    title: '1. Logo Principal del Despacho',
    description: 'Encabezado izquierdo en reportes PDF y vista de impresión (PNG o JPG recomendado).',
  },
  {
    key: 'secondary',
    title: '2. Logo Secundario (Certificaciones / Alianzas)',
    description: 'Encabezado derecho institucional para sellos de colegio o certificaciones.',
  },
  {
    key: 'seal',
    title: '3. Sello / Distintivo Adicional',
    description: 'Se integra junto al bloque de firma del Consultor y pie documental.',
  },
];

export function IdentityLogosModule({
  identity,
  onChangeIdentity,
}: IdentityLogosModuleProps) {
  const handleLogoUpload = (slot: keyof FirmLogos, file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : null;
      if (!result) return;
      onChangeIdentity((prev) => ({
        ...prev,
        logos: {
          ...prev.logos,
          [slot]: result,
        },
      }));
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveLogo = (slot: keyof FirmLogos) => {
    onChangeIdentity((prev) => ({
      ...prev,
      logos: {
        ...prev.logos,
        [slot]: null,
      },
    }));
  };

  return (
    <div className="space-y-8">
      <div className="border-b border-slate-200 pb-5">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Identidad Corporativa y Logotipos del Despacho
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Configure los datos del despacho emisor, contribuyente evaluado, régimen fiscal y los
          tres logotipos oficiales que aparecerán en cada entregable.
        </p>
      </div>

      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Datos del Despacho y Representación Legal
            </h2>
            <p className="text-xs text-slate-500">
              Incluidos automáticamente en encabezados, dictámenes y bloques de firma.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-600">
            RFC Despacho: {identity.firmRfc}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="space-y-1.5">
            <label htmlFor="firm-name" className="block text-xs font-semibold text-slate-700">
              Nombre / Razón Social del Despacho
            </label>
            <input
              id="firm-name"
              type="text"
              value={identity.firmName}
              onChange={(e) =>
                onChangeIdentity((prev) => ({ ...prev, firmName: e.target.value }))
              }
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-[#0B162C]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="firm-rfc" className="block text-xs font-semibold text-slate-700">
              RFC del Despacho
            </label>
            <input
              id="firm-rfc"
              type="text"
              value={identity.firmRfc}
              onChange={(e) =>
                onChangeIdentity((prev) => ({
                  ...prev,
                  firmRfc: e.target.value.toUpperCase(),
                }))
              }
              className="w-full px-3.5 py-2.5 text-sm font-mono uppercase bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-[#0B162C]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="consultant-name" className="block text-xs font-semibold text-slate-700">
              Consultor / Representante Legal que Firma
            </label>
            <input
              id="consultant-name"
              type="text"
              value={identity.consultantName}
              onChange={(e) =>
                onChangeIdentity((prev) => ({ ...prev, consultantName: e.target.value }))
              }
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-[#0B162C]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="consultant-title" className="block text-xs font-semibold text-slate-700">
              Cargo / Cédula o Título Profesional
            </label>
            <input
              id="consultant-title"
              type="text"
              value={identity.consultantTitle}
              onChange={(e) =>
                onChangeIdentity((prev) => ({ ...prev, consultantTitle: e.target.value }))
              }
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-[#0B162C]"
            />
          </div>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="border-b border-slate-100 pb-4">
          <h2 className="text-base font-bold text-slate-900">
            Contribuyente Auditado y Parámetros del Periodo
          </h2>
          <p className="text-xs text-slate-500">
            El RFC del contribuyente determina la clasificación automática de cada XML en Ingresos
            o Gastos.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          <div className="space-y-1.5">
            <label htmlFor="client-name" className="block text-xs font-semibold text-slate-700">
              Razón Social / Contribuyente
            </label>
            <input
              id="client-name"
              type="text"
              value={identity.clientName}
              onChange={(e) =>
                onChangeIdentity((prev) => ({ ...prev, clientName: e.target.value }))
              }
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-[#0B162C]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="client-rfc" className="block text-xs font-semibold text-slate-700">
              RFC del Contribuyente (Para cruce CFDI)
            </label>
            <input
              id="client-rfc"
              type="text"
              value={identity.clientRfc}
              onChange={(e) =>
                onChangeIdentity((prev) => ({
                  ...prev,
                  clientRfc: e.target.value.toUpperCase(),
                }))
              }
              className="w-full px-3.5 py-2.5 text-sm font-mono uppercase bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-[#0B162C]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="fiscal-period" className="block text-xs font-semibold text-slate-700">
              Periodo Fiscal (Año-Mes)
            </label>
            <input
              id="fiscal-period"
              type="month"
              value={identity.fiscalPeriod}
              onChange={(e) =>
                onChangeIdentity((prev) => ({ ...prev, fiscalPeriod: e.target.value }))
              }
              className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-[#0B162C]"
            />
          </div>

          <div className="space-y-1.5 md:col-span-2">
            <label htmlFor="tax-regime" className="block text-xs font-semibold text-slate-700">
              Régimen Fiscal Aplicable
            </label>
            <select
              id="tax-regime"
              value={identity.taxRegime}
              onChange={(e) =>
                onChangeIdentity((prev) => ({
                  ...prev,
                  taxRegime: e.target.value as TaxRegime,
                }))
              }
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-[#0B162C]"
            >
              {Object.values(TaxRegime).map((regime) => (
                <option key={regime} value={regime}>
                  {TAX_REGIME_LABELS[regime]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="capital-social" className="block text-xs font-semibold text-slate-700">
              Capital Social Base (Balance NIF)
            </label>
            <input
              id="capital-social"
              type="number"
              min={0}
              step="1000"
              value={identity.capitalSocial}
              onChange={(e) =>
                onChangeIdentity((prev) => ({
                  ...prev,
                  capitalSocial: Math.max(0, Number(e.target.value) || 0),
                }))
              }
              className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-[#0B162C]"
            />
          </div>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="border-b border-slate-100 pb-4">
          <h2 className="text-base font-bold text-slate-900">
            Carga y Previsualización de Logotipos Oficiales (3 Posiciones)
          </h2>
          <p className="text-xs text-slate-500">
            Para incrustación directa en PDF (jsPDF), cargue imágenes PNG o JPG. Los archivos se
            conservan localmente en su navegador.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {LOGO_SLOTS.map((slot) => {
            const currentLogo = identity.logos[slot.key];
            return (
              <div
                key={slot.key}
                className="border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-4 bg-slate-50/50"
              >
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-slate-900">{slot.title}</h3>
                  <p className="text-xs text-slate-500 leading-relaxed">{slot.description}</p>
                </div>

                <div className="h-36 bg-white border border-dashed border-slate-300 rounded-lg flex items-center justify-center p-3 overflow-hidden">
                  {currentLogo ? (
                    <img
                      src={currentLogo}
                      alt={slot.title}
                      referrerPolicy="no-referrer"
                      className="max-h-full max-w-full object-contain"
                    />
                  ) : (
                    <div className="text-center space-y-1.5">
                      <ImagePlus className="w-6 h-6 text-slate-400 mx-auto" />
                      <span className="block text-xs text-slate-400">Sin imagen cargada</span>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <label className="flex-1 inline-flex items-center justify-center px-3 py-2 text-xs font-semibold text-white bg-[#0B162C] hover:bg-[#142547] rounded-lg cursor-pointer transition-colors whitespace-nowrap">
                    <span>{currentLogo ? 'Cambiar Logo' : 'Subir Imagen'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      className="sr-only"
                      onChange={(e) => handleLogoUpload(slot.key, e.target.files?.[0])}
                    />
                  </label>

                  {currentLogo && (
                    <button
                      type="button"
                      onClick={() => handleRemoveLogo(slot.key)}
                      aria-label={`Eliminar ${slot.title}`}
                      className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-red-600 hover:bg-red-50 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
