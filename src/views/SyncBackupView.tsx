import React, { useState, useEffect, useCallback } from 'react';
import {
  CloudUpload,
  CloudDownload,
  Database,
  FileSpreadsheet,
  HardDrive,
  Laptop,
  RefreshCw,
  LogOut,
  CheckCircle2,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  DEFAULT_SPREADSHEET_GID,
  DEFAULT_SPREADSHEET_ID,
  downloadDriveBackup,
  extractSpreadsheetInfo,
  fetchSheetValues,
  fetchSpreadsheetMetadata,
  getGoogleAccessToken,
  googleSignIn,
  googleSignOut,
  initGoogleAuth,
  listDriveBackups,
  parseGridToDomain,
  uploadBackupToDrive,
  type DriveBackupFile,
  type ParsedImportIngredient,
  type ParsedImportProduct,
  type SheetTabMeta,
} from '../lib/googleWorkspace';
import { apiFetch, getAuthToken } from '../lib/api';
import { downloadTextFile, parseLocalSpreadsheetFile } from '../lib/exporters';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PWAInstallButton } from '../components/PWAInstallButton';
import type { AuthUser, BackupHistoryRow } from '../types';

const DEFAULT_SHEET_URL = `https://docs.google.com/spreadsheets/d/${DEFAULT_SPREADSHEET_ID}/edit?gid=${DEFAULT_SPREADSHEET_GID}#gid=${DEFAULT_SPREADSHEET_GID}`;

interface SyncBackupViewProps {
  user: AuthUser;
  onDataMutated: () => void;
  onNotify: (msg: string, tone?: 'info' | 'warn' | 'error') => void;
}

