import React, { useState } from 'react';
import { Lock, ShieldCheck, ArrowRight } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AuthUser } from '../types';

interface LoginScreenProps {
  onSuccess: (token: string, user: AuthUser) => void;
  onCancel?: () => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onSuccess, onCancel }) => {
  const [email, setEmail] = useState('admin@custobase.local');
  const [password, setPassword] = useState('Admin@2026');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // MFA step state
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [mfaHint, setMfaHint] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const resp = await apiFetch<{
        requiresMfa?: boolean;
        challengeToken?: string;
        currentCodeHint?: string;
        token?: string;
        user: AuthUser;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });

      if (resp.requiresMfa && resp.challengeToken) {
        setChallengeToken(resp.challengeToken);
        setMfaHint(resp.currentCodeHint || null);
      } else if (resp.token) {
        onSuccess(resp.token, resp.user);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challengeToken) return;
    setError(null);
    setLoading(true);
    try {
      const resp = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/verify-mfa', {
        method: 'POST',
        body: JSON.stringify({ challengeToken, code: totpCode }),
      });
      onSuccess(resp.token, resp.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
      <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8">
        <div className="mb-6">
          <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
            CustoBase · Autenticação JWT &amp; RBAC
          </p>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {challengeToken ? 'Verificação Multifator (MFA)' : 'Acesso ao Sistema'}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
            {challengeToken
              ? 'Digite o código TOTP de 6 dígitos gerado pelo seu autenticador.'
              : 'Entre com seu perfil de Administrador ou Funcionário.'}
          </p>
        </div>

        {error && (
          <div className="mb-5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 px-3.5 py-2.5 text-sm text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {!challengeToken ? (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                E-mail corporativo
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Senha
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-60 transition-colors"
            >
              <Lock className="w-4 h-4" />
              {loading ? 'Validando...' : 'Entrar no CustoBase'}
            </button>

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2.5">
                Perfis locais configurados para validação de permissões:
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setEmail('admin@custobase.local');
                    setPassword('Admin@2026');
                  }}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Administrador
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                    admin@custobase.local
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEmail('operador@custobase.local');
                    setPassword('Operador@2026');
                  }}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Funcionário
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                    operador@custobase.local
                  </div>
                </button>
              </div>
            </div>
          </form>
        ) : (
          <form onSubmit={handleVerifyMfa} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Código TOTP (6 dígitos)
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                placeholder="000000"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-center font-mono text-xl tracking-[0.35em] text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            {mfaHint && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-xs text-slate-600 dark:text-slate-300 flex items-center justify-between">
                <span>Código TOTP atual (ambiente local):</span>
                <button
                  type="button"
                  onClick={() => setTotpCode(mfaHint)}
                  className="font-mono font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                >
                  {mfaHint} (preencher)
                </button>
              </div>
            )}

            <button
              type="submit"
              disabled={loading || totpCode.length !== 6}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-60 transition-colors"
            >
              <ShieldCheck className="w-4 h-4" />
              {loading ? 'Verificando...' : 'Confirmar Código MFA'}
            </button>

            <button
              type="button"
              onClick={() => {
                setChallengeToken(null);
                setTotpCode('');
                setError(null);
              }}
              className="w-full text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 py-1"
            >
              Voltar para e-mail e senha
            </button>
          </form>
        )}

        {onCancel && (
          <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-800 text-center">
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
            >
              Retornar à sessão atual
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
