import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Search,
  Plus,
  FileSpreadsheet,
  FileText,
  Trash2,
  Check,
  X,
  AlertTriangle,
  Layers,
} from 'lucide-react';
import { apiFetch, formatCurrencyBRL, formatMonthShort, formatPercentSigned } from '../lib/api';
import { ConfirmDialog } from '../components/ConfirmDialog';
import type { AuthUser, CategoryRow, IngredientMatrixRow } from '../types';

interface SpreadsheetViewProps {
  user: AuthUser;
  onDataMutated: () => void;
  onExportPdf: (months: string[], rows: IngredientMatrixRow[]) => void;
  onExportExcel: (months: string[], rows: IngredientMatrixRow[]) => void;
  onNotify: (msg: string, tone?: 'info' | 'warn' | 'error') => void;
}

export const SpreadsheetView: React.FC<SpreadsheetViewProps> = ({
  user,
  onDataMutated,
  onExportPdf,
  onExportExcel,
  onNotify,
}) => {
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState<string>('');
  const [startMonth, setStartMonth] = useState('2025-12');
  const [endMonth, setEndMonth] = useState('2026-11');
  const [groupByCategory, setGroupByCategory] = useState(true);

  const [months, setMonths] = useState<string[]>([]);
  const [allMonths, setAllMonths] = useState<string[]>([]);
  const [rows, setRows] = useState<IngredientMatrixRow[]>([]);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [loading, setLoading] = useState(true);

  // Inline cell editing
  const [editingCell, setEditingCell] = useState<{ ingId: number; ym: string } | null>(null);
  const [editValue, setEditValue] = useState('');
  const [savingCell, setSavingCell] = useState(false);

  // Modals
  const [showNewIng, setShowNewIng] = useState(false);
  const [newIng, setNewIng] = useState({
    sku: '',
    name: '',
    categoryId: '',
    unit: 'kg',
    supplier: '',
    packageSize: '1',
    alertThresholdPct: '5',
    initialPrice: '',
  });
  const [deleteTarget, setDeleteTarget] = useState<IngredientMatrixRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadMatrix = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (categoryId) qs.set('categoryId', categoryId);
      if (startMonth) qs.set('startMonth', startMonth);
      if (endMonth) qs.set('endMonth', endMonth);
      const data = await apiFetch<{
        months: string[];
        allMonths: string[];
        rows: IngredientMatrixRow[];
        categories: CategoryRow[];
      }>(`/api/ingredients?${qs.toString()}`);
      setMonths(data.months);
      setAllMonths(data.allMonths);
      setRows(data.rows);
      setCategories(data.categories);
      if (!newIng.categoryId && data.categories.length > 0) {
        setNewIng((prev) => ({ ...prev, categoryId: String(data.categories[0].id) }));
      }
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [search, categoryId, startMonth, endMonth]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadMatrix();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadMatrix]);

  const startEdit = (ingId: number, ym: string, currentVal?: number) => {
    setEditingCell({ ingId, ym });
    setEditValue(currentVal !== undefined ? String(currentVal) : '');
  };

  const commitEdit = async () => {
    if (!editingCell) return;
    const numeric = Number(editValue.replace(',', '.'));
    if (!(numeric > 0)) {
      onNotify('Informe um valor monetário positivo.', 'error');
      return;
    }
    setSavingCell(true);
    try {
      const resp = await apiFetch<{ alertTriggered: boolean; variationPct: number | null }>(
        '/api/quotations',
        {
          method: 'POST',
          body: JSON.stringify({
            ingredientId: editingCell.ingId,
            yearMonth: editingCell.ym,
            unitPrice: numeric,
          }),
        },
      );
      setEditingCell(null);
      await loadMatrix();
      onDataMutated();
      if (resp.alertTriggered && resp.variationPct !== null) {
        onNotify(
          `Cotação gravada. Alerta automático disparado: variação de ${formatPercentSigned(resp.variationPct)} acima da margem!`,
          'warn',
        );
      } else {
        onNotify('Cotação mensal atualizada em transação ACID.', 'info');
      }
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSavingCell(false);
    }
  };

  const handleCreateIngredient = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/ingredients', {
        method: 'POST',
        body: JSON.stringify({
          sku: newIng.sku || undefined,
          name: newIng.name,
          categoryId: Number(newIng.categoryId),
          unit: newIng.unit,
          supplier: newIng.supplier || 'Fornecedor Oficial',
          packageSize: Number(newIng.packageSize) || 1,
          alertThresholdPct: Number(newIng.alertThresholdPct) || 5,
          initialPrice: Number(newIng.initialPrice.replace(',', '.')),
          yearMonth: endMonth || '2026-11',
        }),
      });
      setShowNewIng(false);
      setNewIng({
        sku: '',
        name: '',
        categoryId: categories[0] ? String(categories[0].id) : '',
        unit: 'kg',
        supplier: '',
        packageSize: '1',
        alertThresholdPct: '5',
        initialPrice: '',
      });
      await loadMatrix();
      onDataMutated();
      onNotify('Ingrediente oficial cadastrado no SQLite.', 'info');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiFetch(`/api/ingredients/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await loadMatrix();
      onDataMutated();
      onNotify(`Ingrediente "${deleteTarget.name}" removido com auditoria registrada.`, 'info');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setDeleting(false);
    }
  };

  // Display up to 6 most recent selected months in main grid + full export
  const visibleColumns = months.slice(-6);
  const totalCols = visibleColumns.length + 6;

  // Group rows by category preserving exact backend sort_order
  const groupedRows = useMemo(() => {
    const groups: Array<{ categoryId: number; categoryName: string; items: IngredientMatrixRow[] }> = [];
    const map = new Map<number, { categoryId: number; categoryName: string; items: IngredientMatrixRow[] }>();
    for (const row of rows) {
      let group = map.get(row.category_id);
      if (!group) {
        group = { categoryId: row.category_id, categoryName: row.category_name, items: [] };
        map.set(row.category_id, group);
        groups.push(group);
      }
      group.items.push(row);
    }
    return groups;
  }, [rows]);

  const unpricedCount = useMemo(
    () => rows.filter((r) => r.status === 'sem_cotacao').length,
    [rows],
  );

  const renderIngredientRow = (row: IngredientMatrixRow) => (
    <tr key={row.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
      <td className="py-2.5 pl-5 pr-3">
        <div className="font-medium text-slate-900 dark:text-slate-100">{row.name}</div>
        <div className="text-[11px] text-slate-500 dark:text-slate-400">
          {row.sku} · {!groupByCategory ? `${row.category_name} · ` : ''}Teto {row.alert_threshold_pct.toFixed(1)}%
        </div>
      </td>
      <td className="py-2.5 px-2.5 font-mono text-slate-500 dark:text-slate-400">
        {row.unit}
      </td>
      <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
        {row.base_cost !== null ? (
          formatCurrencyBRL(row.base_cost)
        ) : (
          <span className="text-slate-400 dark:text-slate-500 font-normal">—</span>
        )}
      </td>
      {visibleColumns.map((ym) => {
        const isEditing = editingCell?.ingId === row.id && editingCell?.ym === ym;
        const price = row.prices[ym];
        return (
          <td key={ym} className="py-2 px-2 text-right font-mono tabular-nums">
            {isEditing ? (
              <div className="inline-flex items-center gap-1 justify-end">
                <input
                  type="text"
                  autoFocus
                  value={editValue}
                  onChange={(e) => setEditValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void commitEdit();
                    if (e.key === 'Escape') setEditingCell(null);
                  }}
                  className="w-20 rounded border border-emerald-600 bg-white dark:bg-slate-950 px-1.5 py-1 text-right text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={savingCell}
                  onClick={() => void commitEdit()}
                  aria-label="Salvar preço"
                  className="p-1 text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950 rounded"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setEditingCell(null)}
                  aria-label="Cancelar edição"
                  className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => startEdit(row.id, ym, price)}
                title={
                  price !== undefined
                    ? 'Clique para editar cotação mensal'
                    : 'Clique para lançar a primeira cotação e definir o Custo Base'
                }
                className={`rounded px-1.5 py-1 text-right hover:bg-emerald-50 dark:hover:bg-emerald-950/50 transition-colors ${
                  price !== undefined
                    ? 'text-slate-800 dark:text-slate-200'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                {price !== undefined ? formatCurrencyBRL(price) : '—'}
              </button>
            )}
          </td>
        );
      })}
      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
        {row.status === 'sem_cotacao' ? (
          <span className="font-sans text-[11px] text-slate-400 dark:text-slate-500">
            Sem cotação
          </span>
        ) : (
          <span
            className={`inline-flex items-center gap-1 font-medium ${
              row.status === 'critico' || row.status === 'atencao'
                ? 'text-red-700 dark:text-red-400'
                : row.status === 'queda'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-700 dark:text-slate-300'
            }`}
          >
            {(row.status === 'critico' || row.status === 'atencao') && (
              <AlertTriangle className="w-3 h-3" />
            )}
            {formatPercentSigned(row.momPct)}
          </span>
        )}
      </td>
      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
        {row.status === 'sem_cotacao' ? (
          <span className="text-slate-400 dark:text-slate-500">—</span>
        ) : (
          <span
            className={
              row.trailing12mPct > 10
                ? 'font-semibold text-red-700 dark:text-red-400'
                : row.trailing12mPct < 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-700 dark:text-slate-300'
            }
          >
            {formatPercentSigned(row.trailing12mPct)}
          </span>
        )}
      </td>
      <td className="py-2.5 pl-2 pr-5 text-right">
        {user.role === 'admin' ? (
          <button
            type="button"
            onClick={() => setDeleteTarget(row)}
            title="Excluir ingrediente (Admin)"
            className="p-1.5 rounded text-slate-400 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/50 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        ) : (
          <span className="text-[11px] text-slate-400">Edição</span>
        )}
      </td>
    </tr>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Planilha Editável · Clique em qualquer cotação para ajustar o valor em tempo real
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Planilha de Custos e Cotações Mensais
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onExportExcel(months, rows)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            Excel (.xlsx)
          </button>
          <button
            type="button"
            onClick={() => onExportPdf(months, rows)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <FileText className="w-4 h-4 text-slate-600 dark:text-slate-300" />
            PDF Comparativo
          </button>
          <button
            type="button"
            onClick={() => setShowNewIng(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Novo Ingrediente
          </button>
        </div>
      </div>

      {/* Quick Search & Category / Date Filters */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-4 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Busca rápida por nome, SKU ou fornecedor..."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
            />
          </div>
          <div className="md:col-span-3">
            <select
              aria-label="Filtrar por categoria"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
            >
              <option value="">Todas as categorias ({categories.length})</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-5 flex items-center gap-2">
            <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">Período:</span>
            <select
              aria-label="Mês inicial"
              value={startMonth}
              onChange={(e) => setStartMonth(e.target.value)}
              className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
            >
              {(allMonths.length > 0 ? allMonths : ['2025-12']).map((m) => (
                <option key={m} value={m}>
                  {formatMonthShort(m)}
                </option>
              ))}
            </select>
            <span className="text-xs text-slate-400">até</span>
            <select
              aria-label="Mês final"
              value={endMonth}
              onChange={(e) => setEndMonth(e.target.value)}
              className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
            >
              {(allMonths.length > 0 ? allMonths : ['2026-11']).map((m) => (
                <option key={m} value={m}>
                  {formatMonthShort(m)}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* High-Density Editable Cost Spreadsheet */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
          <span>
            Exibindo <strong className="text-slate-800 dark:text-slate-200">{rows.length}</strong> ingredientes em{' '}
            <strong className="text-slate-800 dark:text-slate-200">{groupedRows.length}</strong> categorias
            {unpricedCount > 0 ? ` · ${unpricedCount} aguardando cotação` : ''} · Últimos {visibleColumns.length} meses
            no grid ({months.length} no Excel)
          </span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setGroupByCategory((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                groupByCategory
                  ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Agrupar por categoria
            </button>
            <span className="hidden md:inline font-mono">NUMERIC(12,4) · BRL</span>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 pl-5 pr-3 min-w-[220px]">Ingrediente Oficial</th>
                <th className="py-3 px-2.5">Un.</th>
                <th className="py-3 px-2.5 text-right whitespace-nowrap">Custo Base (R$)</th>
                {visibleColumns.map((ym) => (
                  <th key={ym} className="py-3 px-2.5 text-right font-mono whitespace-nowrap">
                    {formatMonthShort(ym)}
                  </th>
                ))}
                <th className="py-3 px-3 text-right whitespace-nowrap">Var. Mês</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Acum. Período</th>
                <th className="py-3 pl-2 pr-5 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
              {loading ? (
                [0, 1, 2, 3, 4].map((idx) => (
                  <tr key={idx}>
                    <td colSpan={totalCols} className="py-3.5 px-5">
                      <div className="h-5 rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={totalCols} className="py-12 text-center text-slate-500">
                    Nenhum ingrediente corresponde aos filtros aplicados.
                  </td>
                </tr>
              ) : groupByCategory ? (
                groupedRows.map((group) => {
                  const groupUnpriced = group.items.filter((i) => i.status === 'sem_cotacao').length;
                  return (
                    <React.Fragment key={group.categoryId}>
                      <tr className="bg-slate-100/80 dark:bg-slate-800/70 border-y border-slate-200/80 dark:border-slate-700/70">
                        <td
                          colSpan={totalCols}
                          className="py-2 px-5 text-xs font-semibold text-slate-900 dark:text-slate-100"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span>{group.categoryName}</span>
                            <span className="font-mono text-[11px] font-normal text-slate-500 dark:text-slate-400">
                              {group.items.length} {group.items.length === 1 ? 'item' : 'itens'}
                              {groupUnpriced > 0 ? ` · ${groupUnpriced} sem cotação` : ''}
                            </span>
                          </div>
                        </td>
                      </tr>
                      {group.items.map(renderIngredientRow)}
                    </React.Fragment>
                  );
                })
              ) : (
                rows.map(renderIngredientRow)
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal: New Ingredient */}
      {showNewIng && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Cadastrar Ingrediente Oficial
              </h2>
              <button
                type="button"
                onClick={() => setShowNewIng(false)}
                className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateIngredient} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Nome do Ingrediente
                  </label>
                  <input
                    type="text"
                    required
                    value={newIng.name}
                    onChange={(e) => setNewIng({ ...newIng, name: e.target.value })}
                    placeholder="Ex: Farinha de Amêndoas"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    SKU (opcional)
                  </label>
                  <input
                    type="text"
                    value={newIng.sku}
                    onChange={(e) => setNewIng({ ...newIng, sku: e.target.value })}
                    placeholder="ING-115"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Categoria
                  </label>
                  <select
                    required
                    value={newIng.categoryId}
                    onChange={(e) => setNewIng({ ...newIng, categoryId: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Fornecedor Oficial
                  </label>
                  <input
                    type="text"
                    value={newIng.supplier}
                    onChange={(e) => setNewIng({ ...newIng, supplier: e.target.value })}
                    placeholder="Ex: Atacado Sul"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Unidade
                  </label>
                  <select
                    value={newIng.unit}
                    onChange={(e) => setNewIng({ ...newIng, unit: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                  >
                    <option value="kg">kg</option>
                    <option value="L">L</option>
                    <option value="ml">ml</option>
                    <option value="dz">dz</option>
                    <option value="un">un</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Custo Base (R$)
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    min="0.0001"
                    required
                    value={newIng.initialPrice}
                    onChange={(e) => setNewIng({ ...newIng, initialPrice: e.target.value })}
                    placeholder="24.90"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Margem Alerta (%)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    required
                    value={newIng.alertThresholdPct}
                    onChange={(e) => setNewIng({ ...newIng, alertThresholdPct: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setShowNewIng(false)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-800"
                >
                  Salvar Ingrediente
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Excluir ingrediente oficial?"
        description={`A remoção de "${deleteTarget?.name || ''}" eliminará todas as suas cotações históricas nas partições SQLite e será registrada no log de auditoria.`}
        confirmLabel="Excluir definitivamente"
        danger
        loading={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
