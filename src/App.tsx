import {
  BookOpen,
  Calculator,
  CalendarRange,
  DatabaseBackup,
  FileCheck2,
  FileSpreadsheet,
  Menu,
  Printer,
  RotateCcw,
  ShieldCheck,
  Stamp,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { AccountingNifModule } from './components/scp/AccountingNifModule';
import { CfdiControlModule } from './components/scp/CfdiControlModule';
import { DeliverablePreviewModule } from './components/scp/DeliverablePreviewModule';
import { EfirmaModule } from './components/scp/EfirmaModule';
import { EncryptedBackupModule } from './components/scp/EncryptedBackupModule';
import { IdentityLogosModule } from './components/scp/IdentityLogosModule';
import { TaxCalculationModule } from './components/scp/TaxCalculationModule';
import {
  CertificateInfo,
  CfdiRecord,
  EfirmaSignatureResult,
  FirmIdentity,
  TaxRegime,
} from './types/accounting';
import { DICTAMEN_TEMPLATES, buildAccountingBooks } from './utils/accountingEngine';
import {
  generateDemoCfdiXmlBatch,
  generateInvalidDemoCfdiXml,
  parseCfdiXml,
  reclassifyAllCfdis,
} from './utils/cfdiParser';
import { CfdiVerificationResult, verifyCfdi40Xml } from './utils/cfdiIntegrity';
import {
  exportCfdiAndWorkpapersToXlsx,
  exportCorporatePdfDeliverable,
} from './utils/exportDeliverables';
import { calculateMonthlyTaxes, formatMxn } from './utils/taxEngine';

type AppModuleTab =
  | 'identity'
  | 'cfdi'
  | 'taxes'
  | 'accounting'
  | 'efirma'
  | 'deliverable'
  | 'backup';

const STORAGE_IDENTITY_KEY = 'scp_firm_identity_v1';
const STORAGE_CFDI_KEY = 'scp_cfdi_records_v1';
const STORAGE_DICTAMEN_KEY = 'scp_dictamen_text_v1';

const DEFAULT_IDENTITY: FirmIdentity = {
  firmName: 'SANCHEZ CONSULTING AND PROJECTIONS',
  firmRfc: 'SCP250915SA9',
  consultantName: 'José Antonio Sánchez Acuchi',
  consultantTitle: 'Contador Público Certificado / Representante Legal',
  clientName: 'SANCHEZ CONSULTING AND PROJECTIONS',
  clientRfc: 'SCP250915SA9',
  fiscalPeriod: '2026-11',
  taxRegime: TaxRegime.PM_GENERAL_SAS,
  coeficienteUtilidad: 0.185,
  capitalSocial: 250000,
  saldoFavorIvaAnterior: 0,
  pagosProvisionalesAnteriores: 0,
  logos: {
    primary: null,
    secondary: null,
    seal: null,
  },
};

function loadSavedIdentity(): FirmIdentity {
  try {
    const raw = localStorage.getItem(STORAGE_IDENTITY_KEY);
    if (raw) {
      return { ...DEFAULT_IDENTITY, ...JSON.parse(raw) };
    }
  } catch {
    // Fallback to default identity
  }
  return DEFAULT_IDENTITY;
}

function loadSavedCfdis(): CfdiRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_CFDI_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as CfdiRecord[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // Ignore storage error
  }
  return [];
}

