import React, { useState, useEffect, useCallback } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { ChevronDown, ChevronRight, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { apiFetch, formatCurrencyBRL, formatPercentSigned } from '../lib/api';
import type { ProductDetail, RecipeDetail } from '../types';

interface RecipesCmvViewProps {
  onDataMutated: () => void;
  onNotify: (msg: string, tone?: 'info' | 'warn' | 'error') => void;
}

export const RecipesCmvView: React.FC<RecipesCmvViewProps> = ({ onDataMutated, onNotify }) => {
  const [recipes, setRecipes] = useState<RecipeDetail[]>([]);
  const [products, setProducts] = useState<ProductDetail[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedRecipe, setExpandedRecipe] = useState<number | null>(null);
  const [editingProdId, setEditingProdId] = useState<number | null>(null);
  const [priceDraft, setPriceDraft] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ recipes: RecipeDetail[]; products: ProductDetail[] }>(
        '/api/recipes',
      );
      setRecipes(data.recipes);
      setProducts(data.products);
      if (data.recipes.length > 0 && expandedRecipe === null) {
        setExpandedRecipe(data.recipes[0].id);
      }
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSavePrice = async (prodId: number) => {
    const val = Number(priceDraft.replace(',', '.'));
    if (!(val > 0)) {
      onNotify('Preço de venda deve ser positivo.', 'error');
      return;
    }
    try {
      await apiFetch(`/api/products/${prodId}`, {
        method: 'PUT',
        body: JSON.stringify({ sellingPrice: val }),
      });
      setEditingProdId(null);
      await loadData();
      onDataMutated();
      onNotify('Preço de venda recalculado com sucesso.', 'info');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const chartData = products.map((p) => ({
    name: p.name.length > 20 ? `${p.name.slice(0, 18)}…` : p.name,
    'Margem Atual (%)': p.grossMarginPct,
    'Meta (%)': p.target_margin_pct,
  }));

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
        <div className="h-72 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Recálculo Automático · Fichas Técnicas integradas às cotações vigentes do mês atual
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Receitas, Fichas Técnicas e CMV de Produtos
        </h1>
      </div>

      {/* Products Margin Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Rentabilidade e Erosão de Margem por Produto
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Clique no preço de venda para simular e salvar reajustes
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 pl-6 pr-3">Produto</th>
                <th className="py-3 px-3 text-right">Custo Receita</th>
                <th className="py-3 px-3 text-right">Embalagem</th>
                <th className="py-3 px-3 text-right">CMV Total</th>
                <th className="py-3 px-3 text-right">Preço Venda</th>
                <th className="py-3 px-3 text-right">Margem Atual</th>
                <th className="py-3 px-3 text-right">Meta</th>
                <th className="py-3 px-3 text-right">Preço Sugerido</th>
                <th className="py-3 pl-3 pr-6 text-right">Situação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
              {products.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-3 pl-6 pr-3">
                    <div className="font-medium text-slate-900 dark:text-slate-100">{p.name}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      {p.sku} · {p.monthly_volume} un/mês
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {formatCurrencyBRL(p.recipeCost)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {formatCurrencyBRL(p.packaging_cost)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                    {formatCurrencyBRL(p.totalCmv)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">
                    {editingProdId === p.id ? (
                      <div className="inline-flex items-center gap-1 justify-end">
                        <input
                          type="text"
                          autoFocus
                          value={priceDraft}
                          onChange={(e) => setPriceDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleSavePrice(p.id);
                            if (e.key === 'Escape') setEditingProdId(null);
                          }}
                          className="w-20 rounded border border-emerald-600 bg-white dark:bg-slate-950 px-1.5 py-1 text-right text-xs font-mono"
                        />
                        <button
                          type="button"
                          onClick={() => void handleSavePrice(p.id)}
                          className="text-xs font-medium text-emerald-700 dark:text-emerald-400 px-1"
                        >
                          OK
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingProdId(p.id);
                          setPriceDraft(String(p.selling_price));
                        }}
                        className="rounded px-1.5 py-0.5 font-semibold text-slate-900 dark:text-slate-100 hover:bg-emerald-50 dark:hover:bg-emerald-950/50"
                      >
                        {formatCurrencyBRL(p.selling_price)}
                      </button>
                    )}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">
                    <div
                      className={`font-semibold ${
                        p.belowTarget
                          ? 'text-red-700 dark:text-red-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {p.grossMarginPct.toFixed(1).replace('.', ',')}%
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {p.marginDeltaPts > 0 ? '+' : ''}
                      {p.marginDeltaPts.toFixed(1)} pp (12M)
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {p.target_margin_pct.toFixed(0)}%
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                    {formatCurrencyBRL(p.suggestedPrice)}
                  </td>
                  <td className="py-3 pl-3 pr-6 text-right whitespace-nowrap">
                    {p.belowTarget ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700 dark:text-red-400">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Reajustar
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Na meta
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Margin Comparison Chart + Expandable Technical Sheets */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <section className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Margem Atual vs. Meta por Produto
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-5">
            Percentual de margem bruta após inflação dos insumos
          </p>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} layout="vertical" margin={{ top: 4, right: 16, left: 10, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                <XAxis type="number" domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis type="category" dataKey="name" width={115} tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip
                  formatter={(v) => `${Number(v ?? 0).toFixed(1)}%`}
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#1e293b',
                    borderRadius: '8px',
                    color: '#f8fafc',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar dataKey="Margem Atual (%)" fill="#047857" radius={[0, 4, 4, 0]} />
                <Bar dataKey="Meta (%)" fill="#94a3b8" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Fichas Técnicas Detalhadas (Fator de Correção e Mão de Obra)
            </h2>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {recipes.map((r) => {
              const isOpen = expandedRecipe === r.id;
              return (
                <div key={r.id}>
                  <button
                    type="button"
                    onClick={() => setExpandedRecipe(isOpen ? null : r.id)}
                    className="w-full flex items-center justify-between px-6 py-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {isOpen ? (
                        <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {r.name}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {r.category} · Rendimento {r.yield_portions} porções · {r.prep_minutes} min
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0 ml-4">
                      <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {formatCurrencyBRL(r.costPerPortion)} / porção
                      </div>
                      <div className="font-mono text-xs tabular-nums text-red-700 dark:text-red-400">
                        {formatPercentSigned(r.inflation12mPct)} em 12M
                      </div>
                    </div>
                  </button>

                  {isOpen && (
                    <div className="px-6 pb-5 pt-1 bg-slate-50/50 dark:bg-slate-950/30">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                            <th className="py-2">Ingrediente</th>
                            <th className="py-2 text-right">Qtd Líquida</th>
                            <th className="py-2 text-right">Perda (%)</th>
                            <th className="py-2 text-right">Unit. Atual</th>
                            <th className="py-2 text-right">Subtotal</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/60">
                          {r.items.map((it) => (
                            <tr key={it.id}>
                              <td className="py-2 text-slate-800 dark:text-slate-200">
                                {it.ingredient_name}
                              </td>
                              <td className="py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                                {it.quantity} {it.unit}
                              </td>
                              <td className="py-2 text-right font-mono tabular-nums text-slate-500">
                                {it.loss_factor_pct}%
                              </td>
                              <td className="py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                                {formatCurrencyBRL(it.currentUnitPrice)}
                              </td>
                              <td className="py-2 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                                {formatCurrencyBRL(it.currentCost)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="border-t border-slate-300 dark:border-slate-700 font-medium text-slate-900 dark:text-slate-100">
                            <td colSpan={4} className="py-2.5">
                              Insumos ({formatCurrencyBRL(r.ingredientsTotal)}) + Overhead operacional ({formatCurrencyBRL(r.labor_overhead)})
                            </td>
                            <td className="py-2.5 text-right font-mono tabular-nums">
                              {formatCurrencyBRL(r.totalBatchCost)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};
