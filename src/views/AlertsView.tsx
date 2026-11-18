import React, { useState, useEffect, useCallback } from 'react';
import { Bell, Send, Trash2, CheckCircle2, AlertTriangle, Plus } from 'lucide-react';
import { apiFetch, formatCurrencyBRL, formatPercentSigned } from '../lib/api';
import type { AuthUser, CategoryRow, PriceAlertRow, WebhookConfigRow } from '../types';

interface AlertsViewProps {
  user: AuthUser;
  onDataMutated: () => void;
  onNotify: (msg: string, tone?: 'info' | 'warn' | 'error') => void;
}

export const AlertsView: React.FC<AlertsViewProps> = ({ user, onDataMutated, onNotify }) => {
  const [alerts, setAlerts] = useState<PriceAlertRow[]>([]);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookConfigRow[]>([]);
  const [statusFilter, setStatusFilter] = useState<'all' | 'aberto' | 'reconhecido' | 'resolvido'>('all');
  const [loading, setLoading] = useState(true);

  const [newWh, setNewWh] = useState({
    provider: 'slack' as WebhookConfigRow['provider'],
    label: '',
    webhookUrl: '',
    minSeverity: 'aviso' as 'aviso' | 'critico',
  });
  const [testingId, setTestingId] = useState<number | null>(null);
  const [thresholds, setThresholds] = useState<Record<number, string>>({});

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{
        alerts: PriceAlertRow[];
        categories: CategoryRow[];
        webhooks: WebhookConfigRow[];
      }>('/api/alerts');
      setAlerts(data.alerts);
      setCategories(data.categories);
      setWebhooks(data.webhooks);
      const tMap: Record<number, string> = {};
      for (const c of data.categories) tMap[c.id] = String(c.alert_threshold_pct);
      setThresholds(tMap);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const updateAlertStatus = async (id: number, status: 'aberto' | 'reconhecido' | 'resolvido') => {
    try {
      await apiFetch(`/api/alerts/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await loadAll();
      onDataMutated();
      onNotify(`Alerta marcado como "${status}".`, 'info');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleSaveThreshold = async (catId: number) => {
    const val = Number((thresholds[catId] || '').replace(',', '.'));
    if (!(val > 0)) {
      onNotify('Informe um percentual positivo.', 'error');
      return;
    }
    try {
      await apiFetch(`/api/categories/${catId}/threshold`, {
        method: 'PUT',
        body: JSON.stringify({ alertThresholdPct: val, syncIngredients: true }),
      });
      await loadAll();
      onDataMutated();
      onNotify('Margem de alerta da categoria e insumos atualizada.', 'info');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/webhooks', {
        method: 'POST',
        body: JSON.stringify(newWh),
      });
      setNewWh({ provider: 'slack', label: '', webhookUrl: '', minSeverity: 'aviso' });
      await loadAll();
      onNotify('Canal de mensageria adicionado com sucesso.', 'info');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleTestWebhook = async (id: number) => {
    setTestingId(id);
    try {
      const resp = await apiFetch<{ ok: boolean; status: string }>(`/api/webhooks/${id}/test`, {
        method: 'POST',
      });
      await loadAll();
      onNotify(`Disparo concluído: ${resp.status}`, resp.ok ? 'info' : 'warn');
    } catch (err) {
      await loadAll();
      onNotify((err as Error).message, 'error');
    } finally {
      setTestingId(null);
    }
  };

  const handleDeleteWebhook = async (id: number) => {
    try {
      await apiFetch(`/api/webhooks/${id}`, { method: 'DELETE' });
      await loadAll();
      onNotify('Integração de mensageria removida.', 'info');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const filteredAlerts =
    statusFilter === 'all' ? alerts : alerts.filter((a) => a.status === statusFilter);

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Monitoramento Proativo · Notificações automáticas quando a cotação exceder a margem
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Alertas de Inflação e Mensageria
          </h1>
        </div>
        <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1 self-start">
          {(['all', 'aberto', 'reconhecido', 'resolvido'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {st === 'all' ? 'Todos' : st.charAt(0).toUpperCase() + st.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {/* Active Alerts Ledger */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Histórico de Desvios Detectados ({filteredAlerts.length})
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 pl-6 pr-3">Ingrediente / Categoria</th>
                <th className="py-3 px-3">Mês</th>
                <th className="py-3 px-3 text-right">Anterior</th>
                <th className="py-3 px-3 text-right">Cotação</th>
                <th className="py-3 px-3 text-right">Variação vs. Limite</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 pl-3 pr-6 text-right">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400">
                    Carregando alertas...
                  </td>
                </tr>
              ) : filteredAlerts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    Nenhum alerta encontrado neste filtro.
                  </td>
                </tr>
              ) : (
                filteredAlerts.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3 pl-6 pr-3">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {a.ingredient_name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {a.sku} · {a.category_name} · Canais: {a.notified_channels}
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-600 dark:text-slate-300">
                      {a.year_month}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {formatCurrencyBRL(Number(a.previous_price))}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                      {formatCurrencyBRL(Number(a.current_price))}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums">
                      <span
                        className={`font-semibold ${
                          a.severity === 'critico'
                            ? 'text-red-700 dark:text-red-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {formatPercentSigned(Number(a.variation_pct))}
                      </span>
                      <span className="text-slate-400"> / {Number(a.threshold_pct).toFixed(1)}%</span>
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`inline-flex items-center gap-1 font-medium ${
                          a.status === 'aberto'
                            ? 'text-red-700 dark:text-red-400'
                            : a.status === 'reconhecido'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {a.status === 'resolvido' ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        )}
                        {a.status === 'aberto'
                          ? 'Aberto'
                          : a.status === 'reconhecido'
                            ? 'Reconhecido'
                            : 'Resolvido'}
                      </span>
                    </td>
                    <td className="py-3 pl-3 pr-6 text-right space-x-2 whitespace-nowrap">
                      {a.status === 'aberto' && (
                        <button
                          type="button"
                          onClick={() => void updateAlertStatus(a.id, 'reconhecido')}
                          className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white underline"
                        >
                          Reconhecer
                        </button>
                      )}
                      {a.status !== 'resolvido' && (
                        <button
                          type="button"
                          onClick={() => void updateAlertStatus(a.id, 'resolvido')}
                          className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                        >
                          Resolver
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Bottom Split: Category Thresholds + Messaging Webhooks */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Margens de Alerta por Categoria
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Percentual máximo de alta mensal antes de disparar notificação
              </p>
            </div>
            <Bell className="w-4 h-4 text-slate-400" />
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {categories.map((cat) => (
              <div key={cat.id} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                    {cat.name}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {cat.description}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    disabled={user.role !== 'admin'}
                    value={thresholds[cat.id] ?? ''}
                    onChange={(e) => setThresholds({ ...thresholds, [cat.id]: e.target.value })}
                    className="w-16 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-right text-xs font-mono text-slate-900 dark:text-slate-100 disabled:opacity-60"
                  />
                  <span className="text-xs text-slate-500">%</span>
                  {user.role === 'admin' && (
                    <button
                      type="button"
                      onClick={() => void handleSaveThreshold(cat.id)}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      Aplicar
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Integração com Mensageria (Webhooks)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-5">
            Centralize alertas críticos em Slack, Microsoft Teams, Discord, Telegram ou API corporativa
          </p>

          {user.role === 'admin' && (
            <form onSubmit={handleCreateWebhook} className="space-y-3 mb-6 pb-6 border-b border-slate-200 dark:border-slate-800">
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={newWh.provider}
                  onChange={(e) =>
                    setNewWh({ ...newWh, provider: e.target.value as WebhookConfigRow['provider'] })
                  }
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="slack">Slack Incoming Webhook</option>
                  <option value="teams">Microsoft Teams</option>
                  <option value="discord">Discord Webhook</option>
                  <option value="telegram">Telegram Bot / Relay</option>
                  <option value="custom">API Webhook Corporativa</option>
                </select>
                <select
                  value={newWh.minSeverity}
                  onChange={(e) =>
                    setNewWh({ ...newWh, minSeverity: e.target.value as 'aviso' | 'critico' })
                  }
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="aviso">Todos os alertas (Aviso + Crítico)</option>
                  <option value="critico">Somente eventos críticos</option>
                </select>
              </div>
              <input
                type="text"
                required
                placeholder="Nome do canal (ex: #compras-alertas)"
                value={newWh.label}
                onChange={(e) => setNewWh({ ...newWh, label: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              />
              <div className="flex gap-2">
                <input
                  type="url"
                  required
                  placeholder="https://hooks.slack.com/services/..."
                  value={newWh.webhookUrl}
                  onChange={(e) => setNewWh({ ...newWh, webhookUrl: e.target.value })}
                  className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Adicionar
                </button>
              </div>
            </form>
          )}

          {webhooks.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Nenhum webhook configurado ainda. Cadastre um endpoint do Slack, Teams ou Discord acima para disparar alertas automáticos em tempo real.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {webhooks.map((wh) => (
                <div key={wh.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                      {wh.label} · {wh.provider.toUpperCase()}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                      {wh.webhook_url}
                    </div>
                    {wh.last_status && (
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Último teste: {wh.last_status}
                      </div>
                    )}
                  </div>
                  {user.role === 'admin' && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={testingId === wh.id}
                        onClick={() => void handleTestWebhook(wh.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Send className="w-3 h-3" />
                        {testingId === wh.id ? 'Enviando...' : 'Testar'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteWebhook(wh.id)}
                        aria-label="Remover webhook"
                        className="p-1.5 text-slate-400 hover:text-red-700 dark:hover:text-red-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
