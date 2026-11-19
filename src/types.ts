export type UserRole = 'admin' | 'funcionario';

export interface AuthUser {
  uid: string;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  workspaceOwnerId?: string;
  photoURL?: string | null;
  createdAt?: string;
}

export interface FsWorkspaceMeta {
  id: string;
  seeded: boolean;
  ownerId: string;
  memberIds: string[];
  retentionAuditDays: number;
  retentionAlertsDays: number;
  retentionBackupsDays: number;
  lastRetentionRunAt: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface CategoryRow {
  id: string;
  name: string;
  description: string;
  alert_threshold_pct: number;
  sort_order: number;
  ownerId?: string;
  memberIds?: string[];
}

export interface FsIngredientDoc {
  id: string;
  sku: string;
  name: string;
  categoryId: string;
  categoryName: string;
  categorySortOrder: number;
  unit: string;
  supplier: string;
  packageSize: number;
  baseCost: number | null;
  alertThresholdPct: number;
  prices: Record<string, number>;
  active: boolean;
  sortOrder: number;
  ownerId: string;
  memberIds: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface IngredientMatrixRow {
  id: string;
  sku: string;
  name: string;
  category_id: string;
  category_name: string;
  category_sort_order: number;
  sort_order: number;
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
  id: string;
  name: string;
  ingredientCount: number;
  avgMomPct: number;
  avg12mPct: number;
  thresholdPct: number;
}

export interface PriceAlertRow {
  id: string;
  ingredient_id: string;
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
  created_by_uid?: string;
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

export interface FsRecipeItem {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  quantity: number;
  lossFactorPct: number;
}

export interface FsRecipeDoc {
  id: string;
  name: string;
  category: string;
  yieldPortions: number;
  prepMinutes: number;
  laborOverhead: number;
  notes: string;
  items: FsRecipeItem[];
  ownerId: string;
  memberIds: string[];
}

export interface RecipeItemDetail {
  id: string;
  recipe_id: string;
  ingredient_id: string;
  ingredient_name: string;
  unit: string;
  quantity: number;
  loss_factor_pct: number;
  currentUnitPrice: number;
  currentCost: number;
  baseCost: number;
}

export interface RecipeDetail {
  id: string;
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

export interface FsProductDoc {
  id: string;
  sku: string;
  name: string;
  recipeId: string | null;
  sellingPrice: number;
  packagingCost: number;
  targetMarginPct: number;
  monthlyVolume: number;
  ownerId: string;
  memberIds: string[];
}

export interface ProductDetail {
  id: string;
  sku: string;
  name: string;
  recipe_id: string | null;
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
  id: string;
  transaction_date: string;
  category_id: string;
  category_name: string;
  ingredient_id: string | null;
  ingredient_name: string | null;
  user_id: string;
  user_name: string;
  type: 'compra' | 'ajuste' | 'receita';
  quantity: number;
  unit_amount: number;
  total_amount: number;
  notes: string;
  created_at: string;
}

export interface BackupHistoryRow {
  id: string;
  destination: 'google_drive' | 'json_snapshot';
  filename: string;
  size_bytes: number;
  drive_file_id: string | null;
  checksum_sha256: string;
  created_by: string;
  created_at: string;
}

export interface AuditLogRow {
  id: string;
  table_name: string;
  record_id: string | null;
  action: string;
  user_id: string;
  user_email: string;
  summary: string;
  created_at: string;
}

export interface WorkspaceCollections {
  meta: FsWorkspaceMeta | null;
  categories: CategoryRow[];
  ingredients: FsIngredientDoc[];
  recipes: FsRecipeDoc[];
  products: FsProductDoc[];
  alerts: PriceAlertRow[];
  transactions: TransactionRow[];
  auditLogs: AuditLogRow[];
  backupHistory: BackupHistoryRow[];
  users: AuthUser[];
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
