/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  BarChart3,
  Table2,
  ChefHat,
  Bell,
  Cloud,
  Database,
  Globe,
  Shield,
  Moon,
  Sun,
  Menu,
  X,
  Plus,
  LogOut,
  Clock,
} from 'lucide-react';
import { auth, BOOTSTRAPPED_ADMIN_EMAIL } from './lib/firebase';
import { signOutFirebase } from './lib/googleWorkspace';
import {
  ensureUserProfileAndSeed,
  subscribeWorkspaceData,
  upsertMonthlyQuotationFs,
} from './lib/firestoreStore';
import {
  computeDashboardPayload,
  computeIngredientMatrix,
  computeRecipesAndProducts,
} from './lib/analytics';
import { formatCurrencyBRL } from './lib/api';
import { exportComparativePdf, exportFinancialExcel } from './lib/exporters';
import { OverviewView } from './views/OverviewView';
import { SpreadsheetView } from './views/SpreadsheetView';
import { RecipesCmvView } from './views/RecipesCmvView';
import { AlertsView } from './views/AlertsView';
import { SyncBackupView } from './views/SyncBackupView';
import { DatabaseAuditView } from './views/DatabaseAuditView';
import { InfraCloudView } from './views/InfraCloudView';
import { AccessMfaView } from './views/AccessMfaView';
import { LoginScreen } from './components/LoginScreen';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ErrorBoundary } from './components/ErrorBoundary';
import type { ActiveTab, AuthUser, WorkspaceCollections } from './types';

const NAV_ITEMS: Array<{
  id: ActiveTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'overview', label: 'Visão Geral', icon: BarChart3 },
  { id: 'spreadsheet', label: 'Planilha de Custos', icon: Table2 },
  { id: 'recipes', label: 'Receitas e CMV', icon: ChefHat },
  { id: 'alerts', label: 'Alertas e Margens', icon: Bell },
  { id: 'sync', label: 'Sheets & Backup', icon: Cloud },
  { id: 'database', label: 'Firestore & Auditoria', icon: Database },
  { id: 'infra', label: 'Deploy & Hosting', icon: Globe },
  { id: 'access', label: 'Acessos e Equipe', icon: Shield },
];

const EMPTY_WORKSPACE: WorkspaceCollections = {
  meta: null,
  categories: [],
  ingredients: [],
  recipes: [],
  products: [],
  alerts: [],
  transactions: [],
  auditLogs: [],
  backupHistory: [],
  users: [],
};

