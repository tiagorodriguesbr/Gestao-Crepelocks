import React from 'react';
import {
  TrendingUp,
  TrendingDown,
  ArrowUpRight,
  ArrowRight,
  FileSpreadsheet,
  FileText,
  Sparkles,
  BarChart3,
  PieChart,
  Building2,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from 'recharts';
import { formatCurrencyBRL, formatMonthShort, formatPercentSigned } from '../lib/api';
import { STORE_TYPE_LABELS } from '../types';
import type { ActiveTab, DashboardPayload, ProductDetail, StoreDoc } from '../types';

interface OverviewViewProps {
  store: StoreDoc | null;
  dashboard: DashboardPayload | null;
  products: ProductDetail[];
  loading: boolean;
  onNavigate: (tab: ActiveTab) => void;
  onExportPdf: () => void;
  onExportExcel: () => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  store,
  dashboard,
  products,
  loading,
  onNavigate,
  onExportPdf,
  onExportExcel,
}) => {
  if (loading || !dashboard) {
    return (
      <div className="space-y-6">
        <div className="h-9 w-72 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-28 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          <div className="h-72 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
          <div className="h-72 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
        </div>
      </div>
    );
  }

  const { kpis, monthlySeries, cmvMonthlySeries, byCategory, top12mRisers, insights, latestMonth } =
    dashboard;
  const hasCmvData = (cmvMonthlySeries[cmvMonthlySeries.length - 1]?.cmvCount ?? 0) > 0;

  return (
    <div className="space-y-7">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <Building2 className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {store?.name || 'Loja Matriz'}
            </span>
            {store && (
              <>
                <span>·</span>
                <span>{STORE_TYPE_LABELS[store.type]}</span>
                <span>·</span>
                <span className="font-mono">{store.code}</span>
              </>
            )}
            <span>·</span>
            <span>Competência {formatMonthShort(latestMonth)}</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Visão Geral — Custos, Inflação e CMV
          </h1>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onExportExcel}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            Exportar Excel
          </button>
          <button
            type="button"
            onClick={onExportPdf}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800 whitespace-nowrap"
          >
            <FileText className="w-4 h-4" />
            Relatório PDF
          </button>
        </div>
      </div>

      {/* Executive KPI Strip (5 core metrics covering Costs + CMV + Margin + Insights) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Variação mensal vs. mês anterior
          </p>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span
              className={`text-2xl font-bold font-mono tabular-nums ${
                kpis.momInflationPct > 2.5
                  ? 'text-red-700 dark:text-red-400'
                  : kpis.momInflationPct < 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {formatPercentSigned(kpis.momInflationPct)}
            </span>
            {kpis.momInflationPct >= 0 ? (
              <TrendingUp className="w-4 h-4 text-red-600 dark:text-red-400" />
            ) : (
              <TrendingDown className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            )}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            Acumulado desde o mês-base:{' '}
            <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
              {formatPercentSigned(kpis.trailing12mInflationPct)}
            </span>
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            CMV Médio do Cardápio
          </p>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {hasCmvData ? `${kpis.avgCmvPct.toFixed(1).replace('.', ',')}%` : '—'}
            </span>
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            {kpis.pricedProductsCount} cotados de {products.length} no cardápio
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Margem calculada média
          </p>
          <div className="mt-2 flex items-baseline gap-2">
            <span
              className={`text-2xl font-bold font-mono tabular-nums ${
                kpis.productsBelowMargin > 0
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {hasCmvData ? `${kpis.avgMarginPct.toFixed(1).replace('.', ',')}%` : '—'}
            </span>
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            {!hasCmvData
              ? 'Cadastre custo e preço para calcular'
              : kpis.productsBelowMargin > 0
              ? `${kpis.productsBelowMargin} abaixo da meta`
              : 'Todos dentro da meta'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Insumos cotados
          </p>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {kpis.trackedIngredients - kpis.unpricedIngredients}
            </span>
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            de {kpis.trackedIngredients} ingredientes monitorados
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Insumos Acima do Limite
          </p>
          <div className="mt-2 flex items-baseline gap-2">
            <span
              className={`text-2xl font-bold font-mono tabular-nums ${
                kpis.outlierIngredientsCount > 0
                  ? 'text-red-700 dark:text-red-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {kpis.outlierIngredientsCount}
            </span>
            <span className="text-xs text-slate-400 font-mono">/ {kpis.trackedIngredients}</span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('insights')}
            className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
          >
            Ver insights
            <ArrowUpRight className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Dual Chart Row: Ingredient Price Change + CMV vs Margin */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-start justify-between gap-3 mb-5">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Aumento médio dos preços dos insumos (%)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                0% = mês-base ({monthlySeries[0]?.label || '—'}); cada insumo tem o mesmo peso na média
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('cost-charts')}
              className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0"
            >
              <BarChart3 className="w-3.5 h-3.5" />
              Gráficos de Custos
            </button>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={monthlySeries} margin={{ top: 6, right: 12, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="ovCostGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#047857" stopOpacity={0.22} />
                    <stop offset="95%" stopColor="#047857" stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.22} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis
                  domain={['auto', 'auto']}
                  tickFormatter={(value) => `${value}%`}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                />
                <ReferenceLine y={0} stroke="#64748b" strokeDasharray="4 4" strokeOpacity={0.5} />
                <Tooltip
                  contentStyle={{
                    borderRadius: '0.5rem',
                    border: '1px solid #cbd5e1',
                    fontSize: '12px',
                    backgroundColor: '#ffffff',
                    color: '#0f172a',
                  }}
                  formatter={(value: unknown) => [`${Number(value).toFixed(2)}%`, 'Aumento desde o mês-base']}
                />
                <Area
                  type="monotone"
                  dataKey="accumPct"
                  stroke="#047857"
                  strokeWidth={2.2}
                  fill="url(#ovCostGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-start justify-between gap-3 mb-5">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Trajetória Mensal de CMV (%) vs Margem (%)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Consolidado do CMV nos últimos 12 meses; a margem usa preço cadastrado, não vendas realizadas.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('recipes-charts')}
              className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0"
            >
              <PieChart className="w-3.5 h-3.5" />
              Gráficos de CMV
            </button>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={cmvMonthlySeries} margin={{ top: 6, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.22} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis
                  domain={[0, 100]}
                  tickFormatter={(v) => `${v}%`}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    borderRadius: '0.5rem',
                    border: '1px solid #cbd5e1',
                    fontSize: '12px',
                    backgroundColor: '#ffffff',
                    color: '#0f172a',
                  }}
                  formatter={(value: unknown, name: unknown) => [
                    `${Number(value).toFixed(1).replace('.', ',')}%`,
                    name === 'avgMarginPct' ? 'Margem Média' : 'CMV Médio',
                  ]}
                />
                <Line
                  type="monotone"
                  dataKey="avgMarginPct"
                  stroke="#047857"
                  strokeWidth={2.2}
                  dot={{ r: 2.5 }}
                />
                <Line
                  type="monotone"
                  dataKey="avgCmvPct"
                  stroke="#d97706"
                  strokeWidth={2.2}
                  dot={{ r: 2.5 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Automatic Data Insights Strip */}
      {insights.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Insights Automáticos da Operação
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('insights')}
              className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
            >
              Painel completo de Insights
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {insights.slice(0, 3).map((ins) => (
              <div
                key={ins.id}
                className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 p-4"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[11px] font-semibold uppercase tracking-wide ${
                        ins.severity === 'critico'
                          ? 'text-red-700 dark:text-red-400'
                          : ins.severity === 'atencao'
                            ? 'text-amber-700 dark:text-amber-400'
                            : ins.severity === 'positivo'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {ins.severity === 'critico'
                        ? 'Atenção crítica'
                        : ins.severity === 'atencao'
                          ? 'Pressão de custo'
                          : ins.severity === 'positivo'
                            ? 'Alívio de custo'
                            : 'Informativo'}
                    </span>
                    <span className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {ins.metricLabel}
                    </span>
                  </div>
                  <h3 className="mt-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {ins.title}
                  </h3>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {ins.detail}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate(ins.targetTab)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline self-start"
                >
                  Explorar dados
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Bottom Data Tables: Categories + Top 12M Risers + Product CMV Snapshot */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Variação por Categoria
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('spreadsheet')}
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
            >
              Abrir planilha
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500">
                  <th className="py-2 pr-2">Categoria</th>
                  <th className="py-2 px-2 text-right">Itens</th>
                  <th className="py-2 px-2 text-right">Mês</th>
                  <th className="py-2 pl-2 text-right">12M</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {byCategory.map((cat) => (
                  <tr key={cat.id}>
                    <td className="py-2 pr-2 font-medium text-slate-800 dark:text-slate-200">
                      {cat.name}
                    </td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-500">
                      {cat.ingredientCount}
                    </td>
                    <td
                      className={`py-2 px-2 text-right font-mono tabular-nums font-medium ${
                        cat.avgMomPct > cat.thresholdPct
                          ? 'text-red-700 dark:text-red-400'
                          : cat.avgMomPct < 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {formatPercentSigned(cat.avgMomPct)}
                    </td>
                    <td className="py-2 pl-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {formatPercentSigned(cat.avg12mPct)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="xl:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Maiores Altas (12 Meses)
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('cost-charts')}
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
            >
              Comparar
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500">
                  <th className="py-2 pr-2">Ingrediente</th>
                  <th className="py-2 px-2 text-right">Atual</th>
                  <th className="py-2 pl-2 text-right">12M</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {top12mRisers.slice(0, 7).map((item) => (
                  <tr key={item.id}>
                    <td className="py-2 pr-2">
                      <div className="font-medium text-slate-900 dark:text-slate-100 truncate max-w-[165px]">
                        {item.name}
                      </div>
                      <div className="text-[11px] text-slate-500">{item.category_name}</div>
                    </td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {item.currentPrice !== null ? formatCurrencyBRL(item.currentPrice) : '—'}
                    </td>
                    <td className="py-2 pl-2 text-right font-mono tabular-nums font-semibold text-red-700 dark:text-red-400 whitespace-nowrap">
                      {formatPercentSigned(item.trailing12mPct)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="xl:col-span-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Margem dos Produtos
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('recipes')}
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
            >
              Projeção CMV
            </button>
          </div>
          {products.filter((p) => p.hasPrice).length === 0 ? (
            <p className="text-xs text-slate-500 py-6">
              Nenhum produto com preço de venda cotado nesta loja ainda.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {products
                .filter((p) => p.hasPrice)
                .slice(0, 6)
                .map((p) => (
                  <div key={p.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {p.name}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">
                        CMV {p.cmvPct.toFixed(1).replace('.', ',')}% · Venda {formatCurrencyBRL(p.selling_price)}
                      </div>
                    </div>
                    <span
                      className={`font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
                        p.belowTarget
                          ? 'text-red-700 dark:text-red-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {p.grossMarginPct.toFixed(1).replace('.', ',')}%
                    </span>
                  </div>
                ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
