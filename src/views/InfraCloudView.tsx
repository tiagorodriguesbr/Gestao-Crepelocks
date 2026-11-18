import React, { useState, useEffect, useCallback } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { Download, RefreshCw, FileText, Server, Cloud } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { downloadTextFile, exportCompliancePdf } from '../lib/exporters';

interface TelemetryPayload {
  collectedAt: string;
  runtime: {
    nodeVersion: string;
    platform: string;
    hostname: string;
    uptimeSeconds: number;
    cpuCores: number;
    cpuModel: string;
    loadAvg1m: number;
    loadAvg5m: number;
    rssMb: number;
    heapUsedMb: number;
    heapTotalMb: number;
    hostMemUsedGb: number;
    hostMemTotalGb: number;
    hostMemPct: number;
  };
  http: {
    totalRequests: number;
    totalErrors: number;
    errorRatePct: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
    topRoutes: Array<{ route: string; count: number }>;
  };
  database: {
    fileSizeBytes: number;
    totalRows: number;
    openAlerts: number;
    auditCount: number;
  };
  series: Array<{ time: string; avgMs: number; p95Ms: number; requests: number; heapMb: number }>;
  logs: Array<{
    id: number;
    timestamp: string;
    level: 'INFO' | 'WARN' | 'ERROR';
    source: string;
    message: string;
  }>;
}

const DEVOPS_TEMPLATES: Record<string, { filename: string; content: string }> = {
  dockerfile: {
    filename: 'Dockerfile',
    content: `# Multi-stage production container for CustoBase (Node 22 + Vite + SQLite/Postgres)
FROM node:22-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
COPY --from=builder /app/package*.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server.ts ./server.ts
COPY --from=builder /app/server ./server
RUN mkdir -p /app/data && chown -R node:node /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:3000/api/metrics || exit 1
CMD ["node", "server.ts"]
`,
  },
  kubernetes: {
    filename: 'k8s-deployment.yaml',
    content: `apiVersion: apps/v1
kind: Deployment
metadata:
  name: custobase-api
  labels:
    app: custobase
spec:
  replicas: 3
  selector:
    matchLabels:
      app: custobase
  template:
    metadata:
      labels:
        app: custobase
      annotations:
        prometheus.io/scrape: "true"
        prometheus.io/path: "/api/metrics"
        prometheus.io/port: "3000"
    spec:
      containers:
        - name: custobase
          image: gcr.io/PROJECT_ID/custobase:latest
          ports:
            - containerPort: 3000
          resources:
            requests:
              cpu: "250m"
              memory: "256Mi"
            limits:
              cpu: "1000m"
              memory: "512Mi"
          readinessProbe:
            httpGet:
              path: /api/metrics
              port: 3000
            initialDelaySeconds: 5
            periodSeconds: 10
---
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: custobase-hpa
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: custobase-api
  minReplicas: 2
  maxReplicas: 12
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: 70
`,
  },
  terraform: {
    filename: 'terraform-gcp-main.tf',
    content: `terraform {
  required_version = ">= 1.7.0"
  required_providers {
    google = { source = "hashicorp/google", version = "~> 6.0" }
  }
}

provider "google" {
  project = var.project_id
  region  = "southamerica-east1" # São Paulo (baixa latência no Brasil)
}

resource "google_cloud_run_v2_service" "custobase" {
  name     = "custobase-prod"
  location = "southamerica-east1"
  template {
    scaling {
      min_instance_count = 1
      max_instance_count = 10
    }
    containers {
      image = "southamerica-east1-docker.pkg.dev/\${var.project_id}/custobase/app:latest"
      ports { container_port = 3000 }
      env {
        name  = "NODE_ENV"
        value = "production"
      }
    }
  }
}
`,
  },
  githubActions: {
    filename: 'github-actions-ci-cd.yml',
    content: `name: CustoBase CI/CD Pipeline
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

jobs:
  verify-and-deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm run lint
      - run: npm run build
      - name: Build & Push Docker Image
        if: github.ref == 'refs/heads/main'
        run: |
          docker build -t southamerica-east1-docker.pkg.dev/$GCP_PROJECT/custobase/app:$GITHUB_SHA .
          docker push southamerica-east1-docker.pkg.dev/$GCP_PROJECT/custobase/app:$GITHUB_SHA
`,
  },
  prometheusElk: {
    filename: 'prometheus-elk-observability.yml',
    content: `# Prometheus scrape config para CustoBase (/api/metrics) + Grafana + ELK Stack
global:
  scrape_interval: 15s

scrape_configs:
  - job_name: "custobase-app"
    metrics_path: "/api/metrics"
    static_configs:
      - targets: ["custobase-api:3000"]

# Alertmanager rule: alerta imediato se taxa de erro 5xx > 2% ou latência P95 > 400ms
# Logstash/Filebeat coleta stdout JSON -> Elasticsearch -> Dashboards Kibana (ELK)
`,
  },
};

