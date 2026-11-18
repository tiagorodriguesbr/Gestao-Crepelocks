import os from 'os';
import type { Response } from 'express';

export interface LogEntry {
  id: number;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  source: string;
  message: string;
  method?: string;
  path?: string;
  statusCode?: number;
  durationMs?: number;
}

interface LatencyPoint {
  time: string;
  avgMs: number;
  p95Ms: number;
  requests: number;
  heapMb: number;
}

const MAX_LOGS = 200;
const MAX_LATENCIES = 500;
const MAX_SERIES = 30;

let nextLogId = 1;
const logs: LogEntry[] = [];
const latencies: number[] = [];
const series: LatencyPoint[] = [];
const sseClients = new Set<Response>();

let totalRequests = 0;
let totalErrors = 0;
let windowRequests = 0;
let windowLatencies: number[] = [];
const routeCounts = new Map<string, number>();

export function recordLog(
  level: 'INFO' | 'WARN' | 'ERROR',
  source: string,
  message: string,
  extra?: Partial<LogEntry>,
): LogEntry {
  const entry: LogEntry = {
    id: nextLogId++,
    timestamp: new Date().toISOString(),
    level,
    source,
    message,
    ...extra,
  };
  logs.unshift(entry);
  if (logs.length > MAX_LOGS) logs.pop();

  const payload = `data: ${JSON.stringify(entry)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
  return entry;
}

export function recordHttpRequest(
  method: string,
  path: string,
  statusCode: number,
  durationMs: number,
): void {
  totalRequests += 1;
  windowRequests += 1;
  if (statusCode >= 500) totalErrors += 1;

  latencies.push(durationMs);
  if (latencies.length > MAX_LATENCIES) latencies.shift();
  windowLatencies.push(durationMs);

  const normalizedRoute = path.replace(/\/\d+(\/|$)/g, '/:id$1').split('?')[0];
  routeCounts.set(normalizedRoute, (routeCounts.get(normalizedRoute) || 0) + 1);

  if (path.startsWith('/api/') && !path.startsWith('/api/infra/')) {
    const level: 'INFO' | 'WARN' | 'ERROR' =
      statusCode >= 500 ? 'ERROR' : statusCode >= 400 ? 'WARN' : 'INFO';
    recordLog(level, 'HTTP', `${method} ${path} -> ${statusCode} (${durationMs.toFixed(1)}ms)`, {
      method,
      path,
      statusCode,
      durationMs: Number(durationMs.toFixed(2)),
    });
  }
}

export function addSseClient(res: Response): void {
  sseClients.add(res);
  res.on('close', () => {
    sseClients.delete(res);
  });
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

function captureSnapshotPoint(): void {
  const mem = process.memoryUsage();
  const avg =
    windowLatencies.length > 0
      ? windowLatencies.reduce((a, b) => a + b, 0) / windowLatencies.length
      : latencies.length > 0
        ? latencies.slice(-10).reduce((a, b) => a + b, 0) / Math.min(10, latencies.length)
        : 0;
  const p95 = percentile(windowLatencies.length > 0 ? windowLatencies : latencies.slice(-20), 95);
  const now = new Date();
  const label = now.toTimeString().slice(0, 8);
  series.push({
    time: label,
    avgMs: Number(avg.toFixed(2)),
    p95Ms: Number(p95.toFixed(2)),
    requests: windowRequests,
    heapMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(2)),
  });
  if (series.length > MAX_SERIES) series.shift();
  windowRequests = 0;
  windowLatencies = [];
}

// Capture a live sample every 10s so charts reflect genuine Node runtime history
captureSnapshotPoint();
const samplerTimer = setInterval(captureSnapshotPoint, 10_000);
if (typeof samplerTimer.unref === 'function') samplerTimer.unref();

export function getRecentLogs(limit = 80, level?: string): LogEntry[] {
  const filtered = level && level !== 'ALL' ? logs.filter((l) => l.level === level) : logs;
  return filtered.slice(0, limit);
}

export function getTelemetrySnapshot(dbMeta: {
  fileSizeBytes: number;
  totalRows: number;
  openAlerts: number;
  auditCount: number;
}) {
  const mem = process.memoryUsage();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;
  const cpus = os.cpus();
  const loadAvg = os.loadavg();
  const avgLatency =
    latencies.length > 0 ? latencies.reduce((a, b) => a + b, 0) / latencies.length : 0;
  const p95Latency = percentile(latencies, 95);

  const topRoutes = Array.from(routeCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([route, count]) => ({ route, count }));

  return {
    collectedAt: new Date().toISOString(),
    runtime: {
      nodeVersion: process.version,
      platform: `${os.platform()} ${os.arch()}`,
      hostname: os.hostname(),
      uptimeSeconds: Math.floor(process.uptime()),
      cpuCores: cpus.length,
      cpuModel: cpus[0]?.model || 'N/A',
      loadAvg1m: Number(loadAvg[0].toFixed(2)),
      loadAvg5m: Number(loadAvg[1].toFixed(2)),
      rssMb: Number((mem.rss / (1024 * 1024)).toFixed(2)),
      heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(2)),
      heapTotalMb: Number((mem.heapTotal / (1024 * 1024)).toFixed(2)),
      hostMemUsedGb: Number((usedMem / (1024 * 1024 * 1024)).toFixed(2)),
      hostMemTotalGb: Number((totalMem / (1024 * 1024 * 1024)).toFixed(2)),
      hostMemPct: Number(((usedMem / totalMem) * 100).toFixed(1)),
    },
    http: {
      totalRequests,
      totalErrors,
      errorRatePct: totalRequests > 0 ? Number(((totalErrors / totalRequests) * 100).toFixed(2)) : 0,
      avgLatencyMs: Number(avgLatency.toFixed(2)),
      p95LatencyMs: Number(p95Latency.toFixed(2)),
      topRoutes,
    },
    database: dbMeta,
    series: [...series],
    logs: getRecentLogs(60),
  };
}

export function formatPrometheusMetrics(dbMeta: {
  fileSizeBytes: number;
  totalRows: number;
  openAlerts: number;
  auditCount: number;
}): string {
  const mem = process.memoryUsage();
  const avgLatency =
    latencies.length > 0 ? latencies.reduce((a, b) => a + b, 0) / latencies.length : 0;
  const p95Latency = percentile(latencies, 95);
  const lines = [
    '# HELP custobase_process_uptime_seconds Node.js process uptime in seconds',
    '# TYPE custobase_process_uptime_seconds gauge',
    `custobase_process_uptime_seconds ${Math.floor(process.uptime())}`,
    '# HELP custobase_process_memory_rss_bytes Resident set size in bytes',
    '# TYPE custobase_process_memory_rss_bytes gauge',
    `custobase_process_memory_rss_bytes ${mem.rss}`,
    '# HELP custobase_process_heap_used_bytes V8 heap used in bytes',
    '# TYPE custobase_process_heap_used_bytes gauge',
    `custobase_process_heap_used_bytes ${mem.heapUsed}`,
    '# HELP custobase_http_requests_total Total HTTP API requests served',
    '# TYPE custobase_http_requests_total counter',
    `custobase_http_requests_total ${totalRequests}`,
    '# HELP custobase_http_errors_total Total HTTP 5xx errors',
    '# TYPE custobase_http_errors_total counter',
    `custobase_http_errors_total ${totalErrors}`,
    '# HELP custobase_http_request_duration_avg_ms Average HTTP request latency in milliseconds',
    '# TYPE custobase_http_request_duration_avg_ms gauge',
    `custobase_http_request_duration_avg_ms ${avgLatency.toFixed(2)}`,
    '# HELP custobase_http_request_duration_p95_ms 95th percentile HTTP request latency in milliseconds',
    '# TYPE custobase_http_request_duration_p95_ms gauge',
    `custobase_http_request_duration_p95_ms ${p95Latency.toFixed(2)}`,
    '# HELP custobase_sqlite_file_size_bytes SQLite database file size on disk',
    '# TYPE custobase_sqlite_file_size_bytes gauge',
    `custobase_sqlite_file_size_bytes ${dbMeta.fileSizeBytes}`,
    '# HELP custobase_sqlite_rows_total Total logical rows across core tables',
    '# TYPE custobase_sqlite_rows_total gauge',
    `custobase_sqlite_rows_total ${dbMeta.totalRows}`,
    '# HELP custobase_price_alerts_open Active unacknowledged price threshold alerts',
    '# TYPE custobase_price_alerts_open gauge',
    `custobase_price_alerts_open ${dbMeta.openAlerts}`,
    '# HELP custobase_audit_logs_total Total audit log rows stored',
    '# TYPE custobase_audit_logs_total gauge',
    `custobase_audit_logs_total ${dbMeta.auditCount}`,
  ];
  return lines.join('\n') + '\n';
}
