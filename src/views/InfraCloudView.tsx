import React, { useState } from 'react';
import { Download, FileText, Cloud, Copy, Check, Globe } from 'lucide-react';
import { FIREBASE_CONFIG } from '../lib/firebase';
import { downloadTextFile, exportCompliancePdf } from '../lib/exporters';
import type { WorkspaceCollections } from '../types';

const DEPLOY_TEMPLATES: Record<string, { filename: string; content: string }> = {
  firebaseJson: {
    filename: 'firebase.json',
    content: `{
  "hosting": {
    "public": "dist",
    "ignore": ["firebase.json", "**/.*", "**/node_modules/**"],
    "rewrites": [
      { "source": "**", "destination": "/index.html" }
    ]
  },
  "firestore": {
    "database": "${FIREBASE_CONFIG.firestoreDatabaseId}",
    "rules": "firestore.rules"
  }
}
`,
  },
  firebaserc: {
    filename: '.firebaserc',
    content: `{
  "projects": {
    "default": "${FIREBASE_CONFIG.projectId}"
  }
}
`,
  },
  githubActions: {
    filename: 'firebase-hosting-deploy.yml',
    content: `name: Deploy CustoBase para Firebase Hosting
on:
  push:
    branches: [main]

jobs:
  build_and_deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm run build
      - uses: FirebaseExtended/action-hosting-deploy@v0
        with:
          repoToken: \${{ secrets.GITHUB_TOKEN }}
          firebaseServiceAccount: \${{ secrets.FIREBASE_SERVICE_ACCOUNT }}
          channelId: live
          projectId: ${FIREBASE_CONFIG.projectId}
`,
  },
};

const TERMINAL_STEPS = `# 1. Puxar o repositório atualizado do GitHub (na pasta cotação-crepelocks)
git clone https://github.com/tiagorodriguesbr/controle-de-insumos.git .
# (Se já clonou antes, use apenas: git pull origin main)

# 2. Instalar dependências e gerar build de produção (pasta dist/)
npm install
npm run build

# 3. Instalar Firebase CLI, fazer login e publicar no projeto ${FIREBASE_CONFIG.projectId}
npm install -g firebase-tools
firebase login
firebase use ${FIREBASE_CONFIG.projectId}
firebase deploy`;

export const InfraCloudView: React.FC<{
  workspace: WorkspaceCollections;
  onNotify: (msg: string, tone?: 'info' | 'warn' | 'error') => void;
}> = ({ workspace, onNotify }) => {
  const [selectedTemplate, setSelectedTemplate] = useState<keyof typeof DEPLOY_TEMPLATES>('firebaseJson');
  const [copiedCmds, setCopiedCmds] = useState(false);

  const openAlertsCount = workspace.alerts.filter((a) => a.status === 'aberto').length;

  const handleExportPdf = () => {
    exportCompliancePdf({
      collectedAt: new Date().toISOString(),
      projectId: FIREBASE_CONFIG.projectId,
      databaseId: FIREBASE_CONFIG.firestoreDatabaseId,
      authDomain: FIREBASE_CONFIG.authDomain,
      categoriesCount: workspace.categories.length,
      ingredientsCount: workspace.ingredients.length,
      recipesCount: workspace.recipes.length,
      productsCount: workspace.products.length,
      openAlertsCount,
      transactionsCount: workspace.transactions.length,
      auditCount: workspace.auditLogs.length,
      backupCount: workspace.backupHistory.length,
      offlineCacheEnabled: true,
    });
    onNotify('Relatório de Conformidade Firebase (PDF) gerado.', 'info');
  };

  const handleCopyCommands = async () => {
    try {
      await navigator.clipboard.writeText(TERMINAL_STEPS);
      setCopiedCmds(true);
      onNotify('Comandos de GitHub + Firebase Deploy copiados.', 'info');
      setTimeout(() => setCopiedCmds(false), 2500);
    } catch {
      onNotify('Não foi possível copiar automaticamente.', 'warn');
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Aplicação Web Serverless · Firebase Hosting (CDN + SSL) · Cloud Firestore · PWA Offline
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Deploy, Firebase Hosting &amp; Arquitetura Cloud
          </h1>
        </div>
        <button
          type="button"
          onClick={handleExportPdf}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800 whitespace-nowrap self-start"
        >
          <FileText className="w-3.5 h-3.5" />
          Relatório de Conformidade (PDF)
        </button>
      </div>

      {/* Real Provisioned Firebase Environment Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Projeto Firebase</p>
          <p className="mt-2 font-mono text-sm font-semibold text-emerald-700 dark:text-emerald-400 break-all">
            {FIREBASE_CONFIG.projectId}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">Hosting CDN + SSL gratuito</p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Domínio de Produção</p>
          <p className="mt-2 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 break-all inline-flex items-center gap-1.5">
            <Globe className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            {FIREBASE_CONFIG.projectId}.web.app
          </p>
          <p className="mt-1 text-[11px] text-slate-500">SPA Rewrite ativo (dist/index.html)</p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Banco Cloud Firestore</p>
          <p className="mt-2 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 break-all">
            {FIREBASE_CONFIG.firestoreDatabaseId}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {workspace.ingredients.length} insumos · {workspace.auditLogs.length} logs
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Modo Offline (PWA)</p>
          <p className="mt-2 font-mono text-sm font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1.5">
            <Cloud className="w-4 h-4" />
            IndexedDB + Workbox
          </p>
          <p className="mt-1 text-[11px] text-slate-500">Sincronização automática ao reconectar</p>
        </div>
      </div>

      {/* Copy-Paste VS Code / GitHub + Firebase Hosting Deploy Guide */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Comandos para VS Code (GitHub → Firebase Hosting)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Execute na pasta local do projeto para atualizar do GitHub e publicar no ar em {FIREBASE_CONFIG.projectId}.web.app
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyCommands()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            {copiedCmds ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedCmds ? 'Copiado' : 'Copiar comandos'}
          </button>
        </div>
        <pre className="p-5 bg-slate-950 text-slate-200 text-xs font-mono overflow-x-auto leading-relaxed">
          {TERMINAL_STEPS}
        </pre>
      </section>

      {/* Firebase Config & GitHub Actions Templates */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Arquivos de Configuração Firebase Hosting &amp; CI/CD
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Já incluídos no projeto e prontos para download ou automação no GitHub Actions
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              const tpl = DEPLOY_TEMPLATES[selectedTemplate];
              downloadTextFile(tpl.filename, tpl.content);
              onNotify(`Arquivo ${tpl.filename} baixado.`, 'info');
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Baixar {DEPLOY_TEMPLATES[selectedTemplate].filename}
          </button>
        </div>

        <div className="px-6 pt-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-2">
          {[
            { id: 'firebaseJson', label: 'firebase.json' },
            { id: 'firebaserc', label: '.firebaserc' },
            { id: 'githubActions', label: 'GitHub Actions (Deploy Automático)' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSelectedTemplate(t.id as keyof typeof DEPLOY_TEMPLATES)}
              className={`pb-2.5 px-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                selectedTemplate === t.id
                  ? 'border-emerald-700 text-emerald-700 dark:text-emerald-400'
                  : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <pre className="p-5 bg-slate-950 text-slate-200 text-xs font-mono overflow-x-auto leading-relaxed">
          {DEPLOY_TEMPLATES[selectedTemplate].content}
        </pre>
      </section>
    </div>
  );
};