export const InfraCloudView: React.FC<{
  onNotify: (msg: string, tone?: 'info' | 'warn' | 'error') => void;
}> = ({ onNotify }) => {
  const [section, setSection] = useState<'telemetry' | 'cloud'>('telemetry');
  const [telemetry, setTelemetry] = useState<TelemetryPayload | null>(null);
  const [promText, setPromText] = useState('');
  const [liveLogs, setLiveLogs] = useState<TelemetryPayload['logs']>([]);
  const [logLevel, setLogLevel] = useState<'ALL' | 'INFO' | 'WARN' | 'ERROR'>('ALL');
  const [loading, setLoading] = useState(true);

  // Interactive Cloud Cost Estimator inputs
  const [usersCount, setUsersCount] = useState(35);
  const [reqMillions, setReqMillions] = useState(1.2);
  const [storageGb, setStorageGb] = useState(25);
  const [highAvailability, setHighAvailability] = useState(true);
  const [selectedTemplate, setSelectedTemplate] = useState<keyof typeof DEVOPS_TEMPLATES>('dockerfile');

  const loadTelemetry = useCallback(async () => {
    try {
      const [tel, prom] = await Promise.all([
        apiFetch<TelemetryPayload>('/api/infra/telemetry'),
        apiFetch<string>('/api/metrics'),
      ]);
      setTelemetry(tel);
      setLiveLogs(tel.logs);
      setPromText(prom);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadTelemetry();
    const interval = setInterval(() => void loadTelemetry(), 10_000);

    // Subscribe to real Server-Sent Events log stream
    const es = new EventSource('/api/infra/logs/stream');
    es.onmessage = (evt) => {
      try {
        const entry = JSON.parse(evt.data);
        setLiveLogs((prev) => [entry, ...prev].slice(0, 80));
      } catch {
        // ignore parse error
      }
    };

    return () => {
      clearInterval(interval);
      es.close();
    };
  }, [loadTelemetry]);

  // Realistic monthly USD estimates (São Paulo region) for containerized app + managed Postgres + observability
  const haMultiplier = highAvailability ? 1.85 : 1.0;
  const gcpMonthly = Math.round((28 + reqMillions * 8 + storageGb * 0.35 + usersCount * 0.25) * haMultiplier);
  const awsMonthly = Math.round((36 + reqMillions * 9.5 + storageGb * 0.4 + usersCount * 0.3) * haMultiplier);
  const azureMonthly = Math.round((34 + reqMillions * 9.0 + storageGb * 0.38 + usersCount * 0.28) * haMultiplier);

  const filteredLogs =
    logLevel === 'ALL' ? liveLogs : liveLogs.filter((l) => l.level === logLevel);

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Observabilidade Real · Telemetria Node.js/SQLite, Prometheus /api/metrics e Arquitetura Cloud
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Infraestrutura, Logs e Hospedagem em Nuvem
          </h1>
        </div>

        <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1 self-start">
          <button
            type="button"
            onClick={() => setSection('telemetry')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              section === 'telemetry'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <Server className="w-3.5 h-3.5" />
            Monitoramento &amp; Logs
          </button>
          <button
            type="button"
            onClick={() => setSection('cloud')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              section === 'cloud'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <Cloud className="w-3.5 h-3.5" />
            Cloud (GCP · AWS · Azure) &amp; DevOps
          </button>
        </div>
      </div>

      {section === 'telemetry' && (
        <div className="space-y-6">
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => void loadTelemetry()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Atualizar métricas
            </button>
            {telemetry && (
              <button
                type="button"
                onClick={() => exportCompliancePdf(telemetry)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
              >
                <FileText className="w-3.5 h-3.5" />
                Relatório de Conformidade (PDF)
              </button>
            )}
          </div>

          {loading || !telemetry ? (
            <div className="h-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Memória Processo (Heap / RSS)</p>
                  <p className="mt-2 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {telemetry.runtime.heapUsedMb} / {telemetry.runtime.rssMb} MB
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Host RAM: {telemetry.runtime.hostMemPct}% ({telemetry.runtime.cpuCores} vCPUs)
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Latência API (Média / P95)</p>
                  <p className="mt-2 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {telemetry.http.avgLatencyMs} / {telemetry.http.p95LatencyMs} ms
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 font-mono">
                    {telemetry.http.totalRequests} reqs · {telemetry.http.totalErrors} erros 5xx
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Banco SQLite Ativo</p>
                  <p className="mt-2 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {(telemetry.database.fileSizeBytes / 1024).toFixed(1)} KB
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 font-mono">
                    {telemetry.database.totalRows} linhas · {telemetry.database.auditCount} auditorias
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Runtime &amp; Uptime</p>
                  <p className="mt-2 font-mono text-xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {Math.floor(telemetry.runtime.uptimeSeconds / 60)}m {telemetry.runtime.uptimeSeconds % 60}s
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 font-mono">
                    {telemetry.runtime.nodeVersion} · Load {telemetry.runtime.loadAvg1m}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                <section className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Série Temporal de Memória Heap (MB) e Latência Média (ms)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-4">
                    Amostras coletadas do processo Node.js em execução
                  </p>
                  <div className="h-60 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={telemetry.series}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                        <XAxis dataKey="time" tick={{ fontSize: 10, fill: '#64748b' }} />
                        <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0f172a',
                            borderColor: '#1e293b',
                            borderRadius: '8px',
                            color: '#f8fafc',
                            fontSize: '11px',
                          }}
                        />
                        <Line type="monotone" dataKey="heapMb" name="Heap (MB)" stroke="#047857" strokeWidth={2} dot={false} />
                        <Line type="monotone" dataKey="avgMs" name="Latência (ms)" stroke="#0284c7" strokeWidth={2} dot={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </section>

                <section className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col">
                  <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Endpoint Prometheus (/api/metrics)
                    </h2>
                    <button
                      type="button"
                      onClick={() => downloadTextFile('custobase_metrics.prom', promText)}
                      className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                    >
                      Exportar .prom
                    </button>
                  </div>
                  <pre className="p-4 text-[11px] font-mono text-slate-300 bg-slate-950 overflow-auto flex-1 max-h-64 leading-relaxed">
                    {promText}
                  </pre>
                </section>
              </div>

              {/* Real-Time Server Event Log Stream */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Monitoramento de Logs em Tempo Real (SSE)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Eventos reais do servidor HTTP, SQLite, Autenticação e Webhooks
                    </p>
                  </div>
                  <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
                    {(['ALL', 'INFO', 'WARN', 'ERROR'] as const).map((lv) => (
                      <button
                        key={lv}
                        type="button"
                        onClick={() => setLogLevel(lv)}
                        className={`px-2.5 py-1 text-[11px] font-medium rounded ${
                          logLevel === lv
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                            : 'text-slate-500'
                        }`}
                      >
                        {lv}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="max-h-64 overflow-y-auto bg-slate-950 p-4 font-mono text-[11px] space-y-1.5">
                  {filteredLogs.map((l) => (
                    <div key={l.id} className="flex items-start gap-3 text-slate-300">
                      <span className="text-slate-500 shrink-0">{l.timestamp.slice(11, 19)}</span>
                      <span
                        className={`shrink-0 w-11 font-semibold ${
                          l.level === 'ERROR'
                            ? 'text-red-400'
                            : l.level === 'WARN'
                              ? 'text-amber-400'
                              : 'text-emerald-400'
                        }`}
                      >
                        {l.level}
                      </span>
                      <span className="text-slate-400 shrink-0 w-16">[{l.source}]</span>
                      <span className="break-all">{l.message}</span>
                    </div>
                  ))}
                </div>
              </section>
            </>
          )}
        </div>
      )}

      {section === 'cloud' && (
        <div className="space-y-6">
          {/* Interactive Cloud Cost & Platform Comparison */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Comparativo de Plataformas em Nuvem (Google Cloud vs. AWS vs. Azure)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Simule custos operacionais estimados na região de São Paulo e avalie a melhor opção para migrar do SQLite local para produção distribuída.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pb-6 border-b border-slate-200 dark:border-slate-800">
              <div>
                <label className="flex justify-between text-xs text-slate-600 dark:text-slate-300 mb-1.5">
                  <span>Usuários simultâneos</span>
                  <span className="font-mono font-semibold">{usersCount}</span>
                </label>
                <input
                  type="range"
                  min={5}
                  max={500}
                  step={5}
                  value={usersCount}
                  onChange={(e) => setUsersCount(Number(e.target.value))}
                  className="w-full accent-emerald-700"
                />
              </div>
              <div>
                <label className="flex justify-between text-xs text-slate-600 dark:text-slate-300 mb-1.5">
                  <span>Requisições/mês</span>
                  <span className="font-mono font-semibold">{reqMillions.toFixed(1)}M</span>
                </label>
                <input
                  type="range"
                  min={0.2}
                  max={20}
                  step={0.2}
                  value={reqMillions}
                  onChange={(e) => setReqMillions(Number(e.target.value))}
                  className="w-full accent-emerald-700"
                />
              </div>
              <div>
                <label className="flex justify-between text-xs text-slate-600 dark:text-slate-300 mb-1.5">
                  <span>Banco &amp; Logs (GB)</span>
                  <span className="font-mono font-semibold">{storageGb} GB</span>
                </label>
                <input
                  type="range"
                  min={10}
                  max={500}
                  step={10}
                  value={storageGb}
                  onChange={(e) => setStorageGb(Number(e.target.value))}
                  className="w-full accent-emerald-700"
                />
              </div>
              <div className="flex items-center">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={highAvailability}
                    onChange={(e) => setHighAvailability(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-700"
                  />
                  Alta Disponibilidade (Multi-AZ + Load Balancer)
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {[
                {
                  name: 'Google Cloud Platform (Recomendado)',
                  stack: 'Cloud Run / GKE Autopilot + Cloud SQL PostgreSQL',
                  cost: gcpMonthly,
                  pros: 'Integração nativa com Google Sheets/Drive/Workspace, escala a zero no Cloud Run, menor custo inicial de CI/CD com Artifact Registry e Cloud Monitoring (compatível com Prometheus).',
                  bestFor: 'Melhor custo-benefício e integração direta com Google Workspace.',
                  recommended: true,
                },
                {
                  name: 'Amazon Web Services (AWS)',
                  stack: 'ECS Fargate / EKS + Amazon RDS Aurora',
                  cost: awsMonthly,
                  pros: 'Maior ecossistema corporativo e maturidade em microsserviços com EKS, Application Load Balancer e RDS Multi-AZ. Custo ligeiramente maior de saída de rede e NAT Gateway.',
                  bestFor: 'Ideal se sua empresa já opera infraestrutura consolidada na AWS.',
                  recommended: false,
                },
                {
                  name: 'Microsoft Azure',
                  stack: 'Azure Container Apps / AKS + Azure Database for PostgreSQL',
                  cost: azureMonthly,
                  pros: 'Integração nativa com Microsoft Entra ID (SSO/MFA corporativo), Power BI e Microsoft Teams. Excelente para ambientes híbridos Windows.',
                  bestFor: 'Ideal para organizações centradas no ecossistema Microsoft 365.',
                  recommended: false,
                },
              ].map((p) => (
                <div
                  key={p.name}
                  className={`rounded-xl border p-5 flex flex-col justify-between gap-4 ${
                    p.recommended
                      ? 'border-emerald-600/50 bg-emerald-50/30 dark:bg-emerald-950/20'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {p.name}
                    </div>
                    <div className="mt-1 text-xs font-mono text-slate-500 dark:text-slate-400">
                      {p.stack}
                    </div>
                    <p className="mt-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {p.pros}
                    </p>
                  </div>
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-baseline justify-between">
                    <span className="text-xs text-slate-500">Estimativa mensal</span>
                    <span className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      US$ {p.cost}/mês
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Ready-to-Download DevOps / IaC / CI-CD Templates */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Arquivos de Produção Prontos (Docker, Kubernetes, Terraform, GitHub Actions, Prometheus/ELK)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Baixe os manifests de Infraestrutura como Código e CI/CD para publicar em nuvem
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const tpl = DEVOPS_TEMPLATES[selectedTemplate];
                  downloadTextFile(tpl.filename, tpl.content);
                  onNotify(`Arquivo ${tpl.filename} baixado.`, 'info');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Baixar {DEVOPS_TEMPLATES[selectedTemplate].filename}
              </button>
            </div>

            <div className="px-6 pt-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-2">
              {[
                { id: 'dockerfile', label: 'Dockerfile' },
                { id: 'kubernetes', label: 'Kubernetes + HPA' },
                { id: 'terraform', label: 'Terraform (IaC)' },
                { id: 'githubActions', label: 'GitHub Actions CI/CD' },
                { id: 'prometheusElk', label: 'Prometheus + ELK' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedTemplate(t.id as keyof typeof DEVOPS_TEMPLATES)}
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
              {DEVOPS_TEMPLATES[selectedTemplate].content}
            </pre>
          </section>
        </div>
      )}
    </div>
  );
};
