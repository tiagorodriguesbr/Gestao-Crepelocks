import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type {
  DashboardPayload,
  IngredientMatrixRow,
  ProductDetail,
  PriceAlertRow,
  RecipeDetail,
} from '../types';
import { formatCurrencyBRL, formatMonthShort, formatPercentSigned } from './api';

export function exportComparativePdf(params: {
  title?: string;
  months: string[];
  rows: IngredientMatrixRow[];
  dashboard?: DashboardPayload | null;
  products?: ProductDetail[];
  alerts?: PriceAlertRow[];
}): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const nowStr = new Date().toLocaleString('pt-BR');

  doc.setFillColor(4, 120, 87);
  doc.rect(0, 0, doc.internal.pageSize.getWidth(), 56, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.text(params.title || 'CustoBase — Relatório Financeiro e Inflação de Ingredientes (12 Meses)', 36, 30);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(`Gerado em ${nowStr} · Base SQLite Local Normalizada`, 36, 45);

  doc.setTextColor(15, 23, 42);
  let y = 76;

  if (params.dashboard) {
    const k = params.dashboard.kpis;
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text('Resumo Executivo Mensal e 12 Meses', 36, y);
    y += 10;
    autoTable(doc, {
      startY: y,
      head: [['Inflação Mensal (MoM)', 'Inflação Acumulada (12M)', 'Ingredientes Ativos', 'Alertas Abertos', 'CMV Médio', 'Produtos Abaixo da Meta']],
      body: [[
        formatPercentSigned(k.momInflationPct),
        formatPercentSigned(k.trailing12mInflationPct),
        String(k.trackedIngredients),
        String(k.openAlerts),
        `${k.avgCmvPct.toFixed(1)}%`,
        String(k.productsBelowMargin),
      ]],
      styles: { fontSize: 9, halign: 'center' },
      headStyles: { fillColor: [15, 23, 42], textColor: 255 },
      margin: { left: 36, right: 36 },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 20;
  }

  // Last 6 visible months + Base + MoM + 12m for clean fit on landscape A4
  const recentMonths = params.months.slice(-6);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text('Matriz Comparativa de Custos Oficiais (R$ por unidade)', 36, y);

  autoTable(doc, {
    startY: y + 8,
    head: [[
      'SKU',
      'Ingrediente',
      'Categoria',
      'Un.',
      'Custo Base',
      ...recentMonths.map(formatMonthShort),
      'Var. Mês',
      'Var. 12M',
    ]],
    body: params.rows.map((r) => [
      r.sku,
      r.name,
      r.category_name,
      r.unit,
      r.base_cost !== null ? formatCurrencyBRL(r.base_cost) : '—',
      ...recentMonths.map((m) => (r.prices[m] !== undefined ? formatCurrencyBRL(r.prices[m]) : '—')),
      r.status === 'sem_cotacao' ? 'Sem cotação' : formatPercentSigned(r.momPct),
      r.status === 'sem_cotacao' ? '—' : formatPercentSigned(r.trailing12mPct),
    ]),
    styles: { fontSize: 7, cellPadding: 3.5 },
    headStyles: { fillColor: [4, 120, 87], textColor: 255 },
    columnStyles: {
      0: { cellWidth: 44 },
      1: { cellWidth: 120 },
      2: { cellWidth: 78 },
      3: { cellWidth: 24, halign: 'center' },
      4: { halign: 'right' },
    },
    margin: { left: 32, right: 32 },
  });

  if (params.products && params.products.length > 0) {
    doc.addPage('a4', 'landscape');
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.text('Impacto no CMV e Margem de Produtos', 36, 40);
    autoTable(doc, {
      startY: 50,
      head: [['SKU', 'Produto', 'Custo Receita', 'Embalagem', 'CMV Total', 'Preço Venda', 'Margem Atual', 'Meta', 'Preço Sugerido']],
      body: params.products.map((p) => [
        p.sku,
        p.name,
        formatCurrencyBRL(p.recipeCost),
        formatCurrencyBRL(p.packaging_cost),
        formatCurrencyBRL(p.totalCmv),
        formatCurrencyBRL(p.selling_price),
        `${p.grossMarginPct.toFixed(1)}%`,
        `${p.target_margin_pct.toFixed(1)}%`,
        formatCurrencyBRL(p.suggestedPrice),
      ]),
      styles: { fontSize: 8.5 },
      headStyles: { fillColor: [15, 23, 42], textColor: 255 },
      margin: { left: 36, right: 36 },
    });
  }

  doc.save(`CustoBase_Relatorio_Inflacao_${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function exportFinancialExcel(params: {
  months: string[];
  rows: IngredientMatrixRow[];
  dashboard?: DashboardPayload | null;
  recipes?: RecipeDetail[];
  products?: ProductDetail[];
  alerts?: PriceAlertRow[];
}): void {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Executive Summary
  if (params.dashboard) {
    const k = params.dashboard.kpis;
    const summaryData = [
      ['CustoBase — Relatório Financeiro Mensal e Inflação 12 Meses'],
      ['Gerado em', new Date().toLocaleString('pt-BR')],
      ['Competência Mais Recente', params.dashboard.latestMonth],
      [],
      ['Indicador', 'Valor'],
      ['Inflação Mensal (MoM %)', k.momInflationPct],
      ['Inflação Acumulada 12 Meses (%)', k.trailing12mInflationPct],
      ['Ingredientes Monitorados', k.trackedIngredients],
      ['Alertas de Margem Abertos', k.openAlerts],
      ['CMV Médio (%)', k.avgCmvPct],
      ['Produtos Abaixo da Margem Meta', k.productsBelowMargin],
    ];
    const wsSummary = XLSX.utils.aoa_to_sheet(summaryData);
    XLSX.utils.book_append_sheet(wb, wsSummary, 'Resumo Financeiro');
  }

  // Sheet 2: 12-Month Cost Matrix
  const matrixRows = params.rows.map((r) => {
    const record: Record<string, string | number> = {
      SKU: r.sku,
      Ingrediente: r.name,
      Categoria: r.category_name,
      Unidade: r.unit,
      'Custo Base (R$)': r.base_cost ?? '',
      Fornecedor: r.supplier,
      'Margem Alerta (%)': r.alert_threshold_pct,
    };
    for (const m of params.months) {
      record[formatMonthShort(m)] = r.prices[m] ?? '';
    }
    record['Variação Mensal (%)'] = r.status === 'sem_cotacao' ? '' : r.momPct;
    record['Inflação 12 Meses (%)'] = r.status === 'sem_cotacao' ? '' : r.trailing12mPct;
    return record;
  });
  const wsMatrix = XLSX.utils.json_to_sheet(matrixRows);
  XLSX.utils.book_append_sheet(wb, wsMatrix, 'Cotações 12 Meses');

  // Sheet 3: Products & CMV
  if (params.products && params.products.length > 0) {
    const prodSheet = params.products.map((p) => ({
      SKU: p.sku,
      Produto: p.name,
      'Custo Receita (R$)': p.recipeCost,
      'Embalagem (R$)': p.packaging_cost,
      'CMV Total (R$)': p.totalCmv,
      'Preço Venda (R$)': p.selling_price,
      'Margem Atual (%)': p.grossMarginPct,
      'Margem Meta (%)': p.target_margin_pct,
      'Preço Sugerido (R$)': p.suggestedPrice,
      'Volume Mensal': p.monthly_volume,
      'Receita Mensal (R$)': p.monthlyRevenue,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(prodSheet), 'Produtos e CMV');
  }

  // Sheet 4: Alerts
  if (params.alerts && params.alerts.length > 0) {
    const alertSheet = params.alerts.map((a) => ({
      Ingrediente: a.ingredient_name,
      Categoria: a.category_name,
      Competência: a.year_month,
      'Preço Anterior (R$)': a.previous_price,
      'Preço Atual (R$)': a.current_price,
      'Variação (%)': a.variation_pct,
      'Limite (%)': a.threshold_pct,
      Severidade: a.severity,
      Status: a.status,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(alertSheet), 'Alertas de Margem');
  }

  XLSX.writeFile(wb, `CustoBase_Relatorio_Mensal_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export async function parseLocalSpreadsheetFile(
  file: File,
): Promise<{ sheetName: string; rows: (string | number)[][] }> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array' });
  const sheetName = wb.SheetNames[0];
  const sheet = wb.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json<(string | number)[]>(sheet, { header: 1, defval: '' });
  return { sheetName, rows };
}

export function exportCompliancePdf(telemetry: {
  collectedAt: string;
  runtime: {
    nodeVersion: string;
    platform: string;
    uptimeSeconds: number;
    cpuCores: number;
    rssMb: number;
    heapUsedMb: number;
    hostMemPct: number;
  };
  http: {
    totalRequests: number;
    totalErrors: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
  };
  database: {
    fileSizeBytes: number;
    totalRows: number;
    openAlerts: number;
    auditCount: number;
  };
}): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, doc.internal.pageSize.getWidth(), 56, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text('CustoBase — Relatório de Conformidade e Capacidade', 36, 30);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(`Coletado em ${new Date(telemetry.collectedAt).toLocaleString('pt-BR')}`, 36, 44);

  autoTable(doc, {
    startY: 76,
    head: [['Métrica de Infraestrutura', 'Valor Medido']],
    body: [
      ['Runtime Node.js / Plataforma', `${telemetry.runtime.nodeVersion} · ${telemetry.runtime.platform}`],
      ['Tempo de Atividade (Uptime)', `${telemetry.runtime.uptimeSeconds} s`],
      ['Memória RSS / Heap Utilizado', `${telemetry.runtime.rssMb} MB / ${telemetry.runtime.heapUsedMb} MB`],
      ['Uso de RAM do Host', `${telemetry.runtime.hostMemPct}% (${telemetry.runtime.cpuCores} vCPUs)`],
      ['Total de Requisições API / Erros 5xx', `${telemetry.http.totalRequests} / ${telemetry.http.totalErrors}`],
      ['Latência Média / P95', `${telemetry.http.avgLatencyMs} ms / ${telemetry.http.p95LatencyMs} ms`],
      ['Tamanho Banco SQLite em Disco', `${(telemetry.database.fileSizeBytes / 1024).toFixed(1)} KB`],
      ['Total de Registros / Logs de Auditoria', `${telemetry.database.totalRows} / ${telemetry.database.auditCount}`],
      ['Alertas de Margem em Aberto', String(telemetry.database.openAlerts)],
    ],
    headStyles: { fillColor: [4, 120, 87], textColor: 255 },
    margin: { left: 36, right: 36 },
  });

  doc.save(`CustoBase_Conformidade_Capacidade_${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
