import { CheckCircle2, Download, Eye, EyeOff, Lock, ShieldAlert, Upload } from 'lucide-react';
import { useState } from 'react';
import { CfdiRecord, FirmIdentity } from '../../types/accounting';
import {
  BackupSessionPayload,
  EncryptedBackupEnvelope,
  createEncryptedBackupFile,
  decryptBackupEnvelope,
  parseBackupEnvelopePreview,
} from '../../utils/backupCrypto';

interface EncryptedBackupModuleProps {
  identity: FirmIdentity;
  cfdis: CfdiRecord[];
  dictamenText: string;
  onRestoreSession: (payload: BackupSessionPayload) => void;
}

export function EncryptedBackupModule({
  identity,
  cfdis,
  dictamenText,
  onRestoreSession,
}: EncryptedBackupModuleProps) {
  const [exportPassword, setExportPassword] = useState('');
  const [exportConfirm, setExportConfirm] = useState('');
  const [showExportPass, setShowExportPass] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const [pendingEnvelope, setPendingEnvelope] = useState<EncryptedBackupEnvelope | null>(null);
  const [pendingFileName, setPendingFileName] = useState<string | null>(null);
  const [restorePassword, setRestorePassword] = useState('');
  const [showRestorePass, setShowRestorePass] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);

  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  const logosLoadedCount = [
    identity.logos.primary,
    identity.logos.secondary,
    identity.logos.seal,
  ].filter(Boolean).length;

  const handleExportBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);

    if (exportPassword.length < 6) {
      setNotice({
        type: 'error',
        message: 'Defina una contraseña de al menos 6 caracteres para cifrar el respaldo.',
      });
      return;
    }

    if (exportPassword !== exportConfirm) {
      setNotice({
        type: 'error',
        message: 'Las contraseñas de respaldo no coinciden.',
      });
      return;
    }

    setIsExporting(true);
    try {
      const envelope = await createEncryptedBackupFile({
        password: exportPassword,
        identity,
        cfdis,
        dictamenText,
      });

      const blob = new Blob([JSON.stringify(envelope, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Respaldo_SCP_${identity.clientRfc}_${identity.fiscalPeriod}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setExportPassword('');
      setExportConfirm('');
      setNotice({
        type: 'success',
        message: `Respaldo cifrado AES-256-GCM descargado con ${cfdis.length} CFDI, ${logosLoadedCount} logotipos e identidad completa.`,
      });
    } catch (err: unknown) {
      setNotice({
        type: 'error',
        message:
          err instanceof Error ? err.message : 'No se pudo generar el respaldo cifrado.',
      });
    } finally {
      setIsExporting(false);
    }
  };

  const handleSelectBackupFile = async (file: File | undefined) => {
    if (!file) return;
    setNotice(null);
    try {
      const text = await file.text();
      const envelope = parseBackupEnvelopePreview(text);
      setPendingEnvelope(envelope);
      setPendingFileName(file.name);
      setRestorePassword('');
    } catch (err: unknown) {
      setPendingEnvelope(null);
      setPendingFileName(null);
      setNotice({
        type: 'error',
        message:
          err instanceof Error ? err.message : 'Archivo de respaldo cifrado inválido.',
      });
    }
  };

  const handleDecryptAndRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);

    if (!pendingEnvelope) {
      setNotice({
        type: 'error',
        message: 'Seleccione primero un archivo .json cifrado para restaurar.',
      });
      return;
    }

    setIsRestoring(true);
    try {
      const payload = await decryptBackupEnvelope(pendingEnvelope, restorePassword);
      onRestoreSession(payload);
      setRestorePassword('');
      setPendingEnvelope(null);
      setPendingFileName(null);
      setNotice({
        type: 'success',
        message: `Sesión restaurada correctamente (${payload.identity.clientName} · ${payload.cfdis.length} CFDI · periodo ${payload.identity.fiscalPeriod}).`,
      });
    } catch (err: unknown) {
      setNotice({
        type: 'error',
        message:
          err instanceof Error ? err.message : 'No fue posible descifrar el respaldo.',
      });
    } finally {
      setIsRestoring(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-5">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Respaldo Local Cifrado (AES-256) y Restauración de Sesión
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Exporte e importe la sesión completa (identidad del despacho, logotipos, configuración
          fiscal, CFDI procesados y dictamen) protegida con cifrado autenticado AES-256-GCM y
          derivación de clave PBKDF2-SHA256 directamente en su navegador.
        </p>
      </div>

      <div className="p-4 bg-[#0B162C] text-slate-100 rounded-xl flex items-start gap-3 text-xs leading-relaxed">
        <Lock className="w-4 h-4 text-[#D4AF37] shrink-0 mt-0.5" />
        <div>
          <span className="font-bold text-white">Cifrado Autenticado Local (WebCrypto):</span> El
          archivo <code className="font-mono text-[#D4AF37]">.json</code> generado utiliza un
          vector de inicialización (IV) y sal criptográfica aleatorios por cada descarga. Sin su
          contraseña exacta, el contenido es ilegible e imposible de recuperar.
        </div>
      </div>

      {notice && (
        <div
          role="alert"
          className={`p-4 rounded-xl border text-xs leading-relaxed flex items-start gap-2.5 ${
            notice.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          {notice.type === 'error' ? (
            <ShieldAlert className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
          )}
          <span>{notice.message}</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Identidad y Régimen</div>
          <div className="mt-1 text-sm font-bold text-slate-900 truncate">
            {identity.clientName}
          </div>
          <div className="text-xs font-mono text-slate-500 mt-0.5">
            {identity.clientRfc} · {identity.fiscalPeriod}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">CFDI en Sesión Actual</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
            {cfdis.length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Logotipos Corporativos</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
            {logosLoadedCount} / 3
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Export Encrypted Backup */}
        <form
          onSubmit={handleExportBackup}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
        >
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-base font-bold text-slate-900">
              1. Descargar Respaldo Cifrado (.json)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Empaqueta identidad, 3 logotipos, CFDI y dictamen en un archivo cifrado AES-256.
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="backup-pass" className="block text-xs font-semibold text-slate-700">
              Contraseña de Cifrado (mín. 6 caracteres)
            </label>
            <div className="relative">
              <input
                id="backup-pass"
                type={showExportPass ? 'text' : 'password'}
                value={exportPassword}
                onChange={(e) => setExportPassword(e.target.value)}
                placeholder="Defina una contraseña segura..."
                autoComplete="new-password"
                className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-[#0B162C]"
              />
              <button
                type="button"
                onClick={() => setShowExportPass((v) => !v)}
                aria-label="Mostrar u ocultar contraseña"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                {showExportPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="backup-pass-confirm"
              className="block text-xs font-semibold text-slate-700"
            >
              Confirmar Contraseña
            </label>
            <input
              id="backup-pass-confirm"
              type={showExportPass ? 'text' : 'password'}
              value={exportConfirm}
              onChange={(e) => setExportConfirm(e.target.value)}
              placeholder="Repita la contraseña..."
              autoComplete="new-password"
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-[#0B162C]"
            />
          </div>

          <button
            type="submit"
            disabled={isExporting}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 text-xs font-bold text-[#0B162C] bg-[#D4AF37] hover:bg-[#c29b29] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>
              {isExporting ? 'Cifrando con AES-256-GCM...' : 'Descargar Respaldo Cifrado (.json)'}
            </span>
          </button>
        </form>

        {/* Restore Encrypted Backup */}
        <form
          onSubmit={handleDecryptAndRestore}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
        >
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-base font-bold text-slate-900">
              2. Restaurar Sesión desde Respaldo (.json)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Cargue un archivo de respaldo previamente exportado y desbloquéelo con su contraseña.
            </p>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Archivo de Respaldo Cifrado (.json)
            </label>
            <div className="flex items-center justify-between gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg">
              <span className="text-xs font-mono text-slate-700 truncate">
                {pendingFileName || 'Ningún respaldo seleccionado'}
              </span>
              <label className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0B162C] hover:bg-[#142547] rounded-md cursor-pointer whitespace-nowrap shrink-0">
                <span>Seleccionar .json</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  className="sr-only"
                  onChange={(e) => {
                    handleSelectBackupFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          </div>

          {pendingEnvelope && (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1 text-slate-600">
              <div className="font-semibold text-slate-900">{pendingEnvelope.firm}</div>
              <div className="font-mono tabular-nums">
                {pendingEnvelope.cipher} · {pendingEnvelope.kdf} ({pendingEnvelope.iterations} iter.)
              </div>
              <div className="font-mono tabular-nums">
                Creado: {new Date(pendingEnvelope.createdAt).toLocaleString()}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="restore-pass" className="block text-xs font-semibold text-slate-700">
              Contraseña de Descifrado
            </label>
            <div className="relative">
              <input
                id="restore-pass"
                type={showRestorePass ? 'text' : 'password'}
                value={restorePassword}
                onChange={(e) => setRestorePassword(e.target.value)}
                placeholder="Contraseña del respaldo..."
                autoComplete="current-password"
                className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-[#0B162C]"
              />
              <button
                type="button"
                onClick={() => setShowRestorePass((v) => !v)}
                aria-label="Mostrar u ocultar contraseña de restauración"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                {showRestorePass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={!pendingEnvelope || isRestoring}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 text-xs font-bold text-white bg-[#0B162C] hover:bg-[#142547] disabled:bg-slate-300 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap"
          >
            <Upload className="w-4 h-4 text-[#D4AF37]" />
            <span>
              {isRestoring ? 'Descifrando...' : 'Descifrar y Restaurar Sesión Completa'}
            </span>
          </button>
        </form>
      </div>
    </div>
  );
}