const NAV_TABS: Array<{
  id: AppModuleTab;
  label: string;
  icon: typeof Stamp;
}> = [
  { id: 'identity', label: 'Identidad y Logotipos', icon: Stamp },
  { id: 'cfdi', label: 'Control de CFDI (XML)', icon: FileSpreadsheet },
  { id: 'taxes', label: 'Impuestos Mensuales', icon: Calculator },
  { id: 'accounting', label: 'Libros y NIF', icon: BookOpen },
  { id: 'efirma', label: 'e.firma SAT y Sello', icon: ShieldCheck },
  { id: 'deliverable', label: 'Entregable PDF / Imprimir', icon: Printer },
  { id: 'backup', label: 'Respaldo Cifrado AES-256', icon: DatabaseBackup },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<AppModuleTab>('cfdi');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [identity, setIdentity] = useState<FirmIdentity>(() => loadSavedIdentity());
  const [cfdis, setCfdis] = useState<CfdiRecord[]>(() => loadSavedCfdis());
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [pendingVerifications, setPendingVerifications] = useState<CfdiVerificationResult[]>([]);
  const [uploadNotice, setUploadNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const [certInfo, setCertInfo] = useState<CertificateInfo | null>(null);
  const [keyBytes, setKeyBytes] = useState<Uint8Array | null>(null);
  const [keyFileName, setKeyFileName] = useState<string | null>(null);
  const [signature, setSignature] = useState<EfirmaSignatureResult | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_IDENTITY_KEY, JSON.stringify(identity));
    } catch {
      // Ignore quota errors on large logos
    }
  }, [identity]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_CFDI_KEY, JSON.stringify(cfdis));
    } catch {
      // Ignore storage errors
    }
  }, [cfdis]);

  // Reclassify CFDIs automatically whenever clientRfc changes
  const classifiedCfdis = useMemo(
    () => reclassifyAllCfdis(cfdis, identity.clientRfc),
    [cfdis, identity.clientRfc]
  );

  // Global real-time date range filter
  const filteredCfdis = useMemo(() => {
    if (!dateFrom && !dateTo) return classifiedCfdis;
    return classifiedCfdis.filter((record) => {
      if (dateFrom && record.fecha < dateFrom) return false;
      if (dateTo && record.fecha > dateTo) return false;
      return true;
    });
  }, [classifiedCfdis, dateFrom, dateTo]);

  const isDateFiltered = Boolean(dateFrom || dateTo);

  const activePeriodLabel = useMemo(() => {
    if (!dateFrom && !dateTo) return identity.fiscalPeriod;
    if (dateFrom && dateTo) return `${dateFrom} al ${dateTo}`;
    if (dateFrom) return `Desde ${dateFrom}`;
    return `Hasta ${dateTo}`;
  }, [dateFrom, dateTo, identity.fiscalPeriod]);

  const taxes = useMemo(
    () => calculateMonthlyTaxes(filteredCfdis, identity),
    [filteredCfdis, identity]
  );

  const accounting = useMemo(
    () => buildAccountingBooks(filteredCfdis, identity, taxes),
    [filteredCfdis, identity, taxes]
  );

  const handleApplyFiscalMonthRange = () => {
    const [yearStr, monthStr] = (identity.fiscalPeriod || '2026-11').split('-');
    const year = Number(yearStr);
    const month = Number(monthStr);
    if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
      return;
    }
    const lastDay = new Date(year, month, 0).getDate();
    setDateFrom(`${yearStr}-${monthStr.padStart(2, '0')}-01`);
    setDateTo(`${yearStr}-${monthStr.padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`);
    setSignature(null);
  };

  const [dictamenText, setDictamenText] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_DICTAMEN_KEY);
      if (saved) return saved;
    } catch {
      // Ignore
    }
    return DICTAMEN_TEMPLATES[0].generate(
      DEFAULT_IDENTITY,
      calculateMonthlyTaxes([], DEFAULT_IDENTITY),
      {
        ingresosOperacion: 0,
        gastosOperacion: 0,
        utilidadOperacion: 0,
        isrProvision: 0,
        utilidadNeta: 0,
      },
      {
        activoCirculante: [],
        totalActivo: DEFAULT_IDENTITY.capitalSocial,
        pasivoCortoPlazo: [],
        totalPasivo: 0,
        capitalContable: [{ name: 'Capital Social Base', amount: DEFAULT_IDENTITY.capitalSocial }],
        totalCapital: DEFAULT_IDENTITY.capitalSocial,
        totalPasivoYCapital: DEFAULT_IDENTITY.capitalSocial,
        isBalanced: true,
      }
    );
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_DICTAMEN_KEY, dictamenText);
    } catch {
      // Ignore
    }
  }, [dictamenText]);

  const handleVerifyXmlFiles = async (files: FileList) => {
    const results: CfdiVerificationResult[] = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const text = await file.text();
      results.push(verifyCfdi40Xml(text, file.name, identity.clientRfc));
    }
    setPendingVerifications(results);
    setUploadNotice(null);
  };

  const handleSimulateInvalidTest = () => {
    const validSample = generateDemoCfdiXmlBatch(
      identity.clientRfc,
      identity.clientName,
      identity.fiscalPeriod
    )[0];
    const invalidSample = generateInvalidDemoCfdiXml(
      identity.clientRfc,
      identity.fiscalPeriod
    );
    const results = [
      verifyCfdi40Xml(invalidSample.xml, invalidSample.fileName, identity.clientRfc),
      verifyCfdi40Xml(validSample.xml, validSample.fileName, identity.clientRfc),
    ];
    setPendingVerifications(results);
    setUploadNotice(null);
  };

  const handleCommitVerifiedBatch = () => {
    const validRecords = pendingVerifications
      .filter((v) => v.status !== 'INVALID' && v.parsedRecord !== null)
      .map((v) => v.parsedRecord as CfdiRecord);
    const blockedCount = pendingVerifications.filter((v) => v.status === 'INVALID').length;

    if (validRecords.length > 0) {
      setCfdis((prev) => {
        const existingUuids = new Set(prev.map((p) => p.uuid));
        const uniqueNew = validRecords.filter((r) => !existingUuids.has(r.uuid));
        return reclassifyAllCfdis([...prev, ...uniqueNew], identity.clientRfc);
      });
    }

    setPendingVerifications([]);
    setUploadNotice({
      type: blockedCount > 0 ? 'error' : 'success',
      message:
        blockedCount > 0
          ? `Se cargaron ${validRecords.length} comprobante(s) válidos SAT 4.0. Se omitieron ${blockedCount} archivo(s) por incumplimiento de esquema.`
          : `Se cargaron ${validRecords.length} comprobante(s) verificados SAT 4.0 correctamente.`,
    });
  };

  const handleDiscardVerificationBatch = () => {
    setPendingVerifications([]);
    setUploadNotice(null);
  };

  const handleLoadDemoBatch = () => {
    const batch = generateDemoCfdiXmlBatch(
      identity.clientRfc,
      identity.clientName,
      identity.fiscalPeriod
    );
    const parsed = batch.map((b) => parseCfdiXml(b.xml, b.fileName, identity.clientRfc));
    setCfdis((prev) => {
      const existingUuids = new Set(prev.map((p) => p.uuid));
      const uniqueNew = parsed.filter((r) => !existingUuids.has(r.uuid));
      return reclassifyAllCfdis([...prev, ...uniqueNew], identity.clientRfc);
    });
    setUploadNotice({
      type: 'success',
      message:
        'Lote de demostración CFDI 4.0 cargado (Ingresos PUE, PPD con Complemento REP 2.0 y Gastos con retenciones ISR/IVA).',
    });

    // Update dictamen draft automatically if user hasn't customized or wants immediate numbers
    const nextList = reclassifyAllCfdis(parsed, identity.clientRfc);
    const nextTaxes = calculateMonthlyTaxes(nextList, identity);
    const nextAcc = buildAccountingBooks(nextList, identity, nextTaxes);
    setDictamenText(
      DICTAMEN_TEMPLATES[0].generate(
        identity,
        nextTaxes,
        nextAcc.incomeStatement,
        nextAcc.balanceSheet
      )
    );
  };

  const handleExportExcel = () => {
    exportCfdiAndWorkpapersToXlsx({
      cfdis: filteredCfdis,
      taxes,
      trialBalance: accounting.trialBalance,
      identity: { ...identity, fiscalPeriod: activePeriodLabel },
    });
  };

  const handleDownloadPdf = () => {
    exportCorporatePdfDeliverable({
      identity: { ...identity, fiscalPeriod: activePeriodLabel },
      taxes,
      incomeStatement: accounting.incomeStatement,
      balanceSheet: accounting.balanceSheet,
      dictamenText,
      signature,
    });
  };

  const sidebarNavContent = (
    <div className="flex flex-col h-full w-72 bg-[#0B162C] text-white border-r border-slate-800">
      <div className="p-5 border-b border-slate-800 space-y-2">
        <div className="flex items-center justify-between lg:hidden">
          <span className="text-xs font-semibold text-[#D4AF37]">Menú Corporativo</span>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Cerrar menú"
            className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-3">
          {identity.logos.primary ? (
            <img
              src={identity.logos.primary}
              alt="Logo despacho"
              referrerPolicy="no-referrer"
              className="w-10 h-10 object-contain rounded bg-white p-1 shrink-0"
            />
          ) : (
            <div className="w-10 h-10 rounded bg-[#142547] border border-[#C59B27]/50 flex items-center justify-center font-display font-bold text-sm text-[#D4AF37] shrink-0">
              SCP
            </div>
          )}
          <div className="min-w-0">
            <div className="text-xs font-bold tracking-wide text-white truncate">
              {identity.firmName}
            </div>
            <div className="text-[11px] font-mono text-[#D4AF37] truncate">
              RFC: {identity.firmRfc}
            </div>
          </div>
        </div>
      </div>

      <nav aria-label="Módulos fiscales y contables" className="flex-1 p-3 space-y-1 overflow-y-auto">
        {NAV_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-xs font-semibold transition-colors text-left whitespace-nowrap ${
                isActive
                  ? 'bg-[#D4AF37] text-[#0B162C]'
                  : 'text-slate-300 hover:bg-[#142547] hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-800 space-y-2 text-xs">
        <div className="flex items-center justify-between text-slate-400">
          <span>CFDI Activos</span>
          <span className="font-mono tabular-nums font-bold text-white">
            {isDateFiltered
              ? `${filteredCfdis.length} / ${classifiedCfdis.length}`
              : classifiedCfdis.length}
          </span>
        </div>
        <div className="flex items-center justify-between text-slate-400">
          <span>ISR + IVA Mes</span>
          <span className="font-mono tabular-nums font-bold text-[#D4AF37]">
            {formatMxn(taxes.isrNetoAPagar + taxes.ivaNetoAPagar)}
          </span>
        </div>
        <div className="flex items-center justify-between text-slate-400">
          <span>e.firma SAT</span>
          <span className="font-semibold text-white">
            {signature ? 'Firmado' : certInfo ? '.cer Cargado' : 'Pendiente'}
          </span>
        </div>
        <div className="pt-2 border-t border-slate-800 text-[11px] text-slate-400 truncate">
          Resp. {identity.consultantName}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen lg:h-screen flex flex-col bg-[#F4F6FA] text-slate-900">
      {/* Top Bar Contract (3 zones) */}
      <header className="no-print h-14 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-6 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Abrir navegación"
            className="lg:hidden w-10 h-10 -ml-2 inline-flex items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100"
          >
            <Menu className="w-5 h-5" />
          </button>
          <span className="text-sm lg:text-base font-bold tracking-tight text-[#0B162C] whitespace-nowrap truncate">
            {identity.firmName}
          </span>
        </div>

        {/* Global Date Range Selector */}
        <div
          aria-label="Filtro global por rango de fechas"
          className="hidden md:flex items-center gap-2 text-xs shrink-0"
        >
          <CalendarRange className="w-4 h-4 text-[#0B162C] shrink-0" />
          <label htmlFor="global-date-from" className="text-slate-500 whitespace-nowrap">
            Desde
          </label>
          <input
            id="global-date-from"
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setSignature(null);
            }}
            className="px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:bg-white focus:border-[#0B162C]"
          />
          <label htmlFor="global-date-to" className="text-slate-500 whitespace-nowrap">
            Hasta
          </label>
          <input
            id="global-date-to"
            type="date"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              setSignature(null);
            }}
            className="px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:bg-white focus:border-[#0B162C]"
          />

          <button
            type="button"
            onClick={handleApplyFiscalMonthRange}
            title={`Filtrar mes fiscal (${identity.fiscalPeriod})`}
            className="px-2.5 py-1 text-xs font-semibold text-[#0B162C] bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            Mes Fiscal
          </button>

          {isDateFiltered && (
            <button
              type="button"
              onClick={() => {
                setDateFrom('');
                setDateTo('');
                setSignature(null);
              }}
              aria-label="Restablecer rango de fechas"
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Todo</span>
            </button>
          )}

          <span className="pl-1 text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap">
            {filteredCfdis.length}/{classifiedCfdis.length}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('deliverable')}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-[#0B162C] hover:bg-[#142547] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <FileCheck2 className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span>Entregable PDF</span>
          </button>
        </div>
      </header>

      {/* Mobile Global Date Range Bar */}
      <div className="no-print md:hidden bg-white border-b border-slate-200 px-4 py-2 flex flex-wrap items-center gap-2 text-xs">
        <CalendarRange className="w-3.5 h-3.5 text-[#0B162C] shrink-0" />
        <input
          type="date"
          aria-label="Fecha desde"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          className="px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-md text-slate-900"
        />
        <span className="text-slate-400">—</span>
        <input
          type="date"
          aria-label="Fecha hasta"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          className="px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-md text-slate-900"
        />
        <button
          type="button"
          onClick={handleApplyFiscalMonthRange}
          className="px-2.5 py-1 text-xs font-semibold text-[#0B162C] bg-slate-100 rounded-md whitespace-nowrap"
        >
          Mes
        </button>
        {isDateFiltered && (
          <button
            type="button"
            onClick={() => {
              setDateFrom('');
              setDateTo('');
            }}
            className="px-2 py-1 text-xs font-semibold text-red-700 bg-red-50 rounded-md whitespace-nowrap"
          >
            Todo
          </button>
        )}
      </div>

      <div className="flex-1 min-h-0 flex overflow-hidden">
        <aside className="no-print hidden lg:block shrink-0">{sidebarNavContent}</aside>

        {mobileMenuOpen && (
          <div className="no-print fixed inset-0 z-40 lg:hidden flex">
            <div
              className="fixed inset-0 bg-slate-900/50"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <div className="relative z-10 h-full">{sidebarNavContent}</div>
          </div>
        )}

        <main className="flex-1 min-w-0 overflow-y-auto p-5 lg:p-8">
          <div className="max-w-6xl mx-auto">
            {isDateFiltered && activeTab !== 'identity' && activeTab !== 'backup' && (
              <div className="no-print mb-5 px-4 py-2.5 bg-white border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2 text-slate-700">
                  <CalendarRange className="w-3.5 h-3.5 text-[#C59B27]" />
                  <span>
                    Filtro global activo:{' '}
                    <strong className="font-mono text-slate-900">{activePeriodLabel}</strong>
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span className="font-mono tabular-nums text-slate-600">
                    {filteredCfdis.length} de {classifiedCfdis.length} comprobantes en rango
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDateFrom('');
                    setDateTo('');
                  }}
                  className="font-semibold text-[#0B162C] hover:underline whitespace-nowrap"
                >
                  Ver todos los comprobantes
                </button>
              </div>
            )}

            {activeTab === 'identity' && (
              <IdentityLogosModule identity={identity} onChangeIdentity={setIdentity} />
            )}

            {activeTab === 'cfdi' && (
              <CfdiControlModule
                cfdis={filteredCfdis}
                entityRfc={identity.clientRfc}
                pendingVerifications={pendingVerifications}
                onVerifyXmlFiles={handleVerifyXmlFiles}
                onSimulateInvalidTest={handleSimulateInvalidTest}
                onCommitVerifiedBatch={handleCommitVerifiedBatch}
                onDiscardVerificationBatch={handleDiscardVerificationBatch}
                onLoadDemoBatch={handleLoadDemoBatch}
                onRemoveCfdi={(id) =>
                  setCfdis((prev) =>
                    reclassifyAllCfdis(
                      prev.filter((item) => item.id !== id),
                      identity.clientRfc
                    )
                  )
                }
                onClearAllCfdis={() => {
                  setCfdis([]);
                  setUploadNotice(null);
                }}
                onExportExcel={handleExportExcel}
                uploadNotice={uploadNotice}
              />
            )}

            {activeTab === 'taxes' && (
              <TaxCalculationModule
                identity={{ ...identity, fiscalPeriod: activePeriodLabel }}
                taxes={taxes}
                onChangeIdentity={setIdentity}
                onExportExcel={handleExportExcel}
              />
            )}

            {activeTab === 'accounting' && (
              <AccountingNifModule
                identity={{ ...identity, fiscalPeriod: activePeriodLabel }}
                taxes={taxes}
                journal={accounting.journal}
                ledger={accounting.ledger}
                trialBalance={accounting.trialBalance}
                incomeStatement={accounting.incomeStatement}
                balanceSheet={accounting.balanceSheet}
                dictamenText={dictamenText}
                onChangeDictamen={setDictamenText}
              />
            )}

            {activeTab === 'efirma' && (
              <EfirmaModule
                identity={{ ...identity, fiscalPeriod: activePeriodLabel }}
                taxes={taxes}
                incomeStatement={accounting.incomeStatement}
                balanceSheet={accounting.balanceSheet}
                dictamenText={dictamenText}
                certInfo={certInfo}
                keyBytes={keyBytes}
                keyFileName={keyFileName}
                signature={signature}
                onCertificateLoaded={(info) => {
                  setCertInfo(info);
                  setSignature(null);
                }}
                onKeyLoaded={(bytes, fileName) => {
                  setKeyBytes(bytes);
                  setKeyFileName(fileName);
                  setSignature(null);
                }}
                onSigned={setSignature}
              />
            )}

            {activeTab === 'deliverable' && (
              <DeliverablePreviewModule
                identity={{ ...identity, fiscalPeriod: activePeriodLabel }}
                taxes={taxes}
                incomeStatement={accounting.incomeStatement}
                balanceSheet={accounting.balanceSheet}
                dictamenText={dictamenText}
                signature={signature}
                onDownloadPdf={handleDownloadPdf}
                onPrint={() => window.print()}
              />
            )}

            {activeTab === 'backup' && (
              <EncryptedBackupModule
                identity={identity}
                cfdis={classifiedCfdis}
                dictamenText={dictamenText}
                onRestoreSession={(payload) => {
                  setIdentity(payload.identity);
                  setCfdis(reclassifyAllCfdis(payload.cfdis, payload.identity.clientRfc));
                  if (payload.dictamenText) {
                    setDictamenText(payload.dictamenText);
                  }
                  setPendingVerifications([]);
                  setUploadNotice(null);
                  setSignature(null);
                }}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
