import React, { useState } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from 'recharts';
import { ArrowUpRight, ArrowDownRight, AlertTriangle, FileSpreadsheet, FileText } from 'lucide-react';
import type { DashboardPayload, ActiveTab } from '../types';
import { formatCurrencyBRL, formatMonthShort, formatPercentSigned } from '../lib/api';

interface OverviewViewProps {
  dashboard: DashboardPayload | null;
  loading: boolean;
  onNavigate: (tab: ActiveTab) => void;
  onExportPdf: () => void;
  onExportExcel: () => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  dashboard,
  loading,
  onNavigate,
  onExportPdf,
  onExportExcel,
}) => {
  const [chartMode, setChartMode] = useState<'accum' | 'mom'>('accum');

  if (loading || !dashboard) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-28 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 animate-pulse"
            />
          ))}
        </div>
        <div className="h-96 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
      </div>
    );
  }

  const { kpis, monthlySeries, byCategory, topRisers, top12mRisers, alerts, latestMonth } = dashboard;

  return (
    <div className="space-y-8">
      {/* Header Summary Strip */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Competência vigente · {formatMonthShort(latestMonth)} · Base 12 meses (Dez/25 – Nov/26)
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Painel de Inflação de Ingredientes
          </h1>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onExportExcel}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            Exportar Excel
          </button>
          <button
            type="button"
            onClick={onExportPdf}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800 whitespace-nowrap transition-colors"
          >
            <FileText className="w-4 h-4" />
            Relatório PDF
          </button>
        </div>
      </div>

      {/* 4-Column KPI Strip — Flat Single Elevation, Zero Pill Clutter */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Inflação Mensal (MoM)
          </p>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span
              className={`font-mono text-2xl font-semibold tabular-nums ${
                kpis.momInflationPct > 4
                  ? 'text-red-700 dark:text-red-400'
                  : kpis.momInflationPct > 2
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {formatPercentSigned(kpis.momInflationPct)}
            </span>
            <span className="inline-flex items-center gap-0.5 text-xs text-slate-500 dark:text-slate-400">
              {kpis.momInflationPct >= 0 ? (
                <ArrowUpRight className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
              ) : (
                <ArrowDownRight className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              )}
              vs. mês anterior
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Inflação Acumulada (12 Meses)
          </p>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {formatPercentSigned(kpis.trailing12mInflationPct)}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {kpis.trackedIngredients} insumos
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Alertas de Margem Excedida
          </p>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span
              className={`font-mono text-2xl font-semibold tabular-nums ${
                kpis.openAlerts > 0
                  ? 'text-red-700 dark:text-red-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {kpis.openAlerts}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('alerts')}
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
            >
              Revisar alertas
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            CMV Médio das Receitas
          </p>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {kpis.avgCmvPct.toFixed(1).replace('.', ',')}%
            </span>
            <button
              type="button"
              onClick={() => onNavigate('recipes')}
              className="text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap"
            >
              {kpis.productsBelowMargin} abaixo da meta
            </button>
          </div>
        </div>
      </div>

      {/* Dominant Focal Anchor: 12-Month Inflation Trajectory + Category Impact */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        <section className="xl:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Curva de Inflação dos Últimos 12 Meses
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {chartMode === 'accum'
                  ? 'Variação acumulada (%) da cesta oficial desde Dez/25'
                  : 'Taxa de variação mês contra mês (MoM %)'}
              </p>
            </div>
            <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1 self-start">
              <button
                type="button"
                onClick={() => setChartMode('accum')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  chartMode === 'accum'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Acumulado 12M
              </button>
              <button
                type="button"
                onClick={() => setChartMode('mom')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  chartMode === 'mom'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Mensal (MoM)
              </button>
            </div>
          </div>

          <div className="flex-1 w-full min-h-[340px]">
            <ResponsiveContainer width="100%" height="100%">
              {chartMode === 'accum' ? (
                <AreaChart data={monthlySeries} margin={{ top: 8, right: 12, left: -8, bottom: 0 }}>
                  <defs>
                    <linearGradient id="inflacaoFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#047857" stopOpacity={0.22} />
                      <stop offset="95%" stopColor="#047857" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(val) => [`${formatPercentSigned(Number(val ?? 0))}`, 'Acumulado 12M']}
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#1e293b',
                      borderRadius: '8px',
                      color: '#f8fafc',
                      fontSize: '12px',
                    }}
                  />
                  <ReferenceLine y={0} stroke="#64748b" strokeDasharray="3 3" />
                  <Area
                    type="monotone"
                    dataKey="accumPct"
                    stroke="#047857"
                    strokeWidth={2.5}
                    fill="url(#inflacaoFill)"
                  />
                </AreaChart>
              ) : (
                <BarChart data={monthlySeries} margin={{ top: 8, right: 12, left: -8, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(val) => [`${formatPercentSigned(Number(val ?? 0))}`, 'Variação Mensal']}
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#1e293b',
                      borderRadius: '8px',
                      color: '#f8fafc',
                      fontSize: '12px',
                    }}
                  />
                  <ReferenceLine y={0} stroke="#64748b" />
                  <Bar dataKey="momPct" fill="#047857" radius={[4, 4, 0, 0]} />
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
        </section>

        {/* Category Inflation Breakdown */}
        <section className="xl:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Inflação por Categoria (12M)
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 mb-5">
            Média acumulada por grupo de ingredientes
          </p>
          <div className="space-y-2.5 flex-1">
            {byCategory.map((cat) => {
              const widthPct = Math.min(100, Math.max(4, Math.abs(cat.avg12mPct) * 3.1));
              return (
                <div key={cat.id} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {cat.name}
                    </span>
                    <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                      {formatPercentSigned(cat.avg12mPct)}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        cat.avg12mPct > 15
                          ? 'bg-red-600 dark:bg-red-500'
                          : cat.avg12mPct > 8
                            ? 'bg-amber-600 dark:bg-amber-500'
                            : 'bg-emerald-600 dark:bg-emerald-500'
                      }`}
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span>{cat.ingredientCount} insumos</span>
                    <span className="font-mono tabular-nums">
                      Mês: {formatPercentSigned(cat.avgMomPct)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Bottom 2-Column Ledger: Active Margin Alerts & Highest 12M Movers */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Alertas Automáticos de Margem
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Ingredientes que ultrapassaram o teto mensal definido
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('alerts')}
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
            >
              Ver central
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-6">Ingrediente</th>
                  <th className="py-2.5 px-3 text-right">Anterior</th>
                  <th className="py-2.5 px-3 text-right">Atual</th>
                  <th className="py-2.5 px-6 text-right">Variação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {alerts.slice(0, 6).map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="py-3 px-6">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {a.ingredient_name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {a.category_name} · Limite {Number(a.threshold_pct).toFixed(1)}%
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {formatCurrencyBRL(Number(a.previous_price))}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                      {formatCurrencyBRL(Number(a.current_price))}
                    </td>
                    <td className="py-3 px-6 text-right">
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums font-semibold text-red-700 dark:text-red-400">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        {formatPercentSigned(Number(a.variation_pct))}
                      </span>
                    </td>
                  </tr>
                ))}
                {alerts.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-xs text-slate-500">
                      Nenhum ingrediente excedeu a margem pré-definida neste ciclo.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Maiores Altas Acumuladas (12 Meses)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Insumos oficiais com maior pressão inflacionária anual
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('spreadsheet')}
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
            >
              Abrir planilha
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-6">Ingrediente</th>
                  <th className="py-2.5 px-3 text-right">Dez/25</th>
                  <th className="py-2.5 px-3 text-right">Nov/26</th>
                  <th className="py-2.5 px-6 text-right">12 Meses</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {(top12mRisers.length > 0 ? top12mRisers : topRisers).map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="py-3 px-6">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {item.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {item.sku} · {item.category_name} · {item.unit}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {formatCurrencyBRL(item.basePrice)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                      {item.currentPrice !== null ? formatCurrencyBRL(item.currentPrice) : '—'}
                    </td>
                    <td className="py-3 px-6 text-right font-mono tabular-nums font-semibold text-red-700 dark:text-red-400">
                      {formatPercentSigned(item.trailing12mPct)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
};