export const SyncBackupView: React.FC<SyncBackupViewProps> = ({
  user,
  onDataMutated,
  onNotify,
}) => {
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [googleToken, setGoogleToken] = useState<string | null>(getGoogleAccessToken());
  const [connectingGoogle, setConnectingGoogle] = useState(false);

  // Sheets import state
  const [sheetUrl, setSheetUrl] = useState(DEFAULT_SHEET_URL);
  const [sheetMeta, setSheetMeta] = useState<{ title: string; tabs: SheetTabMeta[] } | null>(null);
  const [selectedTab, setSelectedTab] = useState('');
  const [loadingSheet, setLoadingSheet] = useState(false);
  const [previewImport, setPreviewImport] = useState<{
    sourceLabel: string;
    ingredients: ParsedImportIngredient[];
    products: ParsedImportProduct[];
    detectedColumns: string[];
  } | null>(null);
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [confirmImportOpen, setConfirmImportOpen] = useState(false);
  const [importing, setImporting] = useState(false);

  // Google Drive backup state
  const [driveBackups, setDriveBackups] = useState<DriveBackupFile[]>([]);
  const [loadingDrive, setLoadingDrive] = useState(false);
  const [confirmUploadDrive, setConfirmUploadDrive] = useState(false);
  const [uploadingDrive, setUploadingDrive] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<DriveBackupFile | null>(null);
  const [restoring, setRestoring] = useState(false);

  // Local backup history
  const [history, setHistory] = useState<BackupHistoryRow[]>([]);

  const loadHistory = useCallback(async () => {
    try {
      const data = await apiFetch<{ history: BackupHistoryRow[] }>('/api/backup/history');
      setHistory(data.history);
    } catch {
      // ignore offline
    }
  }, []);

  useEffect(() => {
    void loadHistory();
    const unsub = initGoogleAuth(
      (u, tok) => {
        setGoogleUser(u);
        setGoogleToken(tok);
      },
      () => {
        setGoogleUser(null);
        setGoogleToken(null);
      },
    );
    return () => unsub();
  }, [loadHistory]);

  const refreshDriveList = useCallback(async (token: string) => {
    setLoadingDrive(true);
    try {
      const files = await listDriveBackups(token);
      setDriveBackups(files);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setLoadingDrive(false);
    }
  }, [onNotify]);

  const handleGoogleConnect = async () => {
    setConnectingGoogle(true);
    try {
      const res = await googleSignIn();
      if (res) {
        setGoogleUser(res.user);
        setGoogleToken(res.accessToken);
        onNotify(`Conectado ao Google Workspace como ${res.user.email || res.user.displayName}.`, 'info');
        void refreshDriveList(res.accessToken);
      }
    } catch (err) {
      onNotify((err as Error).message || 'Falha ao conectar com o Google.', 'error');
    } finally {
      setConnectingGoogle(false);
    }
  };

  const handleGoogleDisconnect = async () => {
    await googleSignOut();
    setGoogleUser(null);
    setGoogleToken(null);
    setSheetMeta(null);
    setDriveBackups([]);
    onNotify('Sessão Google desconectada da memória.', 'info');
  };

  const handleLoadSpreadsheetMeta = async () => {
    if (!googleToken) {
      onNotify('Conecte sua conta Google primeiro para acessar a planilha.', 'warn');
      return;
    }
    setLoadingSheet(true);
    try {
      const { spreadsheetId, gid } = extractSpreadsheetInfo(sheetUrl);
      const meta = await fetchSpreadsheetMetadata(spreadsheetId, googleToken);
      setSheetMeta(meta);
      const matched =
        meta.tabs.find((t) => t.sheetId === (gid ?? DEFAULT_SPREADSHEET_GID)) || meta.tabs[0];
      if (matched) {
        setSelectedTab(matched.title);
        const grid = await fetchSheetValues(spreadsheetId, matched.title, googleToken);
        const parsed = parseGridToDomain(grid);
        setPreviewImport({
          sourceLabel: `${meta.title} (${matched.title})`,
          ...parsed,
        });
        onNotify(
          `Aba "${matched.title}" lida: ${parsed.ingredients.length} ingredientes identificados.`,
          'info',
        );
      }
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setLoadingSheet(false);
    }
  };

  const handleSwitchTab = async (tabTitle: string) => {
    if (!googleToken || !sheetMeta) return;
    setSelectedTab(tabTitle);
    setLoadingSheet(true);
    try {
      const { spreadsheetId } = extractSpreadsheetInfo(sheetUrl);
      const grid = await fetchSheetValues(spreadsheetId, tabTitle, googleToken);
      const parsed = parseGridToDomain(grid);
      setPreviewImport({
        sourceLabel: `${sheetMeta.title} (${tabTitle})`,
        ...parsed,
      });
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setLoadingSheet(false);
    }
  };

  const handleLocalFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const { sheetName, rows } = await parseLocalSpreadsheetFile(file);
      const parsed = parseGridToDomain(rows);
      setPreviewImport({
        sourceLabel: `${file.name} (${sheetName})`,
        ...parsed,
      });
      onNotify(
        `Arquivo local lido: ${parsed.ingredients.length} ingredientes prontos para revisão.`,
        'info',
      );
    } catch (err) {
      onNotify(`Erro ao ler arquivo: ${(err as Error).message}`, 'error');
    }
    e.target.value = '';
  };

  const executeAcidImport = async () => {
    if (!previewImport) return;
    setImporting(true);
    try {
      const res = await apiFetch<{
        importedIngredients: number;
        importedQuotes: number;
        importedProducts: number;
        alertsCreated: number;
      }>('/api/import/sheet', {
        method: 'POST',
        body: JSON.stringify({
          sourceLabel: previewImport.sourceLabel,
          replaceExisting,
          ingredients: previewImport.ingredients,
          products: previewImport.products,
        }),
      });
      setConfirmImportOpen(false);
      setPreviewImport(null);
      onDataMutated();
      onNotify(
        `Importação SQLite concluída: ${res.importedIngredients} ingredientes, ${res.importedQuotes} cotações e ${res.alertsCreated} alertas.`,
        'info',
      );
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleUploadDriveBackup = async () => {
    if (!googleToken) return;
    setUploadingDrive(true);
    try {
      const payload = await apiFetch<{
        filename: string;
        checksum: string;
        sizeBytes: number;
        snapshot: Record<string, unknown>;
      }>('/api/backup/snapshot');
      const serialized = JSON.stringify(payload.snapshot, null, 2);
      const uploaded = await uploadBackupToDrive(payload.filename, serialized, googleToken);
      await apiFetch('/api/backup/record', {
        method: 'POST',
        body: JSON.stringify({
          destination: 'google_drive',
          filename: uploaded.name,
          sizeBytes: payload.sizeBytes,
          driveFileId: uploaded.id,
          checksum: payload.checksum,
        }),
      });
      setConfirmUploadDrive(false);
      await Promise.all([loadHistory(), refreshDriveList(googleToken)]);
      onNotify(`Backup "${uploaded.name}" salvo no Google Drive com sucesso.`, 'info');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setUploadingDrive(false);
    }
  };

  const handleRestoreFromDrive = async () => {
    if (!googleToken || !restoreTarget) return;
    setRestoring(true);
    try {
      const snapshot = await downloadDriveBackup(restoreTarget.id, googleToken);
      const res = await apiFetch<{ restoredIngredients: number; restoredQuotations: number }>(
        '/api/backup/restore',
        {
          method: 'POST',
          body: JSON.stringify({ snapshot }),
        },
      );
      setRestoreTarget(null);
      onDataMutated();
      onNotify(
        `Restauração concluída: ${res.restoredIngredients} ingredientes e ${res.restoredQuotations} cotações recuperados.`,
        'info',
      );
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setRestoring(false);
    }
  };

  const handleDownloadSqliteBinary = async () => {
    try {
      const token = getAuthToken();
      const res = await fetch('/api/backup/sqlite', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`Falha ao exportar SQLite (HTTP ${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `custobase_${new Date().toISOString().slice(0, 10)}.sqlite`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      await loadHistory();
      onNotify('Arquivo binário SQLite (.sqlite) baixado com sucesso.', 'info');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleDownloadElectronKit = () => {
    const electronMain = `// electron-main.cjs — Empacotamento Desktop Windows (.exe) 100% Offline para CustoBase
// Instale: npm install -D electron electron-builder
// Compile: npx electron-builder --win nsis
const { app, BrowserWindow } = require('electron');
const path = require('path');
const { spawn } = require('child_process');

let serverProc;
function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: 'CustoBase — Controle de Custos Offline',
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  });
  win.loadURL('http://127.0.0.1:3000');
}

app.whenReady().then(() => {
  process.env.NODE_ENV = 'production';
  process.env.SQLITE_DB_PATH = path.join(app.getPath('userData'), 'custobase.sqlite');
  serverProc = spawn(process.execPath, [path.join(__dirname, 'server.ts')], { env: process.env });
  setTimeout(createWindow, 1500);
});

app.on('window-all-closed', () => {
  if (serverProc) serverProc.kill();
  app.quit();
});
`;
    downloadTextFile('electron-main.cjs', electronMain, 'application/javascript');
    onNotify('Script Electron para geração do executável Windows (.exe) baixado.', 'info');
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Integração Oficial · Google Sheets, Backup Google Drive, SQLite Portátil e Modo Offline
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Google Sheets, Backup em Nuvem e Offline
          </h1>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <PWAInstallButton />
          {googleUser && googleToken ? (
            <button
              type="button"
              onClick={() => void handleGoogleDisconnect()}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Desconectar ({googleUser.email})
            </button>
          ) : (
            <GoogleSignInButton
              onClick={() => void handleGoogleConnect()}
              disabled={connectingGoogle}
              label={connectingGoogle ? 'Conectando...' : 'Entrar com Google'}
            />
          )}
        </div>
      </div>

      {/* Section 1: Google Sheets Direct Importer */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Importar Base Oficial do Google Sheets
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Conecte sua conta Google para ler diretamente os custos de ingredientes, receitas e produtos da sua planilha.
            </p>
          </div>
          {googleUser && googleToken && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
              <CheckCircle2 className="w-4 h-4" />
              Google Sheets e Drive conectados
            </span>
          )}
        </div>

        <div className="flex flex-col md:flex-row gap-3">
          <input
            type="url"
            value={sheetUrl}
            onChange={(e) => setSheetUrl(e.target.value)}
            aria-label="URL da planilha Google Sheets"
            className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
          />
          <button
            type="button"
            disabled={loadingSheet || !googleToken}
            onClick={() => void handleLoadSpreadsheetMeta()}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4" />
            {loadingSheet ? 'Lendo planilha...' : 'Ler Planilha Google'}
          </button>
          <label className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap">
            <HardDrive className="w-4 h-4" />
            Importar Excel/CSV local
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => void handleLocalFileChange(e)}
              className="hidden"
            />
          </label>
        </div>

        {sheetMeta && (
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Planilha: {sheetMeta.title} · Abas encontradas:
            </span>
            {sheetMeta.tabs.map((tab) => (
              <button
                key={tab.sheetId}
                type="button"
                onClick={() => void handleSwitchTab(tab.title)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  selectedTab === tab.title
                    ? 'bg-emerald-700 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {tab.title}
              </button>
            ))}
          </div>
        )}

        {previewImport && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Pré-visualização — {previewImport.sourceLabel}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {previewImport.ingredients.length} ingredientes detectados · {previewImport.products.length} produtos · Colunas: {previewImport.detectedColumns.slice(0, 8).join(', ')}
                </p>
              </div>
              <div className="flex items-center gap-3">
                {user.role === 'admin' && (
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={replaceExisting}
                      onChange={(e) => setReplaceExisting(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-700"
                    />
                    Substituir base atual
                  </label>
                )}
                <button
                  type="button"
                  disabled={previewImport.ingredients.length === 0}
                  onClick={() => setConfirmImportOpen(true)}
                  className="rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap"
                >
                  Gravar no SQLite
                </button>
              </div>
            </div>

            {previewImport.ingredients.length > 0 && (
              <div className="overflow-x-auto max-h-52">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                      <th className="py-1.5 pr-3">Ingrediente</th>
                      <th className="py-1.5 px-3">Categoria</th>
                      <th className="py-1.5 px-3">Un.</th>
                      <th className="py-1.5 pl-3 text-right">Cotações detectadas</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/60">
                    {previewImport.ingredients.slice(0, 8).map((ing, i) => (
                      <tr key={i}>
                        <td className="py-1.5 pr-3 font-medium text-slate-900 dark:text-slate-100">
                          {ing.name}
                        </td>
                        <td className="py-1.5 px-3 text-slate-600 dark:text-slate-300">
                          {ing.category}
                        </td>
                        <td className="py-1.5 px-3 font-mono text-slate-500">{ing.unit}</td>
                        <td className="py-1.5 pl-3 text-right font-mono text-slate-700 dark:text-slate-200">
                          {Object.entries(ing.prices)
                            .slice(-3)
                            .map(([ym, v]) => `${ym}: R$ ${v.toFixed(2)}`)
                            .join(' · ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Section 2: Google Drive Cloud Backup + Local SQLite / .exe Kit */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Backup em Nuvem (Google Drive)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Envie snapshots completos do SQLite para o Google Drive e restaure quando precisar.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {googleToken && (
                <button
                  type="button"
                  onClick={() => void refreshDriveList(googleToken)}
                  aria-label="Atualizar backups"
                  className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingDrive ? 'animate-spin' : ''}`} />
                </button>
              )}
              <button
                type="button"
                disabled={!googleToken}
                onClick={() => setConfirmUploadDrive(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap"
              >
                <CloudUpload className="w-4 h-4" />
                Enviar Backup
              </button>
            </div>
          </div>

          {!googleToken ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
              Entre com sua conta Google no topo desta tela para salvar e listar seus backups no Google Drive.
            </p>
          ) : driveBackups.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
              Nenhum backup encontrado ainda no Google Drive criado por este aplicativo.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {driveBackups.map((f) => (
                <div key={f.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                      {f.name}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {new Date(f.modifiedTime).toLocaleString('pt-BR')} ·{' '}
                      {f.size ? `${(Number(f.size) / 1024).toFixed(1)} KB` : 'JSON Snapshot'}
                    </div>
                  </div>
                  {user.role === 'admin' && (
                    <button
                      type="button"
                      onClick={() => setRestoreTarget(f)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      <CloudDownload className="w-3.5 h-3.5" />
                      Restaurar
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Banco SQLite Portátil e Executável Offline (.exe)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Exporte o arquivo binário .sqlite para seu notebook ou empacote o aplicativo como .exe offline com Electron.
            </p>
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => void handleDownloadSqliteBinary()}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-medium text-white dark:text-slate-900 hover:opacity-90 whitespace-nowrap"
            >
              <Database className="w-4 h-4" />
              Baixar Banco .sqlite
            </button>
            <button
              type="button"
              onClick={handleDownloadElectronKit}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Laptop className="w-4 h-4" />
              Baixar Wrapper Desktop (.exe)
            </button>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
            <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200 mb-2">
              Histórico de Backups Registrados ({history.length})
            </h3>
            {history.length === 0 ? (
              <p className="text-xs text-slate-500">Nenhum backup gerado nesta sessão ainda.</p>
            ) : (
              <div className="space-y-2 max-h-40 overflow-y-auto">
                {history.slice(0, 6).map((h) => (
                  <div
                    key={h.id}
                    className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 dark:border-slate-800/70 last:border-0"
                  >
                    <div className="min-w-0">
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate block">
                        {h.filename}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500">
                        {h.destination} · {(h.size_bytes / 1024).toFixed(1)} KB · SHA-256:{' '}
                        {h.checksum_sha256.slice(0, 10)}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-slate-400 shrink-0 ml-2">
                      {h.created_at.slice(0, 16)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Mandatory Explicit Confirmation Dialogs */}
      <ConfirmDialog
        open={confirmImportOpen}
        title="Confirmar importação no banco SQLite?"
        description={
          replaceExisting
            ? 'Os registros atuais de ingredientes, cotações e alertas serão substituídos integralmente dentro de uma transação ACID.'
            : 'Os ingredientes e cotações identificados serão inseridos ou atualizados dentro de uma transação ACID.'
        }
        details={[
          `Origem: ${previewImport?.sourceLabel || ''}`,
          `Ingredientes a gravar: ${previewImport?.ingredients.length || 0}`,
          `Produtos identificados: ${previewImport?.products.length || 0}`,
        ]}
        confirmLabel="Confirmar importação"
        danger={replaceExisting}
        loading={importing}
        onConfirm={() => void executeAcidImport()}
        onCancel={() => setConfirmImportOpen(false)}
      />

      <ConfirmDialog
        open={confirmUploadDrive}
        title="Criar backup no Google Drive?"
        description="Um arquivo JSON com o snapshot completo das tabelas SQLite será salvo no seu Google Drive com verificação SHA-256."
        confirmLabel="Salvar no Google Drive"
        loading={uploadingDrive}
        onConfirm={() => void handleUploadDriveBackup()}
        onCancel={() => setConfirmUploadDrive(false)}
      />

      <ConfirmDialog
        open={Boolean(restoreTarget)}
        title="Restaurar banco de dados do Google Drive?"
        description={`O backup "${restoreTarget?.name || ''}" substituirá todas as categorias, ingredientes, cotações e receitas atuais do SQLite em uma transação ACID.`}
        confirmLabel="Restaurar agora"
        danger
        loading={restoring}
        onConfirm={() => void handleRestoreFromDrive()}
        onCancel={() => setRestoreTarget(null)}
      />
    </div>
  );
};
