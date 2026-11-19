import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  Legend,
} from 'recharts';
import { ArrowRight } from 'lucide-react';
import { formatCurrencyBRL, formatMonthShort } from '../lib/api';
import { MENU_CATEGORY_NAMES } from '../lib/menuCatalog';
import type {
  ActiveTab,
  CmvMonthlySeriesPoint,
  ProductDetail,
  StoreDoc,
} from '../types';

interface RecipesChartsViewProps {
  store: StoreDoc | null;
  months: string[];
  products: ProductDetail[];
  cmvMonthlySeries: CmvMonthlySeriesPoint[];
  loading: boolean;
  onNavigate: (tab: ActiveTab) => void;
}

export const RecipesChartsView: React.FC<RecipesChartsViewProps> = ({
  store,
  months,
  products,
  cmvMonthlySeries,
  loading,
  onNavigate,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedProductId, setSelectedProductId] = useState<string>('all');

  const categoryProducts = useMemo(() => {
    if (selectedCategory === 'all') return products;
    return products.filter((p) => p.category === selectedCategory);
  }, [products, selectedCategory]);

  const pricedCategoryProducts = useMemo(
    () => categoryProducts.filter((p) => p.hasPrice),
    [categoryProducts],
  );

  const selectedProduct = useMemo(
    () => categoryProducts.find((p) => p.id === selectedProductId) || null,
    [categoryProducts, selectedProductId],
  );

  const activeSeries = useMemo(() => {
    if (selectedProduct) {
      return months.map((ym) => {
        const cell = selectedProduct.monthly[ym];
        const cost = cell?.effectiveCost ?? 0;
        const price = cell?.sellingPrice ?? selectedProduct.selling_price;
        const vol = selectedProduct.monthly_volume;
        return {
          label: formatMonthShort(ym),
          cost,
          price,
          cmvPct: cell?.cmvPct ?? 0,
          marginPct: cell?.marginPct ?? 0,
          revenue: Number((price * vol).toFixed(2)),
          totalCmv: Number((cost * vol).toFixed(2)),
          profit: Number(((price - cost) * vol).toFixed(2)),
        };
      });
    }

    if (selectedCategory === 'all') {
      return cmvMonthlySeries.map((pt) => ({
        label: pt.label,
        cost: pt.avgCost,
        price: pt.avgSellingPrice,
        cmvPct: pt.avgCmvPct,
        marginPct: pt.avgMarginPct,
        revenue: pt.totalRevenue,
        totalCmv: pt.totalCmv,
        profit: pt.grossProfit,
      }));
    }

    // Category-scoped monthly average across priced items
    return months.map((ym) => {
      let sumCost = 0;
      let sumPrice = 0;
      let sumCmv = 0;
      let sumMargin = 0;
      let rev = 0;
      let cmvTot = 0;
      let count = 0;

      for (const p of categoryProducts) {
        const cell = p.monthly[ym];
        if (!cell || !cell.hasPrice) continue;
        count++;
        sumCost += cell.effectiveCost;
        sumPrice += cell.sellingPrice;
        sumCmv += cell.cmvPct;
        sumMargin += cell.marginPct;
        rev += cell.sellingPrice * p.monthly_volume;
        cmvTot += cell.effectiveCost * p.monthly_volume;
      }

      if (count === 0) {
        return {
          label: formatMonthShort(ym),
          cost: 0,
          price: 0,
          cmvPct: 0,
          marginPct: 0,
          revenue: 0,
          totalCmv: 0,
          profit: 0,
        };
      }

      return {
        label: formatMonthShort(ym),
        cost: Number((sumCost / count).toFixed(2)),
        price: Number((sumPrice / count).toFixed(2)),
        cmvPct: Number((sumCmv / count).toFixed(2)),
        marginPct: Number((sumMargin / count).toFixed(2)),
        revenue: Number(rev.toFixed(2)),
        totalCmv: Number(cmvTot.toFixed(2)),
        profit: Number((rev - cmvTot).toFixed(2)),
      };
    });
  }, [selectedProduct, selectedCategory, categoryProducts, cmvMonthlySeries, months]);

  const marginComparisonData = useMemo(
    () =>
      pricedCategoryProducts.slice(0, 18).map((p) => ({
        name: p.name.length > 20 ? `${p.name.slice(0, 18)}…` : p.name,
        fullName: p.name,
        marginPct: p.grossMarginPct,
        targetPct: p.target_margin_pct,
        cmvPct: p.cmvPct,
      })),
    [pricedCategoryProducts],
  );

  const latestPoint = activeSeries[activeSeries.length - 1];

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-8 w-64 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
        <div className="h-80 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-7">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {store?.name || 'Loja'} · Curvas mensais da projeção de Receitas, Custo, Preço de Venda e CMV ({pricedCategoryProducts.length} cotados de {categoryProducts.length})
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Gráficos de Receitas &amp; CMV
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            aria-label="Filtrar por categoria do cardápio"
            value={selectedCategory}
            onChange={(e) => {
              setSelectedCategory(e.target.value);
              setSelectedProductId('all');
            }}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 focus:border-emerald-600 focus:outline-none"
          >
            <option value="all">Todas as Abas ({products.length})</option>
            {MENU_CATEGORY_NAMES.map((cat) => {
              const cnt = products.filter((p) => p.category === cat).length;
              return (
                <option key={cat} value={cat}>
                  {cat} ({cnt})
                </option>
              );
            })}
          </select>
          <select
            aria-label="Selecionar produto para análise"
            value={selectedProductId}
            onChange={(e) => setSelectedProductId(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 focus:border-emerald-600 focus:outline-none max-w-[260px]"
          >
            <option value="all">
              Consolidado — {selectedCategory === 'all' ? 'Cardápio Cotado' : selectedCategory} ({pricedCategoryProducts.length})
            </option>
            {categoryProducts.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} {p.hasPrice ? '' : '(sem preço)'}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => onNavigate('recipes')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            Editar Projeção CMV
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {pricedCategoryProducts.length === 0 && !selectedProduct ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center space-y-2">
          <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
            Nenhum item com preço de venda lançado em{' '}
            <strong>{selectedCategory === 'all' ? 'toda a loja' : selectedCategory}</strong> ainda.
          </p>
          <p className="text-xs text-slate-500">
            Clique em <strong>Editar Projeção CMV</strong> para preencher custo e preço de venda nesta aba e liberar os gráficos automaticamente.
          </p>
        </div>
      ) : (
        <>
          {/* Focused KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {selectedProduct ? 'Custo Atual (un)' : 'Custo Médio (un)'}
              </p>
              <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {formatCurrencyBRL(latestPoint?.cost ?? 0)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {selectedProduct ? 'Preço de Venda (un)' : 'Preço Médio (un)'}
              </p>
              <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {formatCurrencyBRL(latestPoint?.price ?? 0)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">CMV Atual (%)</p>
              <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
                {(latestPoint?.cmvPct ?? 0).toFixed(1).replace('.', ',')}%
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Margem Bruta Atual (%)
              </p>
              <p
                className={`mt-1.5 text-2xl font-bold font-mono tabular-nums ${
                  selectedProduct && selectedProduct.belowTarget
                    ? 'text-red-700 dark:text-red-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {(latestPoint?.marginPct ?? 0).toFixed(1).replace('.', ',')}%
              </p>
            </div>
          </div>

          {/* Row 1: Monthly Cost vs Selling Price + Monthly CMV% vs Margin% */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
              <div className="mb-4">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Custo Efetivo vs Preço de Venda (Mês a Mês)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {selectedProduct ? selectedProduct.name : 'Média unitária do cardápio'} — valores em R$
                </p>
              </div>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={activeSeries} margin={{ top: 8, right: 12, left: -6, bottom: 0 }}>
                    <defs>
                      <linearGradient id="priceGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#047857" stopOpacity={0.2} />
                        <stop offset="95%" stopColor="#047857" stopOpacity={0.01} />
                      </linearGradient>
                      <linearGradient id="costGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#dc2626" stopOpacity={0.18} />
                        <stop offset="95%" stopColor="#dc2626" stopOpacity={0.01} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.22} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis
                      tickFormatter={(v) => `R$${v}`}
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
                      formatter={(value: unknown, key: unknown) => [
                        formatCurrencyBRL(Number(value)),
                        key === 'price' ? 'Preço de Venda' : 'Custo do Mês',
                      ]}
                    />
                    <Legend
                      formatter={(v) => (v === 'price' ? 'Preço de Venda' : 'Custo Efetivo')}
                      wrapperStyle={{ fontSize: '11px' }}
                    />
                    <Area
                      type="monotone"
                      dataKey="price"
                      stroke="#047857"
                      strokeWidth={2.2}
                      fill="url(#priceGrad)"
                    />
                    <Area
                      type="monotone"
                      dataKey="cost"
                      stroke="#dc2626"
                      strokeWidth={2.2}
                      fill="url(#costGrad)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
              <div className="mb-4">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Evolução Percentual — CMV (%) vs Margem (%)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {selectedProduct
                    ? `Linha tracejada indica meta de margem (${selectedProduct.target_margin_pct.toFixed(0)}%)`
                    : 'Tendência percentual consolidada do cardápio'}
                </p>
              </div>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={activeSeries} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.22} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis
                      domain={[0, 100]}
                      tickFormatter={(v) => `${v}%`}
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    {selectedProduct && (
                      <ReferenceLine
                        y={selectedProduct.target_margin_pct}
                        stroke="#047857"
                        strokeDasharray="4 4"
                        strokeOpacity={0.6}
                      />
                    )}
                    <Tooltip
                      contentStyle={{
                        borderRadius: '0.5rem',
                        border: '1px solid #cbd5e1',
                        fontSize: '12px',
                        backgroundColor: '#ffffff',
                        color: '#0f172a',
                      }}
                      formatter={(value: unknown, key: unknown) => [
                        `${Number(value).toFixed(1).replace('.', ',')}%`,
                        key === 'marginPct' ? 'Margem Bruta' : 'CMV',
                      ]}
                    />
                    <Legend
                      formatter={(v) => (v === 'marginPct' ? 'Margem Bruta (%)' : 'CMV (%)')}
                      wrapperStyle={{ fontSize: '11px' }}
                    />
                    <Line
                      type="monotone"
                      dataKey="marginPct"
                      stroke="#047857"
                      strokeWidth={2.4}
                      dot={{ r: 3 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="cmvPct"
                      stroke="#d97706"
                      strokeWidth={2.4}
                      dot={{ r: 3 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Row 2: Margin vs Target across Products + Monthly Gross Profit R$ */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
              <div className="mb-4">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Margem Atual vs Meta por Produto (%)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Comparativo direto da rentabilidade de todos os itens na competência mais recente
                </p>
              </div>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={marginComparisonData} margin={{ top: 8, right: 12, left: -12, bottom: 26 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.22} />
                    <XAxis
                      dataKey="name"
                      angle={-22}
                      textAnchor="end"
                      interval={0}
                      tick={{ fontSize: 10, fill: '#64748b' }}
                      axisLine={false}
                      tickLine={false}
                    />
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
                      formatter={(value: unknown, key: unknown) => [
                        `${Number(value).toFixed(1).replace('.', ',')}%`,
                        key === 'marginPct' ? 'Margem Atual' : 'Meta Definida',
                      ]}
                    />
                    <Legend
                      formatter={(v) => (v === 'marginPct' ? 'Margem Atual (%)' : 'Meta (%)')}
                      wrapperStyle={{ fontSize: '11px' }}
                    />
                    <Bar dataKey="marginPct" fill="#047857" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="targetPct" fill="#94a3b8" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
              <div className="mb-4">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Projeção Mensal — Lucro Bruto vs CMV Total (R$)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Estimativa baseada no volume mensal cadastrado ({selectedProduct ? selectedProduct.name : 'todos os produtos'})
                </p>
              </div>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={activeSeries} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.22} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis
                      tickFormatter={(v) => `R$${(Number(v) / 1000).toFixed(0)}k`}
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
                      formatter={(value: unknown, key: unknown) => [
                        formatCurrencyBRL(Number(value)),
                        key === 'profit' ? 'Lucro Bruto' : 'CMV Total',
                      ]}
                    />
                    <Legend
                      formatter={(v) => (v === 'profit' ? 'Lucro Bruto (R$)' : 'CMV Total (R$)')}
                      wrapperStyle={{ fontSize: '11px' }}
                    />
                    <Bar dataKey="profit" stackId="rev" fill="#047857" radius={[0, 0, 0, 0]} />
                    <Bar dataKey="totalCmv" stackId="rev" fill="#d97706" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
