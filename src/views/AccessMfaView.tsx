import React, { useState, useEffect, useCallback } from 'react';
import { ShieldCheck, UserPlus, LogOut, KeyRound, Copy } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AuthUser, UserRole } from '../types';

interface AccessMfaViewProps {
  user: AuthUser;
  onUserUpdated: (user: AuthUser) => void;
  onOpenLoginScreen: () => void;
  onNotify: (msg: string, tone?: 'info' | 'warn' | 'error') => void;
}

interface MePayload {
  user: AuthUser;
  mfaSetup: {
    secret: string;
    otpauthUri: string;
    currentTotpCode: string;
    secondsRemaining: number;
  };
  jwt: {
    issuedAt: string;
    expiresAt: string;
    algorithm: string;
    mfaVerified: boolean;
  };
}

interface UserListRow {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  mfa_enabled: number;
  active: number;
  created_at: string;
}

export const AccessMfaView: React.FC<AccessMfaViewProps> = ({
  user,
  onUserUpdated,
  onOpenLoginScreen,
  onNotify,
}) => {
  const [meData, setMeData] = useState<MePayload | null>(null);
  const [users, setUsers] = useState<UserListRow[]>([]);
  const [totpInput, setTotpInput] = useState('');
  const [togglingMfa, setTogglingMfa] = useState(false);

  const [newUser, setNewUser] = useState({
    name: '',
    email: '',
    password: '',
    role: 'funcionario' as UserRole,
  });

  const loadAll = useCallback(async () => {
    try {
      const [me, list] = await Promise.all([
        apiFetch<MePayload>('/api/auth/me'),
        apiFetch<{ users: UserListRow[] }>('/api/auth/users'),
      ]);
      setMeData(me);
      setUsers(list.users);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  }, [onNotify]);

  useEffect(() => {
    void loadAll();
    const timer = setInterval(() => void loadAll(), 15_000);
    return () => clearInterval(timer);
  }, [loadAll]);

  const handleToggleMfa = async (enable: boolean) => {
    setTogglingMfa(true);
    try {
      const res = await apiFetch<{ mfaEnabled: boolean }>('/api/auth/mfa/toggle', {
        method: 'POST',
        body: JSON.stringify({ enable, code: enable ? totpInput : undefined }),
      });
      setTotpInput('');
      onUserUpdated({ ...user, mfaEnabled: res.mfaEnabled });
      await loadAll();
      onNotify(
        res.mfaEnabled
          ? 'Autenticação Multifator (TOTP) ativada para sua conta.'
          : 'MFA desativado para sua conta.',
        'info',
      );
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setTogglingMfa(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/auth/users', {
        method: 'POST',
        body: JSON.stringify(newUser),
      });
      setNewUser({ name: '', email: '', password: '', role: 'funcionario' });
      await loadAll();
      onNotify('Novo usuário cadastrado com hash scrypt no SQLite.', 'info');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleUpdateUser = async (id: number, patch: { role?: UserRole; active?: boolean }) => {
    try {
      await apiFetch(`/api/auth/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      await loadAll();
      onNotify('Permissões de usuário atualizadas.', 'info');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Segurança · Controle de Acesso (RBAC), Tokens JWT HS256 e Autenticação Multifator TOTP
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Acessos, Perfis e Autenticação Multifator (MFA)
          </h1>
        </div>
        <button
          type="button"
          onClick={onOpenLoginScreen}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap self-start"
        >
          <LogOut className="w-3.5 h-3.5" />
          Trocar Perfil / Testar Login &amp; MFA
        </button>
      </div>

      {/* MFA Enrollment + Active JWT Session */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <section className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Autenticação Multifator (TOTP — RFC 6238)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Compatível com Google Authenticator, Microsoft Authenticator e Authy (códigos de 6 dígitos a cada 30s)
              </p>
            </div>
            <span
              className={`inline-flex items-center gap-1 text-xs font-semibold shrink-0 ${
                meData?.user.mfaEnabled
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              <ShieldCheck className="w-4 h-4" />
              {meData?.user.mfaEnabled ? 'MFA Ativo' : 'MFA Inativo'}
            </span>
          </div>

          {meData && (
            <div className="space-y-4">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Chave Secreta (Base32):</span>
                  <div className="flex items-center gap-2">
                    <code className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {meData.mfaSetup.secret}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(meData.mfaSetup.secret);
                        onNotify('Chave secreta copiada.', 'info');
                      }}
                      aria-label="Copiar chave secreta"
                      className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Código TOTP vigente (teste imediato):</span>
                  <button
                    type="button"
                    onClick={() => setTotpInput(meData.mfaSetup.currentTotpCode)}
                    className="font-mono font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                  >
                    {meData.mfaSetup.currentTotpCode} (preencher · {meData.mfaSetup.secondsRemaining}s)
                  </button>
                </div>
              </div>

              {!meData.user.mfaEnabled ? (
                <div className="flex flex-col sm:flex-row gap-3">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="Digite o código de 6 dígitos"
                    value={totpInput}
                    onChange={(e) => setTotpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm font-mono tracking-widest text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    disabled={togglingMfa || totpInput.length !== 6}
                    onClick={() => void handleToggleMfa(true)}
                    className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    Validar e Ativar MFA
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={togglingMfa}
                  onClick={() => void handleToggleMfa(false)}
                  className="rounded-lg border border-red-300 dark:border-red-900 px-4 py-2 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                >
                  Desativar MFA nesta conta
                </button>
              )}
            </div>
          )}
        </section>

        <section className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Sessão JWT &amp; Matriz RBAC
            </h2>
            <KeyRound className="w-4 h-4 text-slate-400" />
          </div>
          {meData && (
            <div className="space-y-2 text-xs text-slate-600 dark:text-slate-300 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div className="flex justify-between">
                <span className="text-slate-500">Usuário autenticado</span>
                <span className="font-medium text-slate-900 dark:text-slate-100">{meData.user.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Perfil</span>
                <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                  {meData.user.role === 'admin' ? 'Administrador' : 'Funcionário'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Assinatura Token</span>
                <span className="font-mono">{meData.jwt.algorithm} · Expiração 24h</span>
              </div>
            </div>
          )}

          <div className="text-xs space-y-2">
            <div className="font-semibold text-slate-800 dark:text-slate-200">
              Diferenças de Acesso:
            </div>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
              <strong>Funcionário:</strong> consulta painéis, registra cotações mensais, acompanha CMV de receitas e exporta relatórios PDF/Excel.
            </p>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
              <strong>Administrador:</strong> acesso total — inclui exclusão de registros, configuração de margens/webhooks, retenção de logs, restauração de backup em nuvem e gestão de usuários.
            </p>
          </div>
        </section>
      </div>

      {/* Users Management Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Contas Cadastradas no SQLite ({users.length})
          </h2>
        </div>

        {user.role === 'admin' && (
          <form
            onSubmit={handleCreateUser}
            className="p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 grid grid-cols-1 sm:grid-cols-5 gap-3"
          >
            <input
              type="text"
              required
              placeholder="Nome completo"
              value={newUser.name}
              onChange={(e) => setNewUser({ ...newUser, name: e.target.value })}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
            />
            <input
              type="email"
              required
              placeholder="email@empresa.com"
              value={newUser.email}
              onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
            />
            <input
              type="password"
              required
              placeholder="Senha inicial"
              value={newUser.password}
              onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
            />
            <select
              value={newUser.role}
              onChange={(e) => setNewUser({ ...newUser, role: e.target.value as UserRole })}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
            >
              <option value="funcionario">Funcionário</option>
              <option value="admin">Administrador</option>
            </select>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800 whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Criar Usuário
            </button>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-[11px] font-medium text-slate-500">
                <th className="py-3 pl-6 pr-3">Usuário</th>
                <th className="py-3 px-3">E-mail</th>
                <th className="py-3 px-3">Perfil</th>
                <th className="py-3 px-3">MFA</th>
                <th className="py-3 pl-3 pr-6 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="py-3 pl-6 pr-3 font-medium text-slate-900 dark:text-slate-100">
                    {u.name}
                  </td>
                  <td className="py-3 px-3 font-mono text-slate-600 dark:text-slate-300">
                    {u.email}
                  </td>
                  <td className="py-3 px-3">
                    {user.role === 'admin' && u.id !== user.id ? (
                      <select
                        value={u.role}
                        onChange={(e) =>
                          void handleUpdateUser(u.id, { role: e.target.value as UserRole })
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
                  <td className="py-3 px-3 font-mono text-slate-600 dark:text-slate-300">
                    {u.mfa_enabled ? 'Ativo' : 'Inativo'}
                  </td>
                  <td className="py-3 pl-3 pr-6 text-right">
                    {user.role === 'admin' && u.id !== user.id ? (
                      <button
                        type="button"
                        onClick={() => void handleUpdateUser(u.id, { active: !u.active })}
                        className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                      >
                        {u.active ? 'Ativo (Desativar)' : 'Inativo (Reativar)'}
                      </button>
                    ) : (
                      <span className="text-emerald-700 dark:text-emerald-400 font-medium">Ativo</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
