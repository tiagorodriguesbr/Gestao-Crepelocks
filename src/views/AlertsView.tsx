import React, { useState, useEffect } from 'react';
import { Bell, BellRing, CheckCircle2, AlertTriangle, ShieldAlert } from 'lucide-react';
import { formatCurrencyBRL, formatPercentSigned } from '../lib/api';
import { updateAlertStatusFs, updateCategoryThresholdFs } from '../lib/firestoreStore';
import type {
  AuthUser,
  CategoryRow,
  FsIngredientDoc,
  FsWorkspaceMeta,
  PriceAlertRow,
} from '../types';

interface AlertsViewProps {
  user: AuthUser;
  meta: FsWorkspaceMeta | null;
  alerts: PriceAlertRow[];
  categories: CategoryRow[];
  ingredients: FsIngredientDoc[];
  loading: boolean;
  onNotify: (msg: string, tone?: 'info' | 'warn' | 'error') => void;
}

export const AlertsView: React.FC<AlertsViewProps> = ({
  user,
  meta,
  alerts,
  categories,
  ingredients,
  loading,
  onNotify,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | 'aberto' | 'reconhecido' | 'resolvido'>('all');
  const [thresholds, setThresholds] = useState<Record<string, string>>({});
  const [notifPermission, setNotifPermission] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  );

  useEffect(() => {
    const tMap: Record<string, string> = {};
    for (const c of categories) tMap[c.id] = String(c.alert_threshold_pct);
    setThresholds(tMap);
  }, [categories]);

  const handleUpdateAlertStatus = async (
    alert: PriceAlertRow,
    status: 'reconhecido' | 'resolvido',
  ) => {
    if (!meta) return;
    try {
      await updateAlertStatusFs({
        user,
        meta,
        alertId: alert.id,
        ingredientName: alert.ingredient_name,
        status,
      });
      onNotify(`Alerta de "${alert.ingredient_name}" marcado como "${status}".`, 'info');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleSaveThreshold = async (cat: CategoryRow) => {
    if (!meta) return;
    const val = Number((thresholds[cat.id] || '').replace(',', '.'));
    if (!(val > 0)) {
      onNotify('Informe um percentual positivo.', 'error');
      return;
    }
    try {
      await updateCategoryThresholdFs({
        user,
        meta,
        category: cat,
        alertThresholdPct: val,
        ingredients,
      });
      onNotify(`Margem de alerta da categoria "${cat.name}" e seus insumos atualizada.`, 'info');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleEnableBrowserNotifications = async () => {
    if (typeof Notification === 'undefined') {
      onNotify('Este navegador não suporta notificações nativas.', 'warn');
      return;
    }
    const perm = await Notification.requestPermission();
    setNotifPermission(perm);
    if (perm === 'granted') {
      new Notification('CustoBase — Notificações Ativas', {
        body: 'Você receberá alertas imediatos quando uma cotação ultrapassar a margem da categoria.',
      });
      onNotify('Notificações automáticas do navegador ativadas!', 'info');
    } else {
      onNotify('Permissão de notificação negada pelo navegador.', 'warn');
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
            Alertas de Inflação e Margens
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
                          onClick={() => void handleUpdateAlertStatus(a, 'reconhecido')}
                          className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white underline"
                        >
                          Reconhecer
                        </button>
                      )}
                      {a.status !== 'resolvido' && (
                        <button
                          type="button"
                          onClick={() => void handleUpdateAlertStatus(a, 'resolvido')}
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

      {/* Bottom Split: Category Thresholds + Browser & PWA Alert Channels */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Margens de Alerta por Categoria
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Percentual máximo de alta mensal antes de disparar notificação automática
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
                      onClick={() => void handleSaveThreshold(cat)}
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

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Notificações Automáticas no Navegador &amp; PWA
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Receba avisos nativos no computador ou celular assim que uma cotação mensal exceder a margem definida.
              </p>
            </div>
            <BellRing className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Status de permissão no navegador:</span>
              <span
                className={`font-mono font-semibold ${
                  notifPermission === 'granted'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : notifPermission === 'denied'
                      ? 'text-red-700 dark:text-red-400'
                      : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {notifPermission === 'granted'
                  ? 'Ativado'
                  : notifPermission === 'denied'
                    ? 'Bloqueado'
                    : notifPermission === 'unsupported'
                      ? 'Não suportado'
                      : 'Aguardando permissão'}
              </span>
            </div>

            <button
              type="button"
              onClick={() => void handleEnableBrowserNotifications()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 transition-colors"
            >
              <BellRing className="w-3.5 h-3.5" />
              {notifPermission === 'granted'
                ? 'Enviar Notificação de Teste'
                : 'Ativar Notificações do Navegador'}
            </button>
          </div>

          <div className="space-y-2.5 text-xs text-slate-600 dark:text-slate-400 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200">
              <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              Regras de Classificação Automática
            </div>
            <p className="leading-relaxed">
              <strong>Aviso:</strong> disparado automaticamente quando a variação mensal (MoM) supera a margem da categoria (ex: &gt; 5,0%).
            </p>
            <p className="leading-relaxed">
              <strong>Crítico:</strong> disparado quando a alta mensal ultrapassa 1,5× o teto definido, destacando o item no painel e na tabela de custos.
            </p>
            <p className="leading-relaxed">
              <strong>Trava de integridade:</strong> alertas marcados como <em>Resolvido</em> são bloqueados contra regressão pelas regras do Cloud Firestore (somente Administradores podem reabrir).
            </p>
          </div>
        </section>
      </div>
    </div>
  );
};
