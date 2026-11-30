import { CheckCircle2, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import {
  BalanceSheet,
  CertificateInfo,
  EfirmaSignatureResult,
  FirmIdentity,
  IncomeStatement,
  TaxDetermination,
} from '../../types/accounting';
import {
  generateLocalTestEfirma,
  parseSatCertificate,
  signFinancialDeliverable,
} from '../../utils/efirmaCrypto';

interface EfirmaModuleProps {
  identity: FirmIdentity;
  taxes: TaxDetermination;
  incomeStatement: IncomeStatement;
  balanceSheet: BalanceSheet;
  dictamenText: string;
  certInfo: CertificateInfo | null;
  keyBytes: Uint8Array | null;
  keyFileName: string | null;
  signature: EfirmaSignatureResult | null;
  onCertificateLoaded: (info: CertificateInfo) => void;
  onKeyLoaded: (bytes: Uint8Array, fileName: string) => void;
  onSigned: (result: EfirmaSignatureResult) => void;
}

export function EfirmaModule({
  identity,
  taxes,
  incomeStatement,
  balanceSheet,
  dictamenText,
  certInfo,
  keyBytes,
  keyFileName,
  signature,
  onCertificateLoaded,
  onKeyLoaded,
  onSigned,
}: EfirmaModuleProps) {
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleCerUpload = async (file: File | undefined) => {
    if (!file) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const parsed = parseSatCertificate(buf, file.name);
      onCertificateLoaded(parsed);
      setStatusMsg(`Certificado .cer (${file.name}) analizado correctamente en memoria local.`);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error leyendo el certificado .cer');
    }
  };

  const handleKeyUpload = async (file: File | undefined) => {
    if (!file) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      onKeyLoaded(buf, file.name);
      setStatusMsg(`Clave privada .key (${file.name}) cargada en memoria local.`);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error leyendo la clave privada .key');
    }
  };

  const handleSignDocument = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);

    if (!certInfo) {
      setErrorMsg('Cargue primero el archivo del certificado público (.cer) de la e.firma.');
      return;
    }
    if (!keyBytes) {
      setErrorMsg('Cargue el archivo de clave privada (.key) de la e.firma.');
      return;
    }

    try {
      const signed = signFinancialDeliverable({
        certInfo,
        keyBytes,
        password,
        identity,
        taxes,
        incomeStatement,
        balanceSheet,
        dictamenText,
      });
      onSigned(signed);
      setStatusMsg(
        'Documento firmado criptográficamente (SHA256withRSA) y verificado contra la clave pública del certificado.'
      );
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al firmar el documento.');
    }
  };

  const handleLoadLocalTestEfirma = () => {
    setErrorMsg(null);
    const demoPass = 'SCP_Demo_2026!';
    const generated = generateLocalTestEfirma({
      name: identity.consultantName,
      rfc: identity.firmRfc,
      curp: 'SAAJ850915HDFNR09',
      password: demoPass,
    });
    const parsed = parseSatCertificate(generated.cerBytes, generated.cerFileName);
    onCertificateLoaded(parsed);
    onKeyLoaded(generated.keyBytes, generated.keyFileName);
    setPassword(demoPass);
    setStatusMsg(
      'Par de llaves RSA-2048 X.509/PKCS#8 de prueba generado localmente en el navegador. Presione "Firmar Documento con e.firma" para sellar el dictamen.'
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Firma Electrónica Avanzada (e.firma SAT) y Sello de Tiempo
          </h1>
          <p className="text-sm text-slate-600">
            Procesamiento criptográfico 100% local en su navegador mediante Forge (ASN.1 / PKCS#8 /
            SHA256withRSA). Sus llaves nunca salen de este equipo.
          </p>
        </div>

        <button
          type="button"
          onClick={handleLoadLocalTestEfirma}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#0B162C] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <KeyRound className="w-3.5 h-3.5 text-[#C59B27]" />
          <span>Generar e.firma de Prueba Local (RSA-2048)</span>
        </button>
      </div>

      <div className="p-4 bg-[#0B162C] text-slate-100 rounded-xl flex items-start gap-3 text-xs leading-relaxed">
        <Lock className="w-4 h-4 text-[#D4AF37] shrink-0 mt-0.5" />
        <div>
          <span className="font-bold text-white">Seguridad Criptográfica Local:</span> Tanto la
          lectura ASN.1 del certificado <code className="font-mono text-[#D4AF37]">.cer</code> como
          la desencriptación PKCS#8 del archivo{' '}
          <code className="font-mono text-[#D4AF37]">.key</code> se ejecutan exclusivamente en la
          memoria RAM del navegador sin transmisión a servidores externos.
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-4 bg-red-50 border border-red-200 rounded-xl text-xs text-red-900"
        >
          {errorMsg}
        </div>
      )}

      {statusMsg && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900">
          {statusMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleSignDocument}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
        >
          <h2 className="text-base font-bold text-slate-900 border-b border-slate-100 pb-3">
            1. Carga de Credenciales e.firma SAT
          </h2>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Certificado Público (.cer)
            </label>
            <div className="flex items-center justify-between gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg">
              <span className="text-xs font-mono text-slate-700 truncate">
                {certInfo ? certInfo.fileName : 'Ningún archivo .cer seleccionado'}
              </span>
              <label className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0B162C] hover:bg-[#142547] rounded-md cursor-pointer whitespace-nowrap shrink-0">
                <span>Cargar .cer</span>
                <input
                  type="file"
                  accept=".cer,.crt,.pem"
                  className="sr-only"
                  onChange={(e) => handleCerUpload(e.target.files?.[0])}
                />
              </label>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Clave Privada Encriptada (.key)
            </label>
            <div className="flex items-center justify-between gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg">
              <span className="text-xs font-mono text-slate-700 truncate">
                {keyFileName ? keyFileName : 'Ningún archivo .key seleccionado'}
              </span>
              <label className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0B162C] hover:bg-[#142547] rounded-md cursor-pointer whitespace-nowrap shrink-0">
                <span>Cargar .key</span>
                <input
                  type="file"
                  accept=".key,.pem"
                  className="sr-only"
                  onChange={(e) => handleKeyUpload(e.target.files?.[0])}
                />
              </label>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="efirma-pass" className="block text-xs font-semibold text-slate-700">
              Contraseña de la Clave Privada
            </label>
            <input
              id="efirma-pass"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Ingrese contraseña de su e.firma..."
              autoComplete="off"
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-[#0B162C]"
            />
          </div>

          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-bold text-[#0B162C] bg-[#D4AF37] hover:bg-[#c29b29] rounded-lg transition-colors whitespace-nowrap"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>Firmar Documento y Generar Sello de Tiempo</span>
          </button>
        </form>

        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-bold text-slate-900 border-b border-slate-100 pb-3">
            2. Datos Extraídos del Certificado (.cer)
          </h2>

          {!certInfo ? (
            <div className="py-12 text-center text-xs text-slate-500">
              Cargue su archivo <code className="font-mono">.cer</code> del SAT para visualizar
              automáticamente el titular, RFC, CURP, número de serie y vigencia.
            </div>
          ) : (
            <dl className="divide-y divide-slate-100 text-xs">
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-500">Nombre del Titular</dt>
                <dd className="font-semibold text-slate-900 text-right">{certInfo.commonName}</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-500">RFC</dt>
                <dd className="font-mono font-bold text-slate-900">{certInfo.rfc}</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-500">CURP</dt>
                <dd className="font-mono text-slate-900">{certInfo.curp}</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-500">No. Serie Certificado</dt>
                <dd className="font-mono tabular-nums font-semibold text-[#0B162C]">
                  {certInfo.serialNumberSat}
                </dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-500">Vigencia</dt>
                <dd className="font-mono tabular-nums text-right text-slate-900">
                  {certInfo.validFrom.slice(0, 10)} al {certInfo.validTo.slice(0, 10)} ·{' '}
                  <span
                    className={
                      certInfo.isCurrentlyValid
                        ? 'text-emerald-700 font-semibold'
                        : 'text-red-700 font-semibold'
                    }
                  >
                    {certInfo.isCurrentlyValid ? 'Vigente' : 'Vencido'}
                  </span>
                </dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-500">Emisor CA</dt>
                <dd className="text-slate-700 text-right">{certInfo.issuerCn}</dd>
              </div>
            </dl>
          )}
        </div>
      </div>

      {signature && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 bg-[#0B162C] text-white flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-bold">
              <CheckCircle2 className="w-4 h-4 text-[#D4AF37]" />
              <span>Evidencia Criptográfica de Firma Electrónica (SHA256withRSA)</span>
            </div>
            <span className="text-xs font-mono tabular-nums text-[#D4AF37]">
              {signature.verifiedLocally ? 'FIRMA VERIFICADA' : 'NO VERIFICADA'}
            </span>
          </div>

          <div className="p-6 space-y-4 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <div className="font-semibold text-slate-500">Sello de Tiempo (ISO 8601)</div>
                <div className="mt-1 font-mono tabular-nums text-slate-900">
                  {signature.signedAtIso}
                </div>
              </div>
              <div>
                <div className="font-semibold text-slate-500">Serie del Certificado Firmante</div>
                <div className="mt-1 font-mono tabular-nums text-slate-900">
                  {signature.certificate.serialNumberSat}
                </div>
              </div>
            </div>

            <div>
              <div className="font-semibold text-slate-500">
                Hash del Sello de Tiempo (SHA-256)
              </div>
              <div className="mt-1 p-2.5 bg-slate-50 border border-slate-200 rounded-lg font-mono break-all text-slate-900">
                {signature.timestampHashSha256}
              </div>
            </div>

            <div>
              <div className="font-semibold text-slate-500">Cadena Original del Documento</div>
              <div className="mt-1 p-2.5 bg-slate-50 border border-slate-200 rounded-lg font-mono break-all text-slate-800 leading-relaxed">
                {signature.cadenaOriginal}
              </div>
            </div>

            <div>
              <div className="font-semibold text-slate-500">Sello Digital del Firmante (Base64)</div>
              <div className="mt-1 p-2.5 bg-slate-50 border border-slate-200 rounded-lg font-mono break-all text-slate-900 leading-relaxed">
                {signature.selloDigital}
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
