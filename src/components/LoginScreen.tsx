import React, { useState } from 'react';
import { signInWithEmailAndPassword, sendPasswordResetEmail } from 'firebase/auth';
import { Mail, Lock, Eye, EyeOff, ArrowRight, Building2, ShieldCheck, WifiOff } from 'lucide-react';
import { signInWithGoogle } from '../lib/googleWorkspace';
import { auth } from '../lib/firebase';
import { GoogleSignInButton } from './GoogleSignInButton';

interface LoginScreenProps {
  onCancel?: () => void;
  blockedMessage?: string | null;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onCancel, blockedMessage }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(blockedMessage || null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [loadingEmail, setLoadingEmail] = useState(false);
  const [loadingGoogle, setLoadingGoogle] = useState(false);

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setError('Preencha seu e-mail e senha para entrar.');
      return;
    }

    setLoadingEmail(true);
    try {
      await signInWithEmailAndPassword(auth, cleanEmail, password);
    } catch (err) {
      const code = (err as { code?: string }).code || '';
      if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found'
      ) {
        setError('E-mail ou senha inválidos. Verifique as credenciais enviadas pelo Administrador Master.');
      } else if (code === 'auth/operation-not-allowed') {
        setError(
          'Login por E-mail/senha ainda não ativado no Firebase Console (Authentication → Sign-in method → E-mail/senha).',
        );
      } else if (code === 'auth/too-many-requests') {
        setError('Muitas tentativas seguidas. Aguarde alguns instantes ou redefina sua senha.');
      } else if (code === 'auth/user-disabled') {
        setError('Esta conta foi desativada pelo Administrador.');
      } else {
        setError((err as Error).message || 'Não foi possível entrar com e-mail e senha.');
      }
    } finally {
      setLoadingEmail(false);
    }
  };

  const handlePasswordReset = async () => {
    setError(null);
    setInfoMsg(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError('Digite seu e-mail acima antes de solicitar a redefinição de senha.');
      return;
    }
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      setInfoMsg(`Enviamos um link de redefinição de senha para ${cleanEmail}.`);
    } catch (err) {
      const code = (err as { code?: string }).code || '';
      if (code === 'auth/user-not-found') {
        setError('Nenhuma conta encontrada com este e-mail.');
      } else {
        setError((err as Error).message || 'Não foi possível enviar o e-mail de redefinição.');
      }
    }
  };

  const handleGoogleLogin = async () => {
    setError(null);
    setInfoMsg(null);
    setLoadingGoogle(true);
    try {
      await signInWithGoogle(false);
    } catch (err) {
      const msg = (err as Error).message || 'Falha ao autenticar com o Google.';
      if (msg.includes('popup-closed-by-user')) {
        setError('A janela de login do Google foi fechada antes da conclusão.');
      } else if (msg.includes('unauthorized-domain')) {
        setError(
          'Domínio ainda não autorizado no Firebase Authentication. Adicione este domínio em Authentication > Settings > Authorized domains.',
        );
      } else {
        setError(msg);
      }
    } finally {
      setLoadingGoogle(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
      <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8">
        <div className="mb-6">
          <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            CustoBase · Plataforma Multi-Loja
          </p>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Entrar no CustoBase
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Acesse com o e-mail e senha criados pelo Administrador Master ou com sua conta Google.
          </p>
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 leading-relaxed">
            {error}
          </div>
        )}

        {infoMsg && (
          <div className="mb-4 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-300 leading-relaxed">
            {infoMsg}
          </div>
        )}

        <form onSubmit={(e) => void handleEmailLogin(e)} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              E-mail
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nome@empresa.com.br"
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-700/30 focus:border-emerald-700"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Senha
              </label>
              <button
                type="button"
                onClick={() => void handlePasswordReset()}
                className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
              >
                Esqueci minha senha
              </button>
            </div>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Sua senha de acesso"
                className="w-full pl-9 pr-10 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-700/30 focus:border-emerald-700"
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                aria-label="Alternar visibilidade da senha"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loadingEmail || loadingGoogle}
            className="w-full py-2.5 px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold transition-colors disabled:opacity-60 whitespace-nowrap"
          >
            {loadingEmail ? 'Validando credenciais...' : 'Entrar com E-mail e Senha'}
          </button>
        </form>

        <div className="my-5 flex items-center gap-3">
          <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
          <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider">ou</span>
          <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
        </div>

        <div className="flex justify-center">
          <GoogleSignInButton
            onClick={() => void handleGoogleLogin()}
            disabled={loadingGoogle || loadingEmail}
            label={loadingGoogle ? 'Conectando ao Google...' : 'Entrar com Google'}
          />
        </div>

        <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 space-y-2.5 text-xs text-slate-600 dark:text-slate-400">
          <div className="flex items-start gap-2.5">
            <Building2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
            <span>
              Bases isoladas por loja para <strong>Matriz, Filiais e Franquias</strong> com replicação controlada.
            </span>
          </div>
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
            <span>
              Perfis hierárquicos: <strong>Administrador Master</strong>, <strong>Administrador</strong> e <strong>Franqueado</strong>.
            </span>
          </div>
          <div className="flex items-start gap-2.5">
            <WifiOff className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
            <span>
              Sincronização em nuvem com suporte offline local via IndexedDB.
            </span>
          </div>
        </div>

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
