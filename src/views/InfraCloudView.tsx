import React, { useMemo, useState } from 'react';
import {
  Download,
  FileText,
  Cloud,
  Copy,
  Check,
  Globe,
  ChevronDown,
  RotateCcw,
  CheckSquare,
  Square,
  Terminal,
  AlertTriangle,
} from 'lucide-react';
import { FIREBASE_CONFIG } from '../lib/firebase';
import { downloadTextFile, exportCompliancePdf } from '../lib/exporters';
import type { WorkspaceCollections } from '../types';

type FolderScenario = 'existing-no-git' | 'fresh-clone' | 'already-connected';
type ExistingSubMode = 'in-place' | 'clean-sibling';

const REPO_URL = 'https://github.com/tiagorodriguesbr/controle-de-insumos.git';

const DEPLOY_TEMPLATES: Record<string, { filename: string; label: string; content: string }> = {
  deployPs1: {
    filename: 'deploy-windows.ps1',
    label: 'Script Windows (.ps1)',
    content: `$ErrorActionPreference = "Stop"

Write-Host "=== CustoBase · Deploy para Firebase Hosting (${FIREBASE_CONFIG.projectId}) ===" -ForegroundColor Green

if (-not (Test-Path ".git")) {
  Write-Host "Pasta sem repositorio Git detectada. Conectando ao GitHub..." -ForegroundColor Yellow
  git init -b main
  git remote add origin ${REPO_URL}
  git fetch origin
  git checkout -f -B main origin/main
  git branch --set-upstream-to=origin/main main
} else {
  Write-Host "Atualizando codigo do GitHub (origin/main)..." -ForegroundColor Cyan
  git pull origin main
}

Write-Host "Instalando dependencias e gerando build de producao..." -ForegroundColor Cyan
npm install
npm run build

Write-Host "Selecionando projeto ${FIREBASE_CONFIG.projectId} e publicando Hosting..." -ForegroundColor Cyan
npx firebase-tools use ${FIREBASE_CONFIG.projectId}
npx firebase-tools deploy --only hosting

Write-Host "Deploy concluido em https://${FIREBASE_CONFIG.projectId}.web.app" -ForegroundColor Green
`,
  },
  firebaseJson: {
    filename: 'firebase.json',
    label: 'firebase.json',
    content: `{
  "hosting": {
    "public": "dist",
    "ignore": ["firebase.json", "**/.*", "**/node_modules/**"],
    "rewrites": [
      { "source": "**", "destination": "/index.html" }
    ],
    "headers": [
      {
        "source": "/sw.js",
        "headers": [{ "key": "Cache-Control", "value": "no-cache" }]
      },
      {
        "source": "**/*.@(js|css|woff2|png|svg|ico)",
        "headers": [{ "key": "Cache-Control", "value": "public, max-age=31536000, immutable" }]
      }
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
    label: '.firebaserc',
    content: `{
  "projects": {
    "default": "${FIREBASE_CONFIG.projectId}"
  }
}
`,
  },
  githubActions: {
    filename: 'firebase-hosting-deploy.yml',
    label: 'GitHub Actions (CI/CD)',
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

interface TroubleshootItem {
  id: string;
  errorTitle: string;
  cause: string;
  resolution: string;
  command: string;
  secondaryCommand?: string;
}

const TROUBLESHOOT_ITEMS: TroubleshootItem[] = [
  {
    id: 'not-a-git-repo',
    errorTitle: 'fatal: not a git repository (or any of the parent directories): .git',
    cause:
      'A pasta aberta no VS Code já tem arquivos, mas não foi clonada com Git (não existe a pasta oculta .git nela). Por isso o git pull não sabe de qual repositório baixar.',
    resolution:
      'Inicialize o Git nessa pasta, vincule o repositório remoto e alinhe os arquivos com origin/main executando o bloco abaixo linha por linha:',
    command: `git init -b main\ngit remote add origin ${REPO_URL}\ngit fetch origin\ngit checkout -f -B main origin/main\ngit branch --set-upstream-to=origin/main main`,
  },
  {
    id: 'non-empty-dir',
    errorTitle: "fatal: destination path '.' already exists and is not an empty directory",
    cause:
      'O comando git clone ... . exige uma pasta 100% vazia. Se já existem arquivos antigos dentro da pasta, o Git bloqueia o clone para evitar misturar arquivos.',
    resolution:
      'Clone em uma pasta nova e limpa ao lado da atual (recomendado para não sobrarem arquivos antigos sem Git) e depois abra a pasta controle-de-insumos no VS Code:',
    command: `cd ..\ngit clone ${REPO_URL}\ncd controle-de-insumos`,
  },
  {
    id: 'ps1-execution-policy',
    errorTitle: 'firebase.ps1 cannot be loaded because running scripts is disabled on this system',
    cause:
      'O Windows PowerShell bloqueia por padrão scripts globais instalados via npm (como firebase.ps1).',
    resolution:
      'Libere a política de execução para o seu usuário no PowerShell (uma única vez) ou execute via npx sem depender do script global:',
    command: 'Set-ExecutionPolicy -Scope CurrentUser RemoteSigned',
    secondaryCommand: `npx firebase-tools login\nnpx firebase-tools use ${FIREBASE_CONFIG.projectId}\nnpx firebase-tools deploy --only hosting`,
  },
];

interface DeployStep {
  id: string;
  number: string;
  title: string;
  description: string;
  command: string;
  note?: string;
  altCommandLabel?: string;
  altCommand?: string;
}

export const InfraCloudView: React.FC<{
  workspace: WorkspaceCollections;
  onNotify: (msg: string, tone?: 'info' | 'warn' | 'error') => void;
}> = ({ workspace, onNotify }) => {
  const [folderScenario, setFolderScenario] = useState<FolderScenario>('existing-no-git');
  const [existingSubMode, setExistingSubMode] = useState<ExistingSubMode>('in-place');
  const [completedSteps, setCompletedSteps] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [openTroubleshootId, setOpenTroubleshootId] = useState<string | null>('not-a-git-repo');
  const [selectedTemplate, setSelectedTemplate] = useState<keyof typeof DEPLOY_TEMPLATES>('deployPs1');

  const openAlertsCount = workspace.alerts.filter((a) => a.status === 'aberto').length;

  const deploySteps = useMemo<DeployStep[]>(() => {
    let gitStep: DeployStep;
    if (folderScenario === 'existing-no-git') {
      if (existingSubMode === 'in-place') {
        gitStep = {
          id: 'git',
          number: '01',
          title: 'Vincular pasta atual ao GitHub (resolve fatal: not a git repository)',
          description:
            'Dentro da pasta atual aberta no VS Code, inicialize o Git e sincronize com o repositório atualizado no GitHub.',
          command: `git init -b main\ngit remote add origin ${REPO_URL}\ngit fetch origin\ngit checkout -f -B main origin/main\ngit branch --set-upstream-to=origin/main main`,
          note: 'Execute um comando por vez ou cole apenas este bloco para evitar o prompt >> no PowerShell.',
        };
      } else {
        gitStep = {
          id: 'git',
          number: '01',
          title: 'Clonar em uma pasta nova e limpa (evita sobras de arquivos antigos)',
          description:
            'Volte um nível no diretório, clone o repositório completo em uma pasta nova e abra-a no VS Code.',
          command: `cd ..\ngit clone ${REPO_URL}\ncd controle-de-insumos`,
          note: 'Depois de entrar na nova pasta, abra C:\\Users\\tiago\\Desktop\\PROGRAMAÇÃO\\controle-de-insumos no VS Code.',
        };
      }
    } else if (folderScenario === 'fresh-clone') {
      gitStep = {
        id: 'git',
        number: '01',
        title: 'Clonar o repositório na pasta vazia aberta no VS Code',
        description:
          'O ponto final (.) baixa os arquivos diretamente na pasta atual sem criar subpasta duplicada.',
        command: `git clone ${REPO_URL} .`,
      };
    } else {
      gitStep = {
        id: 'git',
        number: '01',
        title: 'Baixar as últimas alterações do GitHub',
        description: 'Com o repositório já vinculado (.git presente), basta atualizar a branch main.',
        command: 'git pull origin main',
      };
    }

    return [
      gitStep,
      {
        id: 'build',
        number: '02',
        title: 'Instalar dependências e gerar a build estática (dist/)',
        description:
          'Instala os pacotes da versão Firebase e compila a aplicação SPA + PWA pronta para o Firebase Hosting.',
        command: 'npm install\nnpm run build',
      },
      {
        id: 'firebase-auth',
        number: '03',
        title: 'Conectar a CLI do Firebase e selecionar o projeto',
        description:
          'Instale a ferramenta (se ainda não tiver), faça login na conta Google no navegador e fixe o projeto correto.',
        command: `npm install -g firebase-tools\nfirebase login\nfirebase use ${FIREBASE_CONFIG.projectId}`,
        note: 'O comando firebase login abre uma aba no navegador; aguarde a confirmação no terminal antes do passo seguinte.',
      },
      {
        id: 'deploy',
        number: '04',
        title: 'Publicar no Firebase Hosting',
        description:
          'Publica o site estático com HTTPS em produção. As regras do Cloud Firestore já foram implantadas pelo ambiente.',
        command: 'firebase deploy --only hosting',
        altCommandLabel: 'Ou publicar site + regras do Firestore juntos:',
        altCommand: 'firebase deploy',
      },
    ];
  }, [folderScenario, existingSubMode]);

  const completedCount = useMemo(
    () => deploySteps.filter((step) => completedSteps[step.id]).length,
    [deploySteps, completedSteps],
  );

  const toggleStep = (stepId: string) => {
    setCompletedSteps((prev) => ({ ...prev, [stepId]: !prev[stepId] }));
  };

  const handleCopy = async (id: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      onNotify(`${label} copiado para a área de transferência.`, 'info');
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 2200);
    } catch {
      onNotify('Não foi possível copiar automaticamente. Selecione o texto manualmente.', 'warn');
    }
  };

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
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0 self-start"
        >
          <FileText className="w-3.5 h-3.5" />
          Relatório de Conformidade (PDF)
        </button>
      </div>

      {/* Provisioned Firebase Environment Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Projeto Firebase</p>
          <p className="mt-2 font-mono tabular-nums text-sm font-semibold text-emerald-700 dark:text-emerald-400 break-all">
            {FIREBASE_CONFIG.projectId}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Hosting CDN + SSL gratuito</p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Domínio de Produção</p>
          <p className="mt-2 font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-slate-100 break-all inline-flex items-center gap-1.5">
            <Globe className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            {FIREBASE_CONFIG.projectId}.web.app
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">SPA Rewrite ativo (dist/index.html)</p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Banco Cloud Firestore</p>
          <p className="mt-2 font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-slate-100 break-all">
            {FIREBASE_CONFIG.firestoreDatabaseId}
          </p>
          <p className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {workspace.ingredients.length} insumos · {workspace.auditLogs.length} logs
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Modo Offline (PWA)</p>
          <p className="mt-2 font-mono text-sm font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1.5">
            <Cloud className="w-4 h-4 shrink-0" />
            IndexedDB + Workbox
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Sincronização automática ao reconectar</p>
        </div>
      </div>

      {/* Interactive VS Code PowerShell Deploy Assistant */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Terminal className="w-3.5 h-3.5 shrink-0" />
              <span>Windows PowerShell (VS Code)</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {completedCount} de {deploySteps.length} etapas concluídas
              </span>
            </div>
            <h2 className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-100">
              Assistente de Sincronização GitHub → Firebase Hosting
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="tablist"
              aria-label="Situação da pasta local"
              className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800"
            >
              {(
                [
                  { id: 'existing-no-git', label: 'Pasta com arquivos sem Git' },
                  { id: 'fresh-clone', label: 'Pasta nova / vazia' },
                  { id: 'already-connected', label: 'Atualizações futuras' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  role="tab"
                  type="button"
                  aria-selected={folderScenario === tab.id}
                  onClick={() => setFolderScenario(tab.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    folderScenario === tab.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {completedCount > 0 && (
              <button
                type="button"
                onClick={() => setCompletedSteps({})}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reiniciar checklist
              </button>
            )}
          </div>
        </div>

        {/* Sub-option for existing non-git folder */}
        {folderScenario === 'existing-no-git' && (
          <div className="px-6 py-3.5 bg-slate-50/80 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Escolha como prefere conectar sua pasta local ao repositório <span className="font-mono">controle-de-insumos</span>:
            </p>
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 self-start">
              <button
                type="button"
                onClick={() => setExistingSubMode('in-place')}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  existingSubMode === 'in-place'
                    ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Vincular pasta atual
              </button>
              <button
                type="button"
                onClick={() => setExistingSubMode('clean-sibling')}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  existingSubMode === 'clean-sibling'
                    ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Clonar em pasta nova limpa
              </button>
            </div>
          </div>
        )}

        {/* Step-by-step copyable blocks separated by clean hairlines */}
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {deploySteps.map((step) => {
            const isDone = Boolean(completedSteps[step.id]);
            const copyKey = `step-${step.id}-${folderScenario}-${existingSubMode}`;
            const altCopyKey = `${copyKey}-alt`;

            return (
              <div key={step.id} className="px-6 py-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => toggleStep(step.id)}
                      aria-label={`Marcar etapa ${step.number} como ${isDone ? 'pendente' : 'concluída'}`}
                      className={`mt-0.5 shrink-0 transition-colors ${
                        isDone
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-300'
                      }`}
                    >
                      {isDone ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4" />}
                    </button>
                    <div>
                      <h3
                        className={`text-sm font-semibold ${
                          isDone
                            ? 'text-slate-500 dark:text-slate-400 line-through'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mr-2">
                          {step.number}.
                        </span>
                        {step.title}
                      </h3>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{step.description}</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleCopy(copyKey, step.command, `Passo ${step.number}`)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 self-start"
                  >
                    {copiedId === copyKey ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedId === copyKey ? 'Copiado' : 'Copiar passo'}
                  </button>
                </div>

                <pre className="rounded-lg bg-slate-950 text-slate-100 px-4 py-3 text-xs font-mono overflow-x-auto leading-relaxed">
                  {step.command}
                </pre>

                {step.note && (
                  <p className="text-xs text-amber-700 dark:text-amber-400 flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{step.note}</span>
                  </p>
                )}

                {step.altCommand && step.altCommandLabel && (
                  <div className="pt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>
                      {step.altCommandLabel}{' '}
                      <code className="font-mono text-slate-800 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                        {step.altCommand}
                      </code>
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy(altCopyKey, step.altCommand!, 'Comando completo')}
                      className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0 self-start"
                    >
                      {copiedId === altCopyKey ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedId === altCopyKey ? 'Copiado' : 'Copiar comando completo'}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Windows PowerShell & Git Troubleshooting Accordion */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Solução Rápida de Erros Comuns no VS Code (Windows PowerShell)
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Clique em uma mensagem de erro para ver a causa exata e copiar o comando corretivo
          </p>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {TROUBLESHOOT_ITEMS.map((item) => {
            const isOpen = openTroubleshootId === item.id;
            const fixKey = `fix-${item.id}`;
            const altFixKey = `fix-${item.id}-alt`;

            return (
              <div key={item.id}>
                <button
                  type="button"
                  onClick={() => setOpenTroubleshootId(isOpen ? null : item.id)}
                  aria-expanded={isOpen}
                  className="w-full px-6 py-4 flex items-center justify-between gap-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                >
                  <span className="font-mono text-xs font-medium text-slate-800 dark:text-slate-200 break-all">
                    {item.errorTitle}
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-150 ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {isOpen && (
                  <div className="px-6 pb-5 pt-1 space-y-3 bg-slate-50/50 dark:bg-slate-950/40">
                    <div className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                      <p>
                        <strong className="font-semibold text-slate-800 dark:text-slate-100">Causa: </strong>
                        {item.cause}
                      </p>
                      <p>
                        <strong className="font-semibold text-slate-800 dark:text-slate-100">Correção: </strong>
                        {item.resolution}
                      </p>
                    </div>

                    <div className="flex flex-col gap-2">
                      <div className="relative">
                        <pre className="rounded-lg bg-slate-950 text-slate-100 px-4 py-3 pr-24 text-xs font-mono overflow-x-auto leading-relaxed">
                          {item.command}
                        </pre>
                        <button
                          type="button"
                          onClick={() => void handleCopy(fixKey, item.command, 'Correção')}
                          className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 rounded-md bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-100 whitespace-nowrap"
                        >
                          {copiedId === fixKey ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                          {copiedId === fixKey ? 'Copiado' : 'Copiar'}
                        </button>
                      </div>

                      {item.secondaryCommand && (
                        <div className="relative">
                          <p className="mb-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                            Ou execute direto com npx (sem alterar política do Windows):
                          </p>
                          <pre className="rounded-lg bg-slate-950 text-slate-100 px-4 py-3 pr-24 text-xs font-mono overflow-x-auto leading-relaxed">
                            {item.secondaryCommand}
                          </pre>
                          <button
                            type="button"
                            onClick={() => void handleCopy(altFixKey, item.secondaryCommand!, 'Alternativa npx')}
                            className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 rounded-md bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-100 whitespace-nowrap"
                          >
                            {copiedId === altFixKey ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            {copiedId === altFixKey ? 'Copiado' : 'Copiar'}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Firebase Config, PowerShell Script & GitHub Actions Templates */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Script Windows, Configuração Firebase Hosting &amp; CI/CD
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Arquivos prontos para automatizar o deploy local no PowerShell ou via GitHub Actions
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              const tpl = DEPLOY_TEMPLATES[selectedTemplate];
              downloadTextFile(tpl.filename, tpl.content);
              onNotify(`Arquivo ${tpl.filename} baixado.`, 'info');
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0 self-start"
          >
            <Download className="w-3.5 h-3.5" />
            Baixar {DEPLOY_TEMPLATES[selectedTemplate].filename}
          </button>
        </div>

        <div className="px-6 pt-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-3">
          {(Object.keys(DEPLOY_TEMPLATES) as Array<keyof typeof DEPLOY_TEMPLATES>).map((key) => {
            const t = DEPLOY_TEMPLATES[key];
            return (
              <button
                key={key}
                type="button"
                onClick={() => setSelectedTemplate(key)}
                className={`pb-2.5 px-1 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  selectedTemplate === key
                    ? 'border-emerald-700 text-emerald-700 dark:border-emerald-400 dark:text-emerald-400'
                    : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        <pre className="p-5 bg-slate-950 text-slate-200 text-xs font-mono overflow-x-auto leading-relaxed">
          {DEPLOY_TEMPLATES[selectedTemplate].content}
        </pre>
      </section>
    </div>
  );
};