function CustoBaseApp() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [dark, setDark] = useState(false);

  // Firebase Auth & Firestore Workspace State
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [workspace, setWorkspace] = useState<WorkspaceCollections>(EMPTY_WORKSPACE);
  const [snapshotsLoaded, setSnapshotsLoaded] = useState(false);

  // Quick Quotation Modal
  const [quoteModalOpen, setQuoteModalOpen] = useState(false);
  const [quoteForm, setQuoteForm] = useState({
    ingredientId: '',
    yearMonth: '2026-11',
    unitPrice: '',
    notes: '',
  });
  const [savingQuote, setSavingQuote] = useState(false);

  // Notification Toast
  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'warn' | 'error' } | null>(null);

  const notify = useCallback((msg: string, tone: 'info' | 'warn' | 'error' = 'info') => {
    setToast({ msg, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5500);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  // Listen to Firebase Auth state & initialize Firestore user/seed + real-time listeners
  useEffect(() => {
    let unsubFirestore: (() => void) | null = null;
    let cancelled = false;

    const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
      if (unsubFirestore) {
        unsubFirestore();
        unsubFirestore = null;
      }

      if (!fbUser) {
        if (!cancelled) {
          setUser(null);
          setWorkspace(EMPTY_WORKSPACE);
          setSnapshotsLoaded(false);
          setAuthReady(true);
        }
        return;
      }

      if (!cancelled) {
        setSeeding(true);
      }

      try {
        const { profile, meta, justSeeded } = await ensureUserProfileAndSeed(fbUser);
        if (cancelled) return;

        setUser(profile);
        setWorkspace((prev) => ({ ...prev, meta }));
        setAuthReady(true);
        setSeeding(false);

        if (justSeeded) {
          notify(
            'Base oficial inicializada no Cloud Firestore: 10 categorias e 114 ingredientes carregados.',
            'info',
          );
        }

        if (profile.active) {
          unsubFirestore = subscribeWorkspaceData(
            profile,
            (partial) => {
              if (!cancelled) {
                setWorkspace((prev) => ({ ...prev, ...partial }));
                setSnapshotsLoaded(true);
              }
            },
            (err) => {
              if (!cancelled) {
                notify(`Sincronização Firestore: ${err.message}`, 'error');
              }
            },
          );
        }
      } catch (err) {
        if (!cancelled) {
          setSeeding(false);
          setAuthReady(true);
          notify((err as Error).message, 'error');
        }
      }
    });

    return () => {
      cancelled = true;
      unsubAuth();
      if (unsubFirestore) unsubFirestore();
    };
  }, [notify]);

  // Derived analytics (instant reactive recalculation from live Firestore snapshots)
  const matrixFull = useMemo(
    () => computeIngredientMatrix(workspace.ingredients),
    [workspace.ingredients],
  );

  const recipesComputed = useMemo(
    () =>
      computeRecipesAndProducts(
        workspace.recipes,
        workspace.products,
        workspace.ingredients,
      ),
    [workspace.recipes, workspace.products, workspace.ingredients],
  );

  const dashboard = useMemo(() => {
    if (!snapshotsLoaded && workspace.ingredients.length === 0) return null;
    return computeDashboardPayload({
      categories: workspace.categories,
      ingredients: workspace.ingredients,
      recipes: workspace.recipes,
      products: workspace.products,
      alerts: workspace.alerts,
    });
  }, [workspace, snapshotsLoaded]);

  useEffect(() => {
    if (matrixFull.rows.length > 0 && !quoteForm.ingredientId) {
      setQuoteForm((prev) => ({ ...prev, ingredientId: matrixFull.rows[0].id }));
    }
  }, [matrixFull.rows, quoteForm.ingredientId]);

  const handleSaveQuickQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !workspace.meta) return;
    const ingDoc = workspace.ingredients.find((i) => i.id === quoteForm.ingredientId);
    const numeric = Number(quoteForm.unitPrice.replace(',', '.'));
    if (!ingDoc || !(numeric > 0)) {
      notify('Selecione o ingrediente e informe um preço positivo.', 'error');
      return;
    }
    setSavingQuote(true);
    try {
      const resp = await upsertMonthlyQuotationFs({
        user,
        meta: workspace.meta,
        ingredient: ingDoc,
        yearMonth: quoteForm.yearMonth,
        unitPrice: numeric,
        notes: quoteForm.notes,
      });
      setQuoteModalOpen(false);
      setQuoteForm((prev) => ({ ...prev, unitPrice: '', notes: '' }));
      if (resp.alertTriggered && resp.variationPct !== null) {
        notify(
          `Cotação registrada! Alerta automático disparado (+${resp.variationPct.toFixed(2)}% acima da margem).`,
          'warn',
        );
      } else {
        notify('Cotação mensal sincronizada no Cloud Firestore.', 'info');
      }
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setSavingQuote(false);
    }
  };

  const handleSignOut = async () => {
    await signOutFirebase();
    notify('Sessão encerrada com segurança.', 'info');
  };

  if (!authReady || seeding) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 p-6 text-center gap-2">
        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          {seeding ? 'Sincronizando base oficial no Cloud Firestore...' : 'Verificando sessão Firebase...'}
        </div>
        <div className="text-xs text-slate-500">
          {seeding
            ? 'Preparando categorias, 114 ingredientes oficiais e histórico de 12 meses.'
            : 'Conectando ao cache offline e autenticação Google.'}
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginScreen />;
  }

  if (!user.active) {
    return (
      <LoginScreen blockedMessage="Sua conta está temporariamente desativada. Entre em contato com o Administrador." />
    );
  }

  // Pending workspace invitation screen for new non-admin Google accounts
  const isWaitingForAdmin =
    snapshotsLoaded &&
    !workspace.meta &&
    user.role !== 'admin' &&
    workspace.categories.length === 0;

  if (isWaitingForAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-5">
          <div className="flex items-start gap-3">
            <Clock className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                Aguardando Liberação do Administrador
              </h1>
              <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Sua conta Google foi registrada com perfil <strong>Funcionário</strong>. Peça ao Administrador ({BOOTSTRAPPED_ADMIN_EMAIL}) para clicar em <strong>Liberar Acesso</strong> na aba <em>Acessos e Equipe</em>.
              </p>
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono text-slate-600 dark:text-slate-300 space-y-1">
            <div>E-mail: {user.email}</div>
            <div className="truncate">UID: {user.uid}</div>
          </div>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sair e usar outra conta Google
          </button>
        </div>
      </div>
    );
  }

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab) || NAV_ITEMS[0];
  const loadingData = !snapshotsLoaded && workspace.ingredients.length === 0;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/50 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Sidebar (256px desktop fixed) */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
          <button
            type="button"
            onClick={() => {
              setActiveTab('overview');
              setSidebarOpen(false);
            }}
            className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap"
          >
            CustoBase
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Fechar menu"
            className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Navegação principal">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const alertCount =
              item.id === 'alerts' && dashboard ? dashboard.kpis.openAlerts : 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setSidebarOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {alertCount > 0 && (
                  <span className="font-mono text-xs font-semibold text-red-700 dark:text-red-400 tabular-nums">
                    {alertCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3 shrink-0">
          <PWAInstallButton compact />
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {user.name}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {user.role === 'admin' ? 'Administrador' : 'Funcionário'} · Google Auth
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setDark((d) => !d)}
                aria-label="Alternar tema claro ou escuro"
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
              >
                {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                aria-label="Sair da conta Google"
                title="Sair da conta Google"
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-6 shrink-0 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Abrir navegação"
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400 truncate">
              <span className="hidden sm:inline">CustoBase</span>
              <span className="hidden sm:inline" aria-hidden="true">/</span>
              <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                {currentNav.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              disabled={!workspace.meta || matrixFull.rows.length === 0}
              onClick={() => setQuoteModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
            >
              <Plus className="w-4 h-4" />
              Nova Cotação
            </button>
          </div>
        </header>

        {toast && (
          <div
            role="status"
            className={`mx-6 mt-4 rounded-lg border px-4 py-2.5 text-xs font-medium flex items-center justify-between gap-3 ${
              toast.tone === 'error'
                ? 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 text-red-800 dark:text-red-200'
                : toast.tone === 'warn'
                  ? 'border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200'
                  : 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200'
            }`}
          >
            <span>{toast.msg}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dispensar aviso"
              className="opacity-70 hover:opacity-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <main className="flex-1 p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {activeTab === 'overview' && (
            <OverviewView
              dashboard={dashboard}
              loading={loadingData}
              onNavigate={setActiveTab}
              onExportPdf={() =>
                exportComparativePdf({
                  months: matrixFull.months,
                  rows: matrixFull.rows,
                  dashboard,
                  products: recipesComputed.products,
                  alerts: dashboard?.alerts,
                })
              }
              onExportExcel={() =>
                exportFinancialExcel({
                  months: matrixFull.months,
                  rows: matrixFull.rows,
                  dashboard,
                  recipes: recipesComputed.recipes,
                  products: recipesComputed.products,
                  alerts: dashboard?.alerts,
                })
              }
            />
          )}

          {activeTab === 'spreadsheet' && (
            <SpreadsheetView
              user={user}
              meta={workspace.meta}
              categories={workspace.categories}
              ingredients={workspace.ingredients}
              loading={loadingData}
              onExportPdf={(months, rows) =>
                exportComparativePdf({
                  months,
                  rows,
                  dashboard,
                  products: recipesComputed.products,
                })
              }
              onExportExcel={(months, rows) =>
                exportFinancialExcel({
                  months,
                  rows,
                  dashboard,
                  recipes: recipesComputed.recipes,
                  products: recipesComputed.products,
                  alerts: dashboard?.alerts,
                })
              }
              onNotify={notify}
            />
          )}

          {activeTab === 'recipes' && (
            <RecipesCmvView
              user={user}
              meta={workspace.meta}
              recipes={recipesComputed.recipes}
              products={recipesComputed.products}
              loading={loadingData}
              onNotify={notify}
            />
          )}

          {activeTab === 'alerts' && (
            <AlertsView
              user={user}
              meta={workspace.meta}
              alerts={workspace.alerts}
              categories={workspace.categories}
              ingredients={workspace.ingredients}
              loading={loadingData}
              onNotify={notify}
            />
          )}

          {activeTab === 'sync' && (
            <SyncBackupView user={user} workspace={workspace} onNotify={notify} />
          )}

          {activeTab === 'database' && (
            <DatabaseAuditView user={user} workspace={workspace} onNotify={notify} />
          )}

          {activeTab === 'infra' && (
            <InfraCloudView workspace={workspace} onNotify={notify} />
          )}

          {activeTab === 'access' && (
            <AccessMfaView
              user={user}
              meta={workspace.meta}
              users={workspace.users}
              onSignOut={() => void handleSignOut()}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      {/* Quick Monthly Quotation Modal */}
      {quoteModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Lançar Cotação Mensal
              </h2>
              <button
                type="button"
                onClick={() => setQuoteModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveQuickQuote} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Ingrediente Oficial
                </label>
                <select
                  required
                  value={quoteForm.ingredientId}
                  onChange={(e) => setQuoteForm({ ...quoteForm, ingredientId: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                >
                  {matrixFull.rows.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.category_name} · {r.unit}) — Atual:{' '}
                      {r.currentPrice !== null ? formatCurrencyBRL(r.currentPrice) : 'Sem cotação'}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Mês de Competência
                  </label>
                  <select
                    value={quoteForm.yearMonth}
                    onChange={(e) => setQuoteForm({ ...quoteForm, yearMonth: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
                  >
                    {(matrixFull.months.length > 0 ? matrixFull.months : ['2026-11']).map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Novo Preço Unitário (R$)
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    min="0.0001"
                    required
                    placeholder="0.00"
                    value={quoteForm.unitPrice}
                    onChange={(e) => setQuoteForm({ ...quoteForm, unitPrice: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Observação / Motivo do reajuste
                </label>
                <input
                  type="text"
                  placeholder="Ex: Reajuste tabela fornecedor novembro"
                  value={quoteForm.notes}
                  onChange={(e) => setQuoteForm({ ...quoteForm, notes: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setQuoteModalOpen(false)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingQuote}
                  className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-60"
                >
                  {savingQuote ? 'Gravando...' : 'Salvar Cotação'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <CustoBaseApp />
    </ErrorBoundary>
  );
}
