/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  BarChart3,
  Table2,
  ChefHat,
  Bell,
  Cloud,
  Database,
  Activity,
  Shield,
  Moon,
  Sun,
  Menu,
  X,
  Plus,
  LogOut,
} from 'lucide-react';
import { apiFetch, formatCurrencyBRL, setAuthToken } from './lib/api';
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
import type {
  ActiveTab,
  AuthUser,
  DashboardPayload,
  IngredientMatrixRow,
  ProductDetail,
  RecipeDetail,
} from './types';

const NAV_ITEMS: Array<{ id: ActiveTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Visão Geral', icon: BarChart3 },
  { id: 'spreadsheet', label: 'Planilha de Custos', icon: Table2 },
  { id: 'recipes', label: 'Receitas e CMV', icon: ChefHat },
  { id: 'alerts', label: 'Alertas e Mensageria', icon: Bell },
  { id: 'sync', label: 'Sheets & Backup', icon: Cloud },
  { id: 'database', label: 'SQLite & Auditoria', icon: Database },
  { id: 'infra', label: 'Infraestrutura & Cloud', icon: Activity },
  { id: 'access', label: 'Acessos e MFA', icon: Shield },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [dark, setDark] = useState(false);

  // Auth state
  const [user, setUser] = useState<AuthUser | null>(null);
  const [showLoginModal, setShowLoginModal] = useState(false);

  // Core data state
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [loadingDash, setLoadingDash] = useState(true);
  const [matrixCache, setMatrixCache] = useState<{ months: string[]; rows: IngredientMatrixRow[] }>({
    months: [],
    rows: [],
  });
  const [recipesCache, setRecipesCache] = useState<{
    recipes: RecipeDetail[];
    products: ProductDetail[];
  }>({ recipes: [], products: [] });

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
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  // Sync dark mode class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  const loadCoreData = useCallback(async () => {
    try {
      const [dash, ing, rec] = await Promise.all([
        apiFetch<DashboardPayload>('/api/dashboard'),
        apiFetch<{ months: string[]; rows: IngredientMatrixRow[] }>('/api/ingredients'),
        apiFetch<{ recipes: RecipeDetail[]; products: ProductDetail[] }>('/api/recipes'),
      ]);
      setDashboard(dash);
      setMatrixCache({ months: ing.months, rows: ing.rows });
      setRecipesCache(rec);
      if (ing.rows.length > 0 && !quoteForm.ingredientId) {
        setQuoteForm((prev) => ({ ...prev, ingredientId: String(ing.rows[0].id) }));
      }
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setLoadingDash(false);
    }
  }, [notify]);

  // Bootstrap initial local JWT session so workspace is immediately usable
  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/bootstrap-session', {
          method: 'POST',
        });
        if (!cancelled) {
          setAuthToken(res.token);
          setUser(res.user);
        }
      } catch {
        // Offline fallback user display
        if (!cancelled) {
          setUser({
            id: 1,
            name: 'Tiago Rodrigues',
            email: 'admin@custobase.local',
            role: 'admin',
            mfaEnabled: false,
          });
        }
      }
      if (!cancelled) {
        await loadCoreData();
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [loadCoreData]);

  const handleSaveQuickQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = Number(quoteForm.unitPrice.replace(',', '.'));
    if (!quoteForm.ingredientId || !(numeric > 0)) {
      notify('Selecione o ingrediente e informe um preço positivo.', 'error');
      return;
    }
    setSavingQuote(true);
    try {
      const resp = await apiFetch<{ alertTriggered: boolean; variationPct: number | null }>(
        '/api/quotations',
        {
          method: 'POST',
          body: JSON.stringify({
            ingredientId: Number(quoteForm.ingredientId),
            yearMonth: quoteForm.yearMonth,
            unitPrice: numeric,
            notes: quoteForm.notes,
          }),
        },
      );
      setQuoteModalOpen(false);
      setQuoteForm((prev) => ({ ...prev, unitPrice: '', notes: '' }));
      await loadCoreData();
      if (resp.alertTriggered && resp.variationPct !== null) {
        notify(
          `Cotação registrada! Alerta automático disparado (+${resp.variationPct.toFixed(2)}% acima da margem).`,
          'warn',
        );
      } else {
        notify('Cotação mensal salva no SQLite em transação ACID.', 'info');
      }
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setSavingQuote(false);
    }
  };

  if (showLoginModal || !user) {
    if (!user && loadingDash) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-sm text-slate-500">
          Inicializando banco SQLite local...
        </div>
      );
    }
    return (
      <LoginScreen
        onSuccess={(token, loggedUser) => {
          setAuthToken(token);
          setUser(loggedUser);
          setShowLoginModal(false);
          notify(
            `Sessão iniciada como ${loggedUser.name} (${loggedUser.role === 'admin' ? 'Administrador' : 'Funcionário'}).`,
            'info',
          );
          void loadCoreData();
        }}
        onCancel={user ? () => setShowLoginModal(false) : undefined}
      />
    );
  }

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab) || NAV_ITEMS[0];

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
                {user.role === 'admin' ? 'Administrador' : 'Funcionário'} ·{' '}
                {user.mfaEnabled ? 'MFA Ativo' : 'JWT'}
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
                onClick={() => setShowLoginModal(true)}
                aria-label="Trocar perfil ou sair"
                title="Trocar perfil / Login & MFA"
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
        {/* Clean Contextual Top Bar */}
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
              onClick={() => setQuoteModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800 whitespace-nowrap shrink-0 transition-colors"
            >
              <Plus className="w-4 h-4" />
              Nova Cotação
            </button>
          </div>
        </header>

        {/* Active Toast Banner */}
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

        {/* Main Viewport */}
        <main className="flex-1 p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {activeTab === 'overview' && (
            <OverviewView
              dashboard={dashboard}
              loading={loadingDash}
              onNavigate={setActiveTab}
              onExportPdf={() =>
                exportComparativePdf({
                  months: matrixCache.months,
                  rows: matrixCache.rows,
                  dashboard,
                  products: recipesCache.products,
                  alerts: dashboard?.alerts,
                })
              }
              onExportExcel={() =>
                exportFinancialExcel({
                  months: matrixCache.months,
                  rows: matrixCache.rows,
                  dashboard,
                  recipes: recipesCache.recipes,
                  products: recipesCache.products,
                  alerts: dashboard?.alerts,
                })
              }
            />
          )}

          {activeTab === 'spreadsheet' && (
            <SpreadsheetView
              user={user}
              onDataMutated={() => void loadCoreData()}
              onExportPdf={(months, rows) =>
                exportComparativePdf({
                  months,
                  rows,
                  dashboard,
                  products: recipesCache.products,
                })
              }
              onExportExcel={(months, rows) =>
                exportFinancialExcel({
                  months,
                  rows,
                  dashboard,
                  recipes: recipesCache.recipes,
                  products: recipesCache.products,
                  alerts: dashboard?.alerts,
                })
              }
              onNotify={notify}
            />
          )}

          {activeTab === 'recipes' && (
            <RecipesCmvView onDataMutated={() => void loadCoreData()} onNotify={notify} />
          )}

          {activeTab === 'alerts' && (
            <AlertsView user={user} onDataMutated={() => void loadCoreData()} onNotify={notify} />
          )}

          {activeTab === 'sync' && (
            <SyncBackupView user={user} onDataMutated={() => void loadCoreData()} onNotify={notify} />
          )}

          {activeTab === 'database' && <DatabaseAuditView user={user} onNotify={notify} />}

          {activeTab === 'infra' && <InfraCloudView onNotify={notify} />}

          {activeTab === 'access' && (
            <AccessMfaView
              user={user}
              onUserUpdated={setUser}
              onOpenLoginScreen={() => setShowLoginModal(true)}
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
                  {matrixCache.rows.map((r) => (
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
                    {(matrixCache.months.length > 0 ? matrixCache.months : ['2026-11']).map((m) => (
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
