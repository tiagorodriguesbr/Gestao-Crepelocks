import React, { useState } from 'react';
import { ShieldCheck, LogOut, KeyRound, UserCheck } from 'lucide-react';
import { FIREBASE_CONFIG } from '../lib/firebase';
import { updateTeamMemberAccessFs } from '../lib/firestoreStore';
import type { AuthUser, FsWorkspaceMeta, UserRole } from '../types';

interface AccessMfaViewProps {
  user: AuthUser;
  meta: FsWorkspaceMeta | null;
  users: AuthUser[];
  onSignOut: () => void;
  onNotify: (msg: string, tone?: 'info' | 'warn' | 'error') => void;
}

export const AccessMfaView: React.FC<AccessMfaViewProps> = ({
  user,
  meta,
  users,
  onSignOut,
  onNotify,
}) => {
  const [updatingUid, setUpdatingUid] = useState<string | null>(null);

  const handleUpdateMember = async (
    target: AuthUser,
    patch: { role?: UserRole; active?: boolean; grantWorkspaceAccess?: boolean },
  ) => {
    if (!meta) return;
    setUpdatingUid(target.uid);
    try {
      const currentlyInWorkspace = meta.memberIds.includes(target.uid);
      await updateTeamMemberAccessFs({
        adminUser: user,
        meta,
        targetUser: target,
        role: patch.role ?? target.role,
        active: patch.active ?? target.active,
        grantWorkspaceAccess: patch.grantWorkspaceAccess ?? currentlyInWorkspace,
      });
      onNotify(`Permissões de ${target.email} sincronizadas no Cloud Firestore.`, 'info');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setUpdatingUid(null);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Segurança · Firebase Authentication (Google) · Controle de Acesso (RBAC) no Servidor
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Acessos, Equipe e Permissões (RBAC)
          </h1>
        </div>
        <button
          type="button"
          onClick={onSignOut}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap self-start"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sair / Trocar Conta Google
        </button>
      </div>

      {/* Active Firebase Auth Session + RBAC Matrix */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <section className="xl:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Sessão Firebase Authentication
            </h2>
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="w-4 h-4" />
              Google Verificado
            </span>
          </div>

          <div className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
            <div className="flex justify-between gap-3 py-1.5 border-b border-slate-100 dark:border-slate-800">
              <span className="text-slate-500">Usuário autenticado</span>
              <span className="font-medium text-slate-900 dark:text-slate-100">{user.name}</span>
            </div>
            <div className="flex justify-between gap-3 py-1.5 border-b border-slate-100 dark:border-slate-800">
              <span className="text-slate-500">E-mail Google</span>
              <span className="font-mono text-slate-800 dark:text-slate-200">{user.email}</span>
            </div>
            <div className="flex justify-between gap-3 py-1.5 border-b border-slate-100 dark:border-slate-800">
              <span className="text-slate-500">Perfil RBAC</span>
              <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                {user.role === 'admin' ? 'Administrador' : 'Funcionário'}
              </span>
            </div>
            <div className="flex justify-between gap-3 py-1.5 border-b border-slate-100 dark:border-slate-800">
              <span className="text-slate-500">UID Firebase</span>
              <span className="font-mono text-[11px] text-slate-500 truncate max-w-[240px]">
                {user.uid}
              </span>
            </div>
            <div className="flex justify-between gap-3 py-1.5">
              <span className="text-slate-500">Projeto</span>
              <span className="font-mono text-slate-700 dark:text-slate-300">
                {FIREBASE_CONFIG.projectId}
              </span>
            </div>
          </div>
        </section>

        <section className="xl:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Matriz de Permissões (Regras do Firestore)
            </h2>
            <KeyRound className="w-4 h-4 text-slate-400" />
          </div>

          <div className="text-xs space-y-3 text-slate-600 dark:text-slate-400">
            <p className="leading-relaxed">
              <strong className="text-slate-900 dark:text-slate-100">Funcionário (liberado no Workspace):</strong>{' '}
              consulta painéis de inflação, lança e atualiza cotações mensais, acompanha CMV de receitas, resolve alertas abertos, registra transações e exporta relatórios PDF/Excel.
            </p>
            <p className="leading-relaxed">
              <strong className="text-slate-900 dark:text-slate-100">Administrador:</strong>{' '}
              controle total — inclui exclusão de ingredientes, configuração de tetos de alerta por categoria, políticas de retenção/expurgo, restauração de backup no Cloud Firestore e liberação ou revogação de membros da equipe.
            </p>
            <p className="leading-relaxed">
              <strong className="text-slate-900 dark:text-slate-100">Como convidar um funcionário:</strong>{' '}
              peça para a pessoa acessar a URL do CustoBase e clicar em <em>Entrar com Google</em>. A conta aparecerá automaticamente na tabela abaixo para você liberar o acesso ao Workspace com um clique.
            </p>
          </div>
        </section>
      </div>

      {/* Users Management Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Contas Autenticadas ({users.length})
          </h2>
          <span className="text-xs font-mono text-slate-500">
            {meta ? `${meta.memberIds.length} no workspace` : '—'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-[11px] font-medium text-slate-500">
                <th className="py-3 pl-6 pr-3">Usuário</th>
                <th className="py-3 px-3">E-mail Google</th>
                <th className="py-3 px-3">Perfil</th>
                <th className="py-3 px-3">Acesso ao Workspace</th>
                <th className="py-3 pl-3 pr-6 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {users.map((u) => {
                const isSelf = u.uid === user.uid;
                const isInWorkspace = Boolean(meta?.memberIds.includes(u.uid));
                const busy = updatingUid === u.uid;
                return (
                  <tr key={u.uid}>
                    <td className="py-3 pl-6 pr-3 font-medium text-slate-900 dark:text-slate-100">
                      {u.name} {isSelf ? '(Você)' : ''}
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-600 dark:text-slate-300">
                      {u.email}
                    </td>
                    <td className="py-3 px-3">
                      {user.role === 'admin' && !isSelf ? (
                        <select
                          disabled={busy}
                          value={u.role}
                          onChange={(e) =>
                            void handleUpdateMember(u, { role: e.target.value as UserRole })
                          }
                          className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs"
                        >
                          <option value="funcionario">Funcionário</option>
                          <option value="admin">Administrador</option>
                        </select>
                      ) : (
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {u.role === 'admin' ? 'Administrador' : 'Funcionário'}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      {user.role === 'admin' && !isSelf ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleUpdateMember(u, { grantWorkspaceAccess: !isInWorkspace })
                          }
                          className={`inline-flex items-center gap-1 text-xs font-medium hover:underline ${
                            isInWorkspace
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          {isInWorkspace ? 'Liberado (Revogar)' : 'Liberar Acesso'}
                        </button>
                      ) : (
                        <span className="font-mono text-emerald-700 dark:text-emerald-400">
                          {isInWorkspace ? 'Liberado' : 'Pendente'}
                        </span>
                      )}
                    </td>
                    <td className="py-3 pl-3 pr-6 text-right">
                      {user.role === 'admin' && !isSelf ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleUpdateMember(u, { active: !u.active })}
                          className="text-xs font-medium text-slate-700 dark:text-slate-300 hover:underline"
                        >
                          {u.active ? 'Ativo (Desativar)' : 'Inativo (Reativar)'}
                        </button>
                      ) : (
                        <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                          {u.active ? 'Ativo' : 'Inativo'}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
