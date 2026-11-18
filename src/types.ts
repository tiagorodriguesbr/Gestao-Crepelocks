export type UserRole = 'admin' | 'funcionario';

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  mfaEnabled: boolean;
  createdAt?: string;
}

export interface CategoryRow {
  id: number;
  name: string;
  description: string;
  alert_threshold_pct: number;
}

export interface IngredientMatrixRow {
  id: number;
  sku: string;
  name: string;
  category_id: number;
  category_name: string;
  unit: string;
  supplier: string;
  package_size: number;
  base_cost: number | null;
  alert_threshold_pct: number;
  prices: Record<string, number>;
  currentPrice: number | null;
  previousPrice: number;
  basePrice: number;
  momPct: number;
  trailing12mPct: number;
  status: 'critico' | 'atencao' | 'estavel' | 'queda' | 'sem_cotacao';
}

export interface MonthlySeriesPoint {
  yearMonth: string;
  label: string;
  indexBase100: number;
  momPct: number;
  accumPct: number;
  basketSum: number;
}

export interface CategoryInflationStat {
  id: number;
  name: string;
  ingredientCount: number;
  avgMomPct: number;
  avg12mPct: number;
  thresholdPct: number;
}

export interface PriceAlertRow {
  id: number;
  ingredient_id: number;
  ingredient_name: string;
  sku: string;
  unit?: string;
  category_name: string;
  year_month: string;
  previous_price: number;
  current_price: number;
  variation_pct: number;
  threshold_pct: number;
  severity: 'aviso' | 'critico';
  status: 'aberto' | 'reconhecido' | 'resolvido';
  notified_channels: string;
  created_at: string;
}

export interface DashboardPayload {
  latestMonth: string;
  kpis: {
    momInflationPct: number;
    trailing12mInflationPct: number;
    trackedIngredients: number;
    openAlerts: number;
    avgCmvPct: number;
    productsBelowMargin: number;
  };
  monthlySeries: MonthlySeriesPoint[];
  byCategory: CategoryInflationStat[];
  topRisers: IngredientMatrixRow[];
  top12mRisers: IngredientMatrixRow[];
  alerts: PriceAlertRow[];
  categories: CategoryRow[];
}

export interface RecipeItemDetail {
  id: number;
  recipe_id: number;
  ingredient_id: number;
  ingredient_name: string;
  unit: string;
  quantity: number;
  loss_factor_pct: number;
  currentUnitPrice: number;
  currentCost: number;
  baseCost: number;
}

export interface RecipeDetail {
  id: number;
  name: string;
  category: string;
  yield_portions: number;
  prep_minutes: number;
  labor_overhead: number;
  notes: string;
  ingredientsTotal: number;
  totalBatchCost: number;
  costPerPortion: number;
  baseCostPerPortion: number;
  inflation12mPct: number;
  items: RecipeItemDetail[];
}

export interface ProductDetail {
  id: number;
  sku: string;
  name: string;
  recipe_id: number | null;
  selling_price: number;
  packaging_cost: number;
  target_margin_pct: number;
  monthly_volume: number;
  recipeCost: number;
  totalCmv: number;
  grossMarginPct: number;
  baseMarginPct: number;
  marginDeltaPts: number;
  suggestedPrice: number;
  monthlyRevenue: number;
  monthlyCmv: number;
  belowTarget: boolean;
}

export interface TransactionRow {
  id: number;
  transaction_date: string;
  category_id: number;
  category_name: string;
  ingredient_id: number | null;
  ingredient_name: string | null;
  user_id: number;
  user_name: string;
  type: 'compra' | 'ajuste' | 'receita';
  quantity: number;
  unit_amount: number;
  total_amount: number;
  notes: string;
  created_at: string;
}

export interface WebhookConfigRow {
  id: number;
  provider: 'slack' | 'teams' | 'discord' | 'telegram' | 'custom';
  label: string;
  webhook_url: string;
  min_severity: 'aviso' | 'critico';
  enabled: number;
  last_tested_at: string | null;
  last_status: string | null;
}

export interface BackupHistoryRow {
  id: number;
  destination: 'local_sqlite' | 'google_drive' | 'json_snapshot';
  filename: string;
  size_bytes: number;
  drive_file_id: string | null;
  checksum_sha256: string;
  created_by: string;
  created_at: string;
}

export interface AuditLogRow {
  id: number;
  table_name: string;
  record_id: number | null;
  action: string;
  user_id: number | null;
  user_email: string;
  old_values: string | null;
  new_values: string | null;
  created_at: string;
}

export interface RetentionPolicyRow {
  id: number;
  target_table: string;
  retention_days: number;
  auto_backup_before_purge: number;
  last_run_at: string | null;
  updated_at: string;
}

export type ActiveTab =
  | 'overview'
  | 'spreadsheet'
  | 'recipes'
  | 'alerts'
  | 'sync'
  | 'database'
  | 'infra'
  | 'access';
