import React, { useState, useMemo, useEffect } from 'react';
import {
  Database,
  Download,
  ShieldCheck,
  Search,
  Trash2,
  Plus,
} from 'lucide-react';
import { formatCurrencyBRL } from '../lib/api';
import { FIREBASE_CONFIG } from '../lib/firebase';
import {
  createTransactionFs,
  runRetentionPurgeFs,
  updateRetentionPolicyFs,
} from '../lib/firestoreStore';
import { downloadTextFile } from '../lib/exporters';
import { ConfirmDialog } from '../components/ConfirmDialog';
import type { AuthUser, WorkspaceCollections } from '../types';

interface DatabaseAuditViewProps {
  user: AuthUser;
  workspace: WorkspaceCollections;
  onNotify: (msg: string, tone?: 'info' | 'warn' | 'error') => void;
}

export const DatabaseAuditView: React.FC<DatabaseAuditViewProps> = ({
  user,
  workspace,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<'schema' | 'transactions' | 'audit'>('schema');

  // Transactions filters & form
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

  // Audit filters
  const [auditTableFilter, setAuditTableFilter] = useState('ALL');
  const [auditSearch, setAuditSearch] = useState('');
  const [confirmRetention, setConfirmRetention] = useState(false);

  useEffect(() => {
    if (!newTx.categoryId && workspace.categories.length > 0) {
      setNewTx((prev) => ({ ...prev, categoryId: workspace.categories[0].id }));
    }
  }, [workspace.categories, newTx.categoryId]);

  const totalQuotesEmbedded = useMemo(
    () =>
      workspace.ingredients.reduce(
        (sum, ing) => sum + Object.keys(ing.prices || {}).length,
        0,
      ),
    [workspace.ingredients],
  );

  const collectionStats = useMemo(
    () => [
      { name: 'categories', count: workspace.categories.length, note: '10 categorias oficiais ordenadas' },
      { name: 'ingredients', count: workspace.ingredients.length, note: `${totalQuotesEmbedded} cotações mensais embutidas` },
      { name: 'recipes', count: workspace.recipes.length, note: 'Fichas técnicas com fator de perda' },
      { name: 'products', count: workspace.products.length, note: 'Cardápio, CMV e margem meta' },
      { name: 'alerts', count: workspace.alerts.length, note: 'Desvios acima da margem com trava de status' },
      { name: 'transactions', count: workspace.transactions.length, note: 'Validação estrita > 0 nas regras' },
      { name: 'auditLogs', count: workspace.auditLogs.length, note: 'Trilha imutável (update proibido)' },
      { name: 'backupHistory', count: workspace.backupHistory.length, note: 'Registros SHA-256 Drive / JSON' },
      { name: 'users', count: workspace.users.length, note: 'Perfis RBAC vinculados ao Firebase Auth' },
    ],
    [workspace, totalQuotesEmbedded],
  );

  const filteredTransactions = useMemo(() => {
    const q = txSearch.trim().toLowerCase();
    return workspace.transactions.filter((tx) => {
      if (txCategory && tx.category_id !== txCategory) return false;
      if (txStart && tx.transaction_date < txStart) return false;
      if (!q) return true;
      return (
        tx.category_name.toLowerCase().includes(q) ||
        (tx.ingredient_name || '').toLowerCase().includes(q) ||
        tx.notes.toLowerCase().includes(q) ||
        tx.user_name.toLowerCase().includes(q)
      );
    });
  }, [workspace.transactions, txSearch, txCategory, txStart]);

  const filteredLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return workspace.auditLogs.filter((log) => {
      if (auditTableFilter !== 'ALL' && log.table_name !== auditTableFilter) return false;
      if (!q) return true;
      return (
        log.table_name.toLowerCase().includes(q) ||
        log.action.toLowerCase().includes(q) ||
        log.user_email.toLowerCase().includes(q) ||
        log.summary.toLowerCase().includes(q)
      );
    });
  }, [workspace.auditLogs, auditTableFilter, auditSearch]);

  const handleAddTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspace.meta) return;
    const cat = workspace.categories.find((c) => c.id === newTx.categoryId);
    if (!cat) {
      onNotify('Selecione uma categoria válida.', 'error');
      return;
    }
    try {
      await createTransactionFs({
        user,
        meta: workspace.meta,
        transactionDate: newTx.transactionDate,
        category: cat,
        type: newTx.type,
        quantity: Number(newTx.quantity),
        unitAmount: Number(newTx.unitAmount),
        notes: newTx.notes,
      });
      setNewTx((p) => ({ ...p, notes: '' }));
      onNotify('Transação gravada no Cloud Firestore com validação positiva e auditoria.', 'info');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleUpdatePolicy = async (
    field: 'retentionAuditDays' | 'retentionAlertsDays' | 'retentionBackupsDays',
    days: number,
  ) => {
    if (!workspace.meta) return;
    try {
      await updateRetentionPolicyFs({ user, meta: workspace.meta, field, days });
      onNotify(`Política de retenção ajustada para ${days} dias.`, 'info');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleRunRetention = async () => {
    if (!workspace.meta) return;
    try {
      const purged = await runRetentionPurgeFs({
        user,
        meta: workspace.meta,
        auditLogs: workspace.auditLogs,
        alerts: workspace.alerts,
        backupHistory: workspace.backupHistory,
      });
      setConfirmRetention(false);
      onNotify(
        `Expurgo concluído: ${purged.auditLogs} logs, ${purged.alerts} alertas resolvidos e ${purged.backupHistory} backups antigos removidos.`,
        'info',
      );
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const schemaSummaryText = JSON.stringify(
    {
      projectId: FIREBASE_CONFIG.projectId,
      firestoreDatabaseId: FIREBASE_CONFIG.firestoreDatabaseId,
      offlinePersistence: 'persistentLocalCache (IndexedDB multi-tab)',
      collections: collectionStats,
      securityInvariants: [
        'Default-deny global na raiz do banco',
        'Autenticação Google verificada obrigatória (email_verified == true)',
        'Controle de acesso RBAC (admin / funcionario) via admins/{uid} e workspaceMeta/default',
        'Validação de valores monetários positivos (> 0) e tipos estritos em todas as escritas',
        'Carimbos de data/hora garantidos pelo servidor (request.time)',
        'Trilha auditLogs estritamente imutável (allow update: if false)',
      ],
    },
    null,
    2,
  );

  const meta = workspace.meta;

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Cloud Firestore ({FIREBASE_CONFIG.projectId}) · Cache IndexedDB Offline · Regras RBAC &amp; Auditoria Imutável
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Firestore, Transações e Auditoria
          </h1>
        </div>
        <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1 self-start">
          {[
            { id: 'schema', label: 'Coleções & Integridade' },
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

      {subTab === 'schema' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Regras de Segurança</p>
              <p className="mt-2 font-mono text-lg font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" />
                Ativas no Servidor
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Insumos &amp; Cotações</p>
              <p className="mt-2 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {workspace.ingredients.length} itens · {totalQuotesEmbedded} pts
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Persistência Offline</p>
              <p className="mt-2 font-mono text-lg font-semibold text-slate-900 dark:text-slate-100">
                IndexedDB Multi-Tab
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Registros de Auditoria</p>
              <p className="mt-2 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {workspace.auditLogs.length} eventos
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            <section className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Coleções Cloud Firestore ({collectionStats.length})
                </h3>
                <Database className="w-4 h-4 text-slate-400" />
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {collectionStats.map((t) => (
                  <div key={t.name} className="px-5 py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono font-medium text-slate-800 dark:text-slate-200">
                        {t.name}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">{t.note}</div>
                    </div>
                    <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                      {t.count} docs
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <section className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Blueprint de Dados &amp; Invariantes de Segurança (JSON)
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    downloadTextFile('custobase_firestore_blueprint.json', schemaSummaryText, 'application/json');
                    onNotify('Blueprint do Cloud Firestore exportado.', 'info');
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Baixar .json
                </button>
              </div>
              <pre className="p-4 text-[11px] font-mono text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 overflow-auto max-h-[380px] leading-relaxed">
                {schemaSummaryText}
              </pre>
            </section>
          </div>
        </div>
      )}

      {subTab === 'transactions' && (
        <div className="space-y-6">
          <form
            onSubmit={handleAddTx}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
          >
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Registrar Transação Financeira (Validação Positiva &gt; 0 e Auditoria)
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
                {workspace.categories.map((c) => (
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
                disabled={!meta}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Lançar
              </button>
            </div>
          </form>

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
                {workspace.categories.map((c) => (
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
                    <th className="py-2.5 pl-3 pr-5 text-right">Total (BRL)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredTransactions.map((tx) => (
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
                  {filteredTransactions.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        Nenhuma transação corresponde aos filtros selecionados.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {subTab === 'audit' && (
        <div className="space-y-6">
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Políticas Automatizadas de Retenção no Firestore
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Último expurgo: {meta?.lastRetentionRunAt ? meta.lastRetentionRunAt.slice(0, 16) : 'Nunca executado'}
                </p>
              </div>
              {user.role === 'admin' && meta && (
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

            {meta && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {[
                  { label: 'auditLogs', field: 'retentionAuditDays' as const, val: meta.retentionAuditDays },
                  { label: 'alerts (resolvidos)', field: 'retentionAlertsDays' as const, val: meta.retentionAlertsDays },
                  { label: 'backupHistory', field: 'retentionBackupsDays' as const, val: meta.retentionBackupsDays },
                ].map((p) => (
                  <div
                    key={p.field}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 flex items-center justify-between gap-3"
                  >
                    <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {p.label}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-slate-500">Reter</span>
                      <select
                        disabled={user.role !== 'admin'}
                        value={p.val}
                        onChange={(e) => void handleUpdatePolicy(p.field, Number(e.target.value))}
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
            )}
          </section>

          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  placeholder="Filtrar trilha de auditoria por usuário, coleção ou descrição..."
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
                <option value="ALL">Todas as coleções</option>
                <option value="ingredients">ingredients</option>
                <option value="categories">categories</option>
                <option value="products">products</option>
                <option value="alerts">alerts</option>
                <option value="transactions">transactions</option>
                <option value="users">users</option>
                <option value="backupHistory">backupHistory</option>
              </select>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-[11px] font-medium text-slate-500">
                    <th className="py-2.5 pl-5 pr-3">Carimbo UTC</th>
                    <th className="py-2.5 px-3">Ação</th>
                    <th className="py-2.5 px-3">Coleção</th>
                    <th className="py-2.5 px-3">Usuário</th>
                    <th className="py-2.5 pl-3 pr-5">Resumo do Evento</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono text-[11px]">
                  {filteredLogs.slice(0, 100).map((log) => (
                    <tr key={log.id}>
                      <td className="py-2.5 pl-5 pr-3 text-slate-500 whitespace-nowrap">
                        {log.created_at.slice(0, 19).replace('T', ' ')}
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
                      <td className="py-2.5 pl-3 pr-5 font-sans text-xs text-slate-700 dark:text-slate-300">
                        {log.summary}
                      </td>
                    </tr>
                  ))}
                  {filteredLogs.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center font-sans text-slate-500">
                        Nenhum evento de auditoria encontrado.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      <ConfirmDialog
        open={confirmRetention}
        title="Executar expurgo de retenção no Cloud Firestore?"
        description="Registros de auditoria, alertas resolvidos e históricos de backup mais antigos que o prazo configurado serão removidos definitivamente."
        confirmLabel="Executar política"
        danger
        onConfirm={() => void handleRunRetention()}
        onCancel={() => setConfirmRetention(false)}
      />
    </div>
  );
};
