import React, { useState } from 'react';
import { ShieldCheck, Cloud, WifiOff, ArrowRight } from 'lucide-react';
import { signInWithGoogle } from '../lib/googleWorkspace';
import { FIREBASE_CONFIG } from '../lib/firebase';
import { GoogleSignInButton } from './GoogleSignInButton';

interface LoginScreenProps {
  onCancel?: () => void;
  blockedMessage?: string | null;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onCancel, blockedMessage }) => {
  const [error, setError] = useState<string | null>(blockedMessage || null);
  const [loading, setLoading] = useState(false);

  const handleGoogleLogin = async () => {
    setError(null);
    setLoading(true);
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
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
      <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8">
        <div className="mb-6">
          <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
            CustoBase · Controle de Insumos Web &amp; Offline
          </p>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Entrar no CustoBase
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Acesse sua planilha oficial de ingredientes, inflação de 12 meses e fichas técnicas com sua conta Google.
          </p>
        </div>

        {error && (
          <div className="mb-5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 leading-relaxed">
            {error}
          </div>
        )}

        <div className="space-y-5">
          <div className="flex justify-center">
            <GoogleSignInButton
              onClick={() => void handleGoogleLogin()}
              disabled={loading}
              label={loading ? 'Conectando ao Google...' : 'Entrar com Google'}
            />
          </div>

          <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs text-slate-600 dark:text-slate-400">
            <div className="flex items-start gap-2.5">
              <Cloud className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span>
                Dados sincronizados em tempo real no Cloud Firestore (<code className="font-mono text-[11px] text-slate-800 dark:text-slate-200">{FIREBASE_CONFIG.projectId}</code>).
              </span>
            </div>
            <div className="flex items-start gap-2.5">
              <WifiOff className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span>
                Cache local IndexedDB + PWA: continue consultando e lançando cotações mesmo sem internet.
              </span>
            </div>
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span>
                Controle de acesso RBAC para <strong>Administradores</strong> e <strong>Funcionários</strong> com trilha de auditoria.
              </span>
            </div>
          </div>
        </div>

        {onCancel && (
          <div className="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800 text-center">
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
