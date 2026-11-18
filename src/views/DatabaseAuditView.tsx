import React, { useState, useEffect, useCallback } from 'react';
import {
  Database,
  Play,
  Download,
  ShieldCheck,
  Search,
  Trash2,
  Plus,
} from 'lucide-react';
import { apiFetch, formatCurrencyBRL } from '../lib/api';
import { downloadTextFile } from '../lib/exporters';
import { ConfirmDialog } from '../components/ConfirmDialog';
import type {
  AuditLogRow,
  AuthUser,
  CategoryRow,
  RetentionPolicyRow,
  TransactionRow,
} from '../types';

interface DbInspectPayload {
  meta: {
    filePath: string;
    fileSizeBytes: number;
    totalRows: number;
    partitions: { quotations_2025: number; quotations_2026: number };
  };
  foreignKeyErrors: number;
  tables: Array<{ name: string; rowCount: number }>;
  views: string[];
  indexes: Array<{ name: string; tbl_name: string; sql: string }>;
  triggers: Array<{ name: string; tbl_name: string; sql: string }>;
  ddl: string;
}

interface DatabaseAuditViewProps {
  user: AuthUser;
  onNotify: (msg: string, tone?: 'info' | 'warn' | 'error') => void;
}

export const DatabaseAuditView: React.FC<DatabaseAuditViewProps> = ({ user, onNotify }) => {
  const [subTab, setSubTab] = useState<'schema' | 'transactions' | 'audit'>('schema');
  const [inspect, setInspect] = useState<DbInspectPayload | null>(null);
  const [explainPreset, setExplainPreset] = useState('quotations_by_date_category');
  const [explainResult, setExplainResult] = useState<{
    title: string;
    sql: string;
    elapsedMs: number;
    rowCount: number;
    plan: Array<{ detail: string }>;
  } | null>(null);

  // Transactions
  const [transactions, setTransactions] = useState<TransactionRow[]>([]);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [txSearch, setTxSearch] = useState('');
  const [txCategory, setTxCategory] = useState('');
  const [txStart, setTxStart] = useState('2026-09-01');
  const [newTx, setNewTx] = useState({
    transactionDate: new Date().toISOString().slice(0, 10),
    categoryId: '',
    type: 'compra' as 'compra' | 'ajuste' | 'receita',
    quantity: '10',
    unitAmount: '25.50',
    notes: '',
  });

  // Audit & Retention
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [policies, setPolicies] = useState<RetentionPolicyRow[]>([]);
  const [auditTableFilter, setAuditTableFilter] = useState('ALL');
  const [auditSearch, setAuditSearch] = useState('');
  const [confirmRetention, setConfirmRetention] = useState(false);

  const loadSchema = useCallback(async () => {
    try {
      const [dbData, ingData] = await Promise.all([
        apiFetch<DbInspectPayload>('/api/database/inspect'),
        apiFetch<{ categories: CategoryRow[] }>('/api/ingredients'),
      ]);
      setInspect(dbData);
      setCategories(ingData.categories);
      if (ingData.categories.length > 0 && !newTx.categoryId) {
        setNewTx((prev) => ({ ...prev, categoryId: String(ingData.categories[0].id) }));
      }
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  }, []);

  const loadTransactions = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (txSearch) qs.set('search', txSearch);
      if (txCategory) qs.set('categoryId', txCategory);
      if (txStart) qs.set('startDate', txStart);
      const data = await apiFetch<{ transactions: TransactionRow[] }>(`/api/transactions?${qs}`);
      setTransactions(data.transactions);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  }, [txSearch, txCategory, txStart]);

  const loadAudit = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (auditTableFilter !== 'ALL') qs.set('tableName', auditTableFilter);
      if (auditSearch) qs.set('search', auditSearch);
      const data = await apiFetch<{ logs: AuditLogRow[]; policies: RetentionPolicyRow[] }>(
        `/api/audit?${qs}`,
      );
      setAuditLogs(data.logs);
      setPolicies(data.policies);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  }, [auditTableFilter, auditSearch]);

  useEffect(() => {
    void loadSchema();
    void loadTransactions();
    void loadAudit();
  }, [loadSchema, loadTransactions, loadAudit]);

  const runExplain = async () => {
    try {
      const res = await apiFetch<{
        title: string;
        sql: string;
        elapsedMs: number;
        rowCount: number;
        plan: Array<{ detail: string }>;
      }>('/api/database/explain', {
        method: 'POST',
        body: JSON.stringify({ preset: explainPreset }),
      });
      setExplainResult(res);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleAddTx = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          transactionDate: newTx.transactionDate,
          categoryId: Number(newTx.categoryId),
          type: newTx.type,
          quantity: Number(newTx.quantity),
          unitAmount: Number(newTx.unitAmount),
          notes: newTx.notes,
        }),
      });
      setNewTx((p) => ({ ...p, notes: '' }));
      await Promise.all([loadTransactions(), loadAudit(), loadSchema()]);
      onNotify('Transação registrada (CHECK > 0 validado e auditoria disparada via trigger).', 'info');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleRunRetention = async () => {
    try {
      const res = await apiFetch<{ purged: Record<string, number> }>('/api/retention/run', {
        method: 'POST',
      });
      setConfirmRetention(false);
      await loadAudit();
      onNotify(`Política de retenção executada: ${JSON.stringify(res.purged)}`, 'info');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleUpdatePolicyDays = async (policy: RetentionPolicyRow, days: number) => {
    try {
      await apiFetch(`/api/retention/${policy.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          retentionDays: days,
          autoBackupBeforePurge: Boolean(policy.auto_backup_before_purge),
        }),
      });
      await loadAudit();
      onNotify(`Retenção da tabela ${policy.target_table} ajustada para ${days} dias.`, 'info');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            SQLite 3 Local · NUMERIC(12,4) · FOREIGN KEY · CHECK &gt; 0 · Partições Anuais · Triggers ACID
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Banco SQLite, Transações e Auditoria
          </h1>
        </div>
        <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1 self-start">
          {[
            { id: 'schema', label: 'Esquema & Índices' },
            { id: 'transactions', label: 'Transações' },
            { id: 'audit', label: 'Auditoria & Retenção' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id as 'schema' | 'transactions' | 'audit')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                subTab === t.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {subTab === 'schema' && inspect && (
        <div className="space-y-6">
          {/* Integrity Summary Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Integridade Referencial</p>
              <p className="mt-2 font-mono text-lg font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" />
                {inspect.foreignKeyErrors === 0 ? '0 Violações FK' : `${inspect.foreignKeyErrors} Erros`}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Índices e Triggers Ativos</p>
              <p className="mt-2 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {inspect.indexes.length} índices · {inspect.triggers.length} triggers
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Partições de Cotações</p>
              <p className="mt-2 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                2025: {inspect.meta.partitions.quotations_2025} · 2026: {inspect.meta.partitions.quotations_2026}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Arquivo em Disco</p>
              <p className="mt-2 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {(inspect.meta.fileSizeBytes / 1024).toFixed(1)} KB
              </p>
            </div>
          </div>

          {/* Live EXPLAIN QUERY PLAN Runner */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Validador de Performance (EXPLAIN QUERY PLAN)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Verifique no motor SQLite real o uso dos índices de data e categoria
                </p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={explainPreset}
                  onChange={(e) => setExplainPreset(e.target.value)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="quotations_by_date_category">Cotações 2026 por categoria + data</option>
                  <option value="transactions_by_category_date">Transações por índice composto (cat + data)</option>
                  <option value="open_alerts">Alertas abertos ordenados por data</option>
                  <option value="audit_trail">Auditoria por tabela e ação</option>
                </select>
                <button
                  type="button"
                  onClick={() => void runExplain()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800 whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  Executar Plano
                </button>
              </div>
            </div>

            {explainResult && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 p-4 font-mono text-xs space-y-2.5">
                <div className="flex items-center justify-between text-emerald-400">
                  <span>{explainResult.title}</span>
                  <span>
                    {explainResult.elapsedMs} ms · {explainResult.rowCount} linhas
                  </span>
                </div>
                <pre className="text-slate-300 overflow-x-auto whitespace-pre-wrap">{explainResult.sql}</pre>
                <div className="pt-2 border-t border-slate-800 space-y-1">
                  {explainResult.plan.map((step, i) => (
                    <div key={i} className="text-amber-300">
                      PLAN #{i + 1}: {step.detail}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Tables, Indexes & Downloadable DDL */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            <section className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Tabelas Normalizadas ({inspect.tables.length})
                </h3>
                <Database className="w-4 h-4 text-slate-400" />
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {inspect.tables.map((t) => (
                  <div key={t.name} className="px-5 py-2.5 flex items-center justify-between">
                    <span className="font-mono text-slate-800 dark:text-slate-200">{t.name}</span>
                    <span className="font-mono tabular-nums text-slate-500">
                      {t.rowCount} linhas
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <section className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Script SQL DDL Completo (Partições, NUMERIC, CHECK, Índices e Triggers)
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    downloadTextFile('custobase_schema_sqlite.sql', inspect.ddl, 'application/sql');
                    onNotify('Script DDL SQLite exportado.', 'info');
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Baixar .sql
                </button>
              </div>
              <pre className="p-4 text-[11px] font-mono text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 overflow-auto max-h-[360px] leading-relaxed">
                {inspect.ddl}
              </pre>
            </section>
          </div>
        </div>
      )}

      {subTab === 'transactions' && (
        <div className="space-y-6">
          {/* Quick New Transaction Form (Tests CHECK > 0 & ACID Trigger) */}
          <form
            onSubmit={handleAddTx}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
          >
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Registrar Transação Financeira (Validação CHECK &gt; 0 e Auditoria Automática)
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-6 gap-3">
              <input
                type="date"
                required
                value={newTx.transactionDate}
                onChange={(e) => setNewTx({ ...newTx, transactionDate: e.target.value })}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
              <select
                value={newTx.categoryId}
                onChange={(e) => setNewTx({ ...newTx, categoryId: e.target.value })}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="Qtd"
                value={newTx.quantity}
                onChange={(e) => setNewTx({ ...newTx, quantity: e.target.value })}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="Unitário R$"
                value={newTx.unitAmount}
                onChange={(e) => setNewTx({ ...newTx, unitAmount: e.target.value })}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
              <input
                type="text"
                placeholder="Observação / Nota fiscal"
                value={newTx.notes}
                onChange={(e) => setNewTx({ ...newTx, notes: e.target.value })}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Lançar
              </button>
            </div>
          </form>

          {/* Filter & Table */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  placeholder="Buscar transação..."
                  value={txSearch}
                  onChange={(e) => setTxSearch(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <select
                value={txCategory}
                onChange={(e) => setTxCategory(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="">Todas as categorias</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={txStart}
                onChange={(e) => setTxStart(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-[11px] font-medium text-slate-500">
                    <th className="py-2.5 pl-5 pr-3">Data</th>
                    <th className="py-2.5 px-3">Categoria / Insumo</th>
                    <th className="py-2.5 px-3">Responsável</th>
                    <th className="py-2.5 px-3 text-right">Qtd</th>
                    <th className="py-2.5 px-3 text-right">Unitário</th>
                    <th className="py-2.5 pl-3 pr-5 text-right">Total (NUMERIC)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {transactions.map((tx) => (
                    <tr key={tx.id}>
                      <td className="py-2.5 pl-5 pr-3 font-mono text-slate-600 dark:text-slate-300">
                        {tx.transaction_date}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {tx.ingredient_name || tx.category_name}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {tx.category_name} · {tx.notes || tx.type}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                        {tx.user_name}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {Number(tx.quantity).toFixed(2)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {formatCurrencyBRL(Number(tx.unit_amount))}
                      </td>
                      <td className="py-2.5 pl-3 pr-5 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                        {formatCurrencyBRL(Number(tx.total_amount))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {subTab === 'audit' && (
        <div className="space-y-6">
          {/* Retention Policies */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Políticas Automatizadas de Retenção de Logs
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Controle o ciclo de vida dos registros de auditoria e alertas históricos
                </p>
              </div>
              {user.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => setConfirmRetention(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Executar Expurgo Agora
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {policies.map((p) => (
                <div
                  key={p.id}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {p.target_table}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Última execução: {p.last_run_at ? p.last_run_at.slice(0, 16) : 'Nunca executado'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-500">Reter por</span>
                    <select
                      disabled={user.role !== 'admin'}
                      value={p.retention_days}
                      onChange={(e) => void handleUpdatePolicyDays(p, Number(e.target.value))}
                      className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs font-mono"
                    >
                      <option value={30}>30 dias</option>
                      <option value={90}>90 dias</option>
                      <option value={180}>180 dias</option>
                      <option value={365}>365 dias</option>
                    </select>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Audit Ledger */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  placeholder="Filtrar trilha de auditoria por usuário, tabela ou payload..."
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <select
                value={auditTableFilter}
                onChange={(e) => setAuditTableFilter(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="ALL">Todas as tabelas</option>
                <option value="quotations_2026">quotations_2026</option>
                <option value="ingredients">ingredients</option>
                <option value="transactions">transactions</option>
                <option value="users">users</option>
                <option value="backup_history">backup_history</option>
              </select>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-[11px] font-medium text-slate-500">
                    <th className="py-2.5 pl-5 pr-3">Carimbo UTC</th>
                    <th className="py-2.5 px-3">Ação</th>
                    <th className="py-2.5 px-3">Tabela</th>
                    <th className="py-2.5 px-3">Usuário</th>
                    <th className="py-2.5 pl-3 pr-5">Detalhes JSON</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono text-[11px]">
                  {auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2.5 pl-5 pr-3 text-slate-500 whitespace-nowrap">
                        {log.created_at}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-slate-100">
                        {log.action}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">
                        {log.table_name}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">
                        {log.user_email}
                      </td>
                      <td className="py-2.5 pl-3 pr-5 text-slate-600 dark:text-slate-400 max-w-md truncate">
                        {log.new_values || log.old_values || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      <ConfirmDialog
        open={confirmRetention}
        title="Executar expurgo de retenção?"
        description="Registros mais antigos que o prazo configurado nas políticas serão removidos definitivamente e o evento será auditado."
        confirmLabel="Executar política"
        danger
        onConfirm={() => void handleRunRetention()}
        onCancel={() => setConfirmRetention(false)}
      />
    </div>
  );
};
