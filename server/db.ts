import fs from 'fs';
import path from 'path';
import initSqlJs from 'sql.js';
import type { Database, SqlJsStatic, SqlValue } from 'sql.js';
import { hashPassword, generateTotpSecret, sha256Hex } from './security.ts';
import { recordLog } from './metrics.ts';

const DB_FILE_PATH = path.resolve(
  process.cwd(),
  process.env.SQLITE_DB_PATH || './data/custobase.sqlite',
);

export const MONTHS_12 = [
  '2025-12',
  '2026-01',
  '2026-02',
  '2026-03',
  '2026-04',
  '2026-05',
  '2026-06',
  '2026-07',
  '2026-08',
  '2026-09',
  '2026-10',
  '2026-11',
];

export const SCHEMA_DDL = `-- ============================================================================
-- CustoBase — Esquema Relacional Normalizado (SQLite 3)
-- Integridade Referencial (FOREIGN KEY), Precisão Monetária NUMERIC(12,4),
-- Restrições CHECK Positivas, Particionamento Anual de Cotações,
-- Índices Compostos em Data/Categoria, Triggers de updated_at e Auditoria ACID.
-- ============================================================================

PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'funcionario')),
  mfa_enabled INTEGER NOT NULL DEFAULT 0 CHECK (mfa_enabled IN (0, 1)),
  mfa_secret TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  alert_threshold_pct NUMERIC(6,2) NOT NULL DEFAULT 5.00 CHECK (alert_threshold_pct > 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ingredients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category_id INTEGER NOT NULL,
  unit TEXT NOT NULL DEFAULT 'kg',
  supplier TEXT NOT NULL DEFAULT 'Fornecedor Oficial',
  package_size NUMERIC(12,4) NOT NULL DEFAULT 1.0000 CHECK (package_size > 0),
  base_cost NUMERIC(12,4) CHECK (base_cost IS NULL OR base_cost > 0),
  alert_threshold_pct NUMERIC(6,2) NOT NULL DEFAULT 5.00 CHECK (alert_threshold_pct > 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (category_id) REFERENCES categories(id) ON UPDATE CASCADE ON DELETE RESTRICT
);

-- Particionamento horizontal por ano para tabelas de alto volume de cotações
CREATE TABLE IF NOT EXISTS quotations_2025 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ingredient_id INTEGER NOT NULL,
  category_id INTEGER NOT NULL,
  quote_date TEXT NOT NULL CHECK (quote_date LIKE '2025-%'),
  year_month TEXT NOT NULL CHECK (year_month LIKE '2025-%'),
  unit_price NUMERIC(12,4) NOT NULL CHECK (unit_price > 0),
  supplier TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (ingredient_id, year_month),
  FOREIGN KEY (ingredient_id) REFERENCES ingredients(id) ON DELETE CASCADE,
  FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS quotations_2026 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ingredient_id INTEGER NOT NULL,
  category_id INTEGER NOT NULL,
  quote_date TEXT NOT NULL CHECK (quote_date LIKE '2026-%'),
  year_month TEXT NOT NULL CHECK (year_month LIKE '2026-%'),
  unit_price NUMERIC(12,4) NOT NULL CHECK (unit_price > 0),
  supplier TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (ingredient_id, year_month),
  FOREIGN KEY (ingredient_id) REFERENCES ingredients(id) ON DELETE CASCADE,
  FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE VIEW IF NOT EXISTS v_monthly_quotations AS
  SELECT id, ingredient_id, category_id, quote_date, year_month, unit_price, supplier, notes, created_by, created_at, updated_at, 'quotations_2025' AS partition_name
  FROM quotations_2025
  UNION ALL
  SELECT id, ingredient_id, category_id, quote_date, year_month, unit_price, supplier, notes, created_by, created_at, updated_at, 'quotations_2026' AS partition_name
  FROM quotations_2026;

CREATE TABLE IF NOT EXISTS recipes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT 'Produção',
  yield_portions NUMERIC(10,2) NOT NULL DEFAULT 1.00 CHECK (yield_portions > 0),
  prep_minutes INTEGER NOT NULL DEFAULT 30 CHECK (prep_minutes >= 0),
  labor_overhead NUMERIC(12,2) NOT NULL DEFAULT 0.00 CHECK (labor_overhead >= 0),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS recipe_ingredients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id INTEGER NOT NULL,
  ingredient_id INTEGER NOT NULL,
  quantity NUMERIC(12,4) NOT NULL CHECK (quantity > 0),
  loss_factor_pct NUMERIC(5,2) NOT NULL DEFAULT 0.00 CHECK (loss_factor_pct >= 0 AND loss_factor_pct < 100),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (recipe_id, ingredient_id),
  FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE,
  FOREIGN KEY (ingredient_id) REFERENCES ingredients(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  recipe_id INTEGER,
  selling_price NUMERIC(12,2) NOT NULL CHECK (selling_price > 0),
  packaging_cost NUMERIC(12,2) NOT NULL DEFAULT 0.00 CHECK (packaging_cost >= 0),
  target_margin_pct NUMERIC(5,2) NOT NULL DEFAULT 60.00 CHECK (target_margin_pct > 0 AND target_margin_pct < 100),
  monthly_volume INTEGER NOT NULL DEFAULT 100 CHECK (monthly_volume >= 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transaction_date TEXT NOT NULL,
  category_id INTEGER NOT NULL,
  ingredient_id INTEGER,
  user_id INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('compra', 'ajuste', 'receita')),
  quantity NUMERIC(12,4) NOT NULL CHECK (quantity > 0),
  unit_amount NUMERIC(12,4) NOT NULL CHECK (unit_amount > 0),
  total_amount NUMERIC(12,2) NOT NULL CHECK (total_amount > 0),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT,
  FOREIGN KEY (ingredient_id) REFERENCES ingredients(id) ON DELETE SET NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS price_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ingredient_id INTEGER NOT NULL,
  year_month TEXT NOT NULL,
  previous_price NUMERIC(12,4) NOT NULL CHECK (previous_price > 0),
  current_price NUMERIC(12,4) NOT NULL CHECK (current_price > 0),
  variation_pct NUMERIC(8,2) NOT NULL,
  threshold_pct NUMERIC(6,2) NOT NULL CHECK (threshold_pct > 0),
  severity TEXT NOT NULL CHECK (severity IN ('aviso', 'critico')),
  status TEXT NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'reconhecido', 'resolvido')),
  notified_channels TEXT NOT NULL DEFAULT 'painel',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (ingredient_id) REFERENCES ingredients(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  table_name TEXT NOT NULL,
  record_id INTEGER,
  action TEXT NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE', 'BACKUP', 'IMPORT', 'LOGIN', 'RETENTION')),
  user_id INTEGER,
  user_email TEXT NOT NULL DEFAULT 'sistema',
  old_values TEXT,
  new_values TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS retention_policies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_table TEXT NOT NULL UNIQUE,
  retention_days INTEGER NOT NULL CHECK (retention_days >= 7),
  auto_backup_before_purge INTEGER NOT NULL DEFAULT 1 CHECK (auto_backup_before_purge IN (0, 1)),
  last_run_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS webhook_configs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL CHECK (provider IN ('slack', 'teams', 'discord', 'telegram', 'custom')),
  label TEXT NOT NULL,
  webhook_url TEXT NOT NULL,
  min_severity TEXT NOT NULL DEFAULT 'aviso' CHECK (min_severity IN ('aviso', 'critico')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  last_tested_at TEXT,
  last_status TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS backup_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  destination TEXT NOT NULL CHECK (destination IN ('local_sqlite', 'google_drive', 'json_snapshot')),
  filename TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  drive_file_id TEXT,
  checksum_sha256 TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT 'sistema',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Índices em todas as tabelas (foco em data, categoria e chaves estrangeiras)
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_categories_name ON categories(name);
CREATE INDEX IF NOT EXISTS idx_ingredients_category ON ingredients(category_id);
CREATE INDEX IF NOT EXISTS idx_ingredients_name ON ingredients(name);
CREATE INDEX IF NOT EXISTS idx_q2025_date ON quotations_2025(quote_date);
CREATE INDEX IF NOT EXISTS idx_q2025_ym ON quotations_2025(year_month);
CREATE INDEX IF NOT EXISTS idx_q2025_category ON quotations_2025(category_id);
CREATE INDEX IF NOT EXISTS idx_q2025_ing_ym ON quotations_2025(ingredient_id, year_month);
CREATE INDEX IF NOT EXISTS idx_q2026_date ON quotations_2026(quote_date);
CREATE INDEX IF NOT EXISTS idx_q2026_ym ON quotations_2026(year_month);
CREATE INDEX IF NOT EXISTS idx_q2026_category ON quotations_2026(category_id);
CREATE INDEX IF NOT EXISTS idx_q2026_ing_ym ON quotations_2026(ingredient_id, year_month);
CREATE INDEX IF NOT EXISTS idx_recipes_category ON recipes(category);
CREATE INDEX IF NOT EXISTS idx_ri_recipe ON recipe_ingredients(recipe_id);
CREATE INDEX IF NOT EXISTS idx_ri_ingredient ON recipe_ingredients(ingredient_id);
CREATE INDEX IF NOT EXISTS idx_products_recipe ON products(recipe_id);
CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(transaction_date);
CREATE INDEX IF NOT EXISTS idx_tx_category ON transactions(category_id);
CREATE INDEX IF NOT EXISTS idx_tx_cat_date ON transactions(category_id, transaction_date);
CREATE INDEX IF NOT EXISTS idx_tx_user ON transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_alerts_status_date ON price_alerts(status, created_at);
CREATE INDEX IF NOT EXISTS idx_alerts_ingredient ON price_alerts(ingredient_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_table_action ON audit_logs(table_name, action);
CREATE INDEX IF NOT EXISTS idx_retention_table ON retention_policies(target_table);
CREATE INDEX IF NOT EXISTS idx_webhooks_enabled ON webhook_configs(enabled);
CREATE INDEX IF NOT EXISTS idx_backup_created ON backup_history(created_at);

-- Triggers automáticos para carimbo de data/hora updated_at
CREATE TRIGGER IF NOT EXISTS trg_users_updated AFTER UPDATE ON users
BEGIN UPDATE users SET updated_at = datetime('now') WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS trg_categories_updated AFTER UPDATE ON categories
BEGIN UPDATE categories SET updated_at = datetime('now') WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS trg_ingredients_updated AFTER UPDATE ON ingredients
BEGIN UPDATE ingredients SET updated_at = datetime('now') WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS trg_q2025_updated AFTER UPDATE ON quotations_2025
BEGIN UPDATE quotations_2025 SET updated_at = datetime('now') WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS trg_q2026_updated AFTER UPDATE ON quotations_2026
BEGIN UPDATE quotations_2026 SET updated_at = datetime('now') WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS trg_recipes_updated AFTER UPDATE ON recipes
BEGIN UPDATE recipes SET updated_at = datetime('now') WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS trg_products_updated AFTER UPDATE ON products
BEGIN UPDATE products SET updated_at = datetime('now') WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS trg_transactions_updated AFTER UPDATE ON transactions
BEGIN UPDATE transactions SET updated_at = datetime('now') WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS trg_alerts_updated AFTER UPDATE ON price_alerts
BEGIN UPDATE price_alerts SET updated_at = datetime('now') WHERE id = NEW.id; END;

-- Triggers de auditoria automática em transações e cotações
CREATE TRIGGER IF NOT EXISTS trg_audit_tx_insert AFTER INSERT ON transactions
BEGIN
  INSERT INTO audit_logs (table_name, record_id, action, user_id, new_values)
  VALUES ('transactions', NEW.id, 'INSERT', NEW.user_id,
    json_object('date', NEW.transaction_date, 'type', NEW.type, 'total_amount', NEW.total_amount, 'category_id', NEW.category_id));
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_q2026_update AFTER UPDATE OF unit_price ON quotations_2026
BEGIN
  INSERT INTO audit_logs (table_name, record_id, action, user_id, old_values, new_values)
  VALUES ('quotations_2026', NEW.id, 'UPDATE', NEW.created_by,
    json_object('year_month', OLD.year_month, 'unit_price', OLD.unit_price),
    json_object('year_month', NEW.year_month, 'unit_price', NEW.unit_price));
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_ingredients_delete AFTER DELETE ON ingredients
BEGIN
  INSERT INTO audit_logs (table_name, record_id, action, old_values)
  VALUES ('ingredients', OLD.id, 'DELETE', json_object('sku', OLD.sku, 'name', OLD.name));
END;
`;

let SQL: SqlJsStatic | null = null;
let db: Database | null = null;

function persistToDisk(): void {
  if (!db) return;
  const dir = path.dirname(DB_FILE_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const data = db.export();
  const tmpPath = `${DB_FILE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, Buffer.from(data));
  fs.renameSync(tmpPath, DB_FILE_PATH);
}

export function queryAll<T = Record<string, unknown>>(
  sql: string,
  params: SqlValue[] = [],
): T[] {
  if (!db) throw new Error('Database not initialized');
  const stmt = db.prepare(sql);
  try {
    if (params.length > 0) stmt.bind(params);
    const rows: T[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as T);
    }
    return rows;
  } finally {
    stmt.free();
  }
}

export function queryOne<T = Record<string, unknown>>(
  sql: string,
  params: SqlValue[] = [],
): T | null {
  const rows = queryAll<T>(sql, params);
  return rows.length > 0 ? rows[0] : null;
}

export function runStatement(sql: string, params: SqlValue[] = []): { lastInsertRowid: number; changes: number } {
  if (!db) throw new Error('Database not initialized');
  db.run(sql, params);
  const idRow = queryOne<{ id: number }>('SELECT last_insert_rowid() AS id');
  const changes = db.getRowsModified();
  return { lastInsertRowid: idRow ? Number(idRow.id) : 0, changes };
}

export function runInTransaction<T>(fn: () => T): T {
  if (!db) throw new Error('Database not initialized');
  db.run('BEGIN IMMEDIATE TRANSACTION');
  try {
    const result = fn();
    db.run('COMMIT');
    persistToDisk();
    return result;
  } catch (err) {
    try {
      db.run('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

export function logAudit(params: {
  tableName: string;
  recordId?: number | null;
  action: 'INSERT' | 'UPDATE' | 'DELETE' | 'BACKUP' | 'IMPORT' | 'LOGIN' | 'RETENTION';
  userId?: number | null;
  userEmail?: string;
  oldValues?: unknown;
  newValues?: unknown;
}): void {
  runStatement(
    `INSERT INTO audit_logs (table_name, record_id, action, user_id, user_email, old_values, new_values)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      params.tableName,
      params.recordId ?? null,
      params.action,
      params.userId ?? null,
      params.userEmail || 'sistema',
      params.oldValues ? JSON.stringify(params.oldValues) : null,
      params.newValues ? JSON.stringify(params.newValues) : null,
    ],
  );
}

export function getPartitionTable(yearMonth: string): 'quotations_2025' | 'quotations_2026' {
  return yearMonth.startsWith('2025-') ? 'quotations_2025' : 'quotations_2026';
}

export function upsertMonthlyQuotation(params: {
  ingredientId: number;
  yearMonth: string;
  unitPrice: number;
  supplier?: string;
  notes?: string;
  userId?: number | null;
  userEmail?: string;
  checkAlerts?: boolean;
}): { alertTriggered: boolean; variationPct: number | null; alertId?: number } {
  const ing = queryOne<{
    id: number;
    name: string;
    category_id: number;
    supplier: string;
    alert_threshold_pct: number;
  }>('SELECT id, name, category_id, supplier, alert_threshold_pct FROM ingredients WHERE id = ?', [
    params.ingredientId,
  ]);
  if (!ing) throw new Error('Ingrediente não encontrado');
  if (!(params.unitPrice > 0)) throw new Error('O preço unitário deve ser maior que zero');

  const table = getPartitionTable(params.yearMonth);
  const quoteDate = `${params.yearMonth}-15`;

  const existing = queryOne<{ id: number; unit_price: number }>(
    `SELECT id, unit_price FROM ${table} WHERE ingredient_id = ? AND year_month = ?`,
    [params.ingredientId, params.yearMonth],
  );

  if (existing) {
    runStatement(
      `UPDATE ${table} SET unit_price = ?, supplier = ?, notes = ?, created_by = ? WHERE id = ?`,
      [
        Number(params.unitPrice.toFixed(4)),
        params.supplier ?? ing.supplier,
        params.notes ?? '',
        params.userId ?? null,
        existing.id,
      ],
    );
  } else {
    runStatement(
      `INSERT INTO ${table} (ingredient_id, category_id, quote_date, year_month, unit_price, supplier, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        params.ingredientId,
        ing.category_id,
        quoteDate,
        params.yearMonth,
        Number(params.unitPrice.toFixed(4)),
        params.supplier ?? ing.supplier,
        params.notes ?? '',
        params.userId ?? null,
      ],
    );
  }

  // If the ingredient had no base_cost defined yet, initialize it from this first quotation
  runStatement(
    'UPDATE ingredients SET base_cost = ? WHERE id = ? AND base_cost IS NULL',
    [Number(params.unitPrice.toFixed(4)), params.ingredientId],
  );

  let alertTriggered = false;
  let variationPct: number | null = null;
  let alertId: number | undefined;

  if (params.checkAlerts !== false) {
    const prev = queryOne<{ unit_price: number; year_month: string }>(
      `SELECT unit_price, year_month FROM v_monthly_quotations
       WHERE ingredient_id = ? AND year_month < ?
       ORDER BY year_month DESC LIMIT 1`,
      [params.ingredientId, params.yearMonth],
    );
    if (prev && Number(prev.unit_price) > 0) {
      variationPct = Number(
        (((params.unitPrice - Number(prev.unit_price)) / Number(prev.unit_price)) * 100).toFixed(2),
      );
      const threshold = Number(ing.alert_threshold_pct);
      if (variationPct > threshold) {
        alertTriggered = true;
        const severity = variationPct >= threshold * 1.6 ? 'critico' : 'aviso';
        const existingAlert = queryOne<{ id: number }>(
          'SELECT id FROM price_alerts WHERE ingredient_id = ? AND year_month = ?',
          [params.ingredientId, params.yearMonth],
        );
        if (existingAlert) {
          runStatement(
            `UPDATE price_alerts SET previous_price = ?, current_price = ?, variation_pct = ?, threshold_pct = ?, severity = ?, status = 'aberto'
             WHERE id = ?`,
            [prev.unit_price, params.unitPrice, variationPct, threshold, severity, existingAlert.id],
          );
          alertId = existingAlert.id;
        } else {
          const inserted = runStatement(
            `INSERT INTO price_alerts (ingredient_id, year_month, previous_price, current_price, variation_pct, threshold_pct, severity, status, notified_channels)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'aberto', 'painel')`,
            [
              params.ingredientId,
              params.yearMonth,
              prev.unit_price,
              params.unitPrice,
              variationPct,
              threshold,
              severity,
            ],
          );
          alertId = inserted.lastInsertRowid;
        }
      }
    }
  }

  return { alertTriggered, variationPct, alertId };
}

function buildHistoricalSeries(
  finalBaseCost: number,
  annualDriftPct: number,
  lastMonthJumpPct: number,
  idx: number,
): number[] {
  const decimals = Math.abs(finalBaseCost * 100 - Math.round(finalBaseCost * 100)) > 1e-6 || finalBaseCost < 1 ? 4 : 2;
  const roundVal = (n: number) => Math.max(0.01, Number(n.toFixed(decimals)));

  const startPrice = finalBaseCost / (1 + annualDriftPct / 100);
  const prevMonthPrice = finalBaseCost / (1 + lastMonthJumpPct / 100);
  const series: number[] = [];

  for (let m = 0; m < 12; m++) {
    if (m === 11) {
      series.push(finalBaseCost);
    } else if (m === 10) {
      series.push(roundVal(prevMonthPrice));
    } else {
      const progress = m / 10;
      const seasonalWave = Math.sin((m + idx) * 0.9) * 0.012;
      const interpolated = startPrice + (prevMonthPrice - startPrice) * progress;
      series.push(roundVal(interpolated * (1 + seasonalWave)));
    }
  }
  return series;
}

function seedInitialData(): void {
  const userCount = queryOne<{ c: number }>('SELECT COUNT(*) AS c FROM users');
  if (userCount && Number(userCount.c) > 0) return;

  runInTransaction(() => {
    const adminSecret = generateTotpSecret();
    const funcSecret = generateTotpSecret();

    const admin = runStatement(
      `INSERT INTO users (name, email, password_hash, role, mfa_enabled, mfa_secret)
       VALUES (?, ?, ?, 'admin', 0, ?)`,
      ['Tiago Rodrigues', 'admin@custobase.local', hashPassword('Admin@2026'), adminSecret],
    );
    const operador = runStatement(
      `INSERT INTO users (name, email, password_hash, role, mfa_enabled, mfa_secret)
       VALUES (?, ?, ?, 'funcionario', 0, ?)`,
      ['Camila Ferreira', 'operador@custobase.local', hashPassword('Operador@2026'), funcSecret],
    );

    // 10 exact user categories in exact order
    const categorySeeds: Array<[string, string, number, number]> = [
      ['Proteínas', 'Carnes, aves, embutidos, frutos do mar e ovos', 5.5, 1],
      ['Queijos', 'Queijos fatiados, cremosos e especiais', 5.0, 2],
      ['Estoque Seco', 'Farináceos, grãos, temperos, lácteos UHT e insumos secos', 4.5, 3],
      ['Hortifruti', 'Folhas, legumes, ervas e frutas frescas', 8.0, 4],
      ['Doces', 'Chocolates, cremes doces, biscoitos e recheios', 6.0, 5],
      ['Embalagem', 'Caixinhas, copos, sacos, lacres e embalagens operacionais', 5.0, 6],
      ['Outros Congelados e Resfriados', 'Frutas congeladas, margarinas e sorvetes', 5.5, 7],
      ['Molhos', 'Molhos prontos e bases culinárias', 5.0, 8],
      ['Basicos Delivery', 'Itens padrão de expedição e kit viagem delivery', 5.0, 9],
      ['Polpas e Açaí', 'Polpas de frutas naturais e base de açaí com guaraná', 6.0, 10],
    ];
    const catMap = new Map<string, number>();
    const catThresholdMap = new Map<string, number>();
    for (const [name, description, threshold, sortOrder] of categorySeeds) {
      const res = runStatement(
        'INSERT INTO categories (name, description, alert_threshold_pct, sort_order) VALUES (?, ?, ?, ?)',
        [name, description, threshold, sortOrder],
      );
      catMap.set(name, res.lastInsertRowid);
      catThresholdMap.set(name, threshold);
    }

    // Complete exact list of 114 official ingredients provided by the user
    // Tuple: [category, name, baseCost (null if blank), unit, annualDriftPct, lastMonthJumpPct]
    const rawCatalog: Array<[string, string, number | null, string, number, number]> = [
      // Proteínas (10)
      ['Proteínas', 'Frango desfiado', 22.9, 'kg', 11.4, 2.8],
      ['Proteínas', 'Bacon', 39.97, 'kg', 14.2, 4.1],
      ['Proteínas', 'Carne moida', 54.9, 'kg', 19.6, 6.8],
      ['Proteínas', 'Presunto', 17.4, 'kg', 6.5, 1.4],
      ['Proteínas', 'Peito de Peru', 35.48, 'kg', 9.8, 2.2],
      ['Proteínas', 'Calabresa', 19.44, 'kg', 8.2, 1.9],
      ['Proteínas', 'Atum lata', 60.56, 'kg', 16.5, 3.6],
      ['Proteínas', 'Carne Seca', 54.99, 'kg', 21.3, 7.2],
      ['Proteínas', 'Recheio Camarão', 60.0, 'kg', 15.8, 4.5],
      ['Proteínas', 'Ovos in Natura (und)', 0.5, 'un', 12.0, 4.2],

      // Queijos (9)
      ['Queijos', 'Mucarela', 33.9, 'kg', 12.8, 3.9],
      ['Queijos', 'Catupiry Bag', 27.96, 'kg', 10.6, 2.5],
      ['Queijos', 'Catupiry Bisnaga', 30.31, 'kg', 11.2, 2.9],
      ['Queijos', 'Provolone', 43.8, 'kg', 13.4, 3.2],
      ['Queijos', 'Gorgonzola', 49.9, 'kg', 16.9, 6.1],
      ['Queijos', 'Minas', 30.9, 'kg', 9.5, 2.1],
      ['Queijos', 'Parmesão', 35.9, 'kg', 14.1, 3.8],
      ['Queijos', 'Creme de Queijos', 33.08, 'kg', 10.2, 2.4],
      ['Queijos', 'Queijo Cheddar Cremoso', 32.16, 'kg', 8.9, 1.8],

      // Estoque Seco (35)
      ['Estoque Seco', 'Mistura Ovo e Leite em pó', 66.0, 'kg', 13.5, 3.1],
      ['Estoque Seco', 'Leite em pó', 21.15, 'kg', 11.0, 2.6],
      ['Estoque Seco', 'Ovo em pó', 78.3, 'kg', 17.4, 5.4],
      ['Estoque Seco', 'Farinha de Trigo', 4.98, 'kg', 7.8, 1.9],
      ['Estoque Seco', 'Açucar', 4.99, 'kg', -2.4, -0.8],
      ['Estoque Seco', 'Sal', 2.89, 'kg', 3.5, 0.7],
      ['Estoque Seco', 'Creme de Leite', 14.5, 'kg', 9.2, 2.3],
      ['Estoque Seco', 'Azeite 500 ml', 36.9, 'un', 22.8, 6.2],
      ['Estoque Seco', 'Palmito 500 gr', 57.78, 'kg', 10.4, 2.1],
      ['Estoque Seco', 'Azeitona', 27.5, 'kg', 12.1, 2.8],
      ['Estoque Seco', 'Orégano 200 gr', 7.15, 'un', 6.0, 1.1],
      ['Estoque Seco', 'Passas', 29.6, 'kg', 8.7, 1.6],
      ['Estoque Seco', 'Caldo Knor 114gr - 12 tabletes', 9.9, 'un', 5.4, 1.2],
      ['Estoque Seco', 'Curry em Pó', 21.9, 'kg', 7.2, 1.5],
      ['Estoque Seco', 'Milho', 2.97, 'kg', 4.8, 0.9],
      ['Estoque Seco', 'Mostarda 3kg', 5.26, 'kg', 6.3, 1.4],
      ['Estoque Seco', 'Mel 250 ml', 51.96, 'L', 11.8, 2.7],
      ['Estoque Seco', 'Leite Condensado caixinha', 15.16, 'kg', 10.5, 2.4],
      ['Estoque Seco', 'Goma Tapioca', 9.98, 'kg', 9.6, 2.1],
      ['Estoque Seco', 'Batata chips', 25.0, 'kg', 8.4, 1.9],
      ['Estoque Seco', 'Maionese', 10.53, 'kg', 7.9, 1.6],
      ['Estoque Seco', 'Castanha', 37.8, 'kg', 13.0, 3.0],
      ['Estoque Seco', 'Crocante', 40.0, 'kg', 10.8, 2.2],
      ['Estoque Seco', 'Mix de Castanhas', null, 'kg', 0, 0],
      ['Estoque Seco', 'Cha Mate 500 gr', 103.49, 'kg', 14.6, 3.3],
      ['Estoque Seco', 'Agua Potavel ml', 0.04, 'ml', 2.5, 0.0],
      ['Estoque Seco', 'Arroz Branco', 6.64, 'kg', 8.1, 1.5],
      ['Estoque Seco', 'Alho', 26.67, 'kg', 15.2, 4.1],
      ['Estoque Seco', 'Fecula de batata', 39.9, 'kg', 9.4, 2.0],
      ['Estoque Seco', 'Leite integral', 3.325, 'L', 8.8, 2.2],
      ['Estoque Seco', 'Margarina', 5.8, 'kg', 7.5, 1.7],
      ['Estoque Seco', 'Batata Chips', 50.0, 'kg', 9.1, 2.0],
      ['Estoque Seco', 'Farinha Panko', 25.99, 'kg', 10.2, 2.3],
      ['Estoque Seco', 'Extrato de Tomate 300 gr', 10.0, 'un', 7.4, 1.8],
      ['Estoque Seco', 'Capsula de Café', null, 'un', 0, 0],

      // Hortifruti (14)
      ['Hortifruti', 'Alface Americana', 22.0, 'kg', 12.6, 4.8],
      ['Hortifruti', 'Alface Crespa', 21.9, 'kg', 11.4, 3.9],
      ['Hortifruti', 'Rucula', 3.3, 'un', 7.5, 2.1],
      ['Hortifruti', 'Tomate', 8.63, 'kg', 18.4, 9.6],
      ['Hortifruti', 'Cebola', 6.44, 'kg', -4.2, -1.5],
      ['Hortifruti', 'Manjericão', 2.7, 'un', 6.2, 1.4],
      ['Hortifruti', 'Laranja', 4.35, 'kg', 14.9, 4.2],
      ['Hortifruti', 'Morango', 26.11, 'kg', 16.3, 6.4],
      ['Hortifruti', 'Banana', 7.83, 'kg', 8.7, 2.0],
      ['Hortifruti', 'Cenoura', 6.9, 'kg', 5.6, 1.3],
      ['Hortifruti', 'Salsa', 3.5, 'un', 4.5, 1.1],
      ['Hortifruti', 'Abacaxi', 10.0, 'un', 9.8, 2.5],
      ['Hortifruti', 'Alho poró', 10.0, 'un', 8.2, 1.9],
      ['Hortifruti', 'Gengibre', 10.0, 'kg', 10.5, 2.8],

      // Doces (8)
      ['Doces', 'Doce de Leite', 16.8, 'kg', 9.4, 2.2],
      ['Doces', 'Brigadeiro Branco', 39.25, 'kg', 11.8, 2.9],
      ['Doces', 'Chocolate em Barra', 89.9, 'kg', 27.4, 8.9],
      ['Doces', 'Biscoito Maisena', 3.3, 'un', 5.2, 1.1],
      ['Doces', 'Coco Ralado', 17.9, 'kg', 10.1, 2.4],
      ['Doces', 'Nutella', 56.3, 'kg', 19.2, 6.7],
      ['Doces', 'Galak', 65.0, 'kg', 21.5, 7.1],
      ['Doces', 'Goiabada', 14.5, 'kg', 7.6, 1.6],

      // Embalagem (17)
      ['Embalagem', 'Caixinha delivery', 1.1, 'un', 6.8, 1.5],
      ['Embalagem', 'Lamina delivery', 0.17, 'un', 4.9, 1.0],
      ['Embalagem', 'Copo 300', 0.2, 'un', 5.2, 1.2],
      ['Embalagem', 'Copo 500', 0.25, 'un', 5.8, 1.4],
      ['Embalagem', 'Canudo', 0.19, 'un', 4.1, 0.8],
      ['Embalagem', 'Guardanapo', 0.12, 'un', 3.8, 0.9],
      ['Embalagem', 'Saco Viagem', 0.69, 'un', 6.4, 1.5],
      ['Embalagem', 'Talher Descartavel', 0.4, 'un', 5.0, 1.1],
      ['Embalagem', 'Saco Talher', 0.08, 'un', 3.2, 0.5],
      ['Embalagem', 'Lâmina Bandeja', 0.07, 'un', 3.5, 0.6],
      ['Embalagem', 'Lacre Viagem', 0.05, 'un', 2.8, 0.4],
      ['Embalagem', 'Pote com tampa p/ manteiga', 0.25, 'un', 4.6, 1.0],
      ['Embalagem', 'Embalagem salada inteira', null, 'un', 0, 0],
      ['Embalagem', 'Embalagem meia salada', null, 'un', 0, 0],
      ['Embalagem', 'Embalagem Tapioca', 0.4, 'un', 5.5, 1.3],
      ['Embalagem', 'Embalagem Crepe na Mão', 0.4, 'un', 5.5, 1.3],
      ['Embalagem', 'Embalagem Wrap', null, 'un', 0, 0],

      // Outros Congelados e Resfriados (3)
      ['Outros Congelados e Resfriados', 'Morango Congelado', 12.0, 'kg', 12.4, 3.2],
      ['Outros Congelados e Resfriados', 'Margarina 500 gr', 3.99, 'un', 7.1, 1.6],
      ['Outros Congelados e Resfriados', 'Sorvete Pote', 18.15, 'un', 10.8, 2.5],

      // Molhos (3)
      ['Molhos', 'Molho Branco', 20.96, 'kg', 9.7, 2.3],
      ['Molhos', 'Molho Tomate', 11.59, 'kg', 11.2, 3.1],
      ['Molhos', 'Molho Caesar', 24.6, 'kg', 10.4, 2.6],

      // Basicos Delivery (12)
      ['Basicos Delivery', 'Saco Viagem', 0.47, 'un', 5.6, 1.2],
      ['Basicos Delivery', 'Guardanapo', 0.07, 'un', 3.4, 0.6],
      ['Basicos Delivery', 'Caixinha Viagem', 1.15, 'un', 6.9, 1.6],
      ['Basicos Delivery', 'Embalagem Meia Salada', 1.12, 'un', 6.2, 1.4],
      ['Basicos Delivery', 'Embalagem Salada Inteira', 0.56, 'un', 5.8, 1.3],
      ['Basicos Delivery', 'Lacre Viagem', 0.05, 'un', 2.5, 0.4],
      ['Basicos Delivery', 'Pote Manteiga', 0.26, 'un', 4.5, 0.9],
      ['Basicos Delivery', 'Garrafinha suco 500 ml', 0.87, 'un', 7.1, 1.8],
      ['Basicos Delivery', 'Garrafinha suco 300 ml', 0.8, 'un', 6.6, 1.5],
      ['Basicos Delivery', 'Copinho 50ml', 0.22, 'un', 4.2, 0.8],
      ['Basicos Delivery', 'Garfo/faca Descartável', 0.4, 'un', 5.1, 1.1],
      ['Basicos Delivery', 'Total Kit Básico de Viagem', 1.74, 'un', 6.1, 1.4],

      // Polpas e Açaí (3)
      ['Polpas e Açaí', 'Polpa Maracujá', 32.0, 'kg', 14.5, 3.8],
      ['Polpas e Açaí', 'Polpa Manga', 15.0, 'kg', 9.2, 2.1],
      ['Polpas e Açaí', 'Açaí com guaraná', 150.0, 'kg', 18.6, 6.9],
    ];

    const ingByKey = new Map<string, number>();
    for (let idx = 0; idx < rawCatalog.length; idx++) {
      const [category, name, baseCost, unit, annualDrift, lastJump] = rawCatalog[idx];
      const catId = catMap.get(category)!;
      const threshold = catThresholdMap.get(category) ?? 5.0;
      const sku = `ING-${String(idx + 1).padStart(3, '0')}`;

      const res = runStatement(
        `INSERT INTO ingredients (sku, name, category_id, unit, supplier, package_size, base_cost, alert_threshold_pct)
         VALUES (?, ?, ?, ?, 'Fornecedor Oficial', 1, ?, ?)`,
        [sku, name, catId, unit, baseCost, threshold],
      );
      const ingId = res.lastInsertRowid;
      ingByKey.set(`${category}::${name}`, ingId);

      if (baseCost !== null && baseCost > 0) {
        const prices12m = buildHistoricalSeries(baseCost, annualDrift, lastJump, idx);
        for (let m = 0; m < MONTHS_12.length; m++) {
          upsertMonthlyQuotation({
            ingredientId: ingId,
            yearMonth: MONTHS_12[m],
            unitPrice: prices12m[m],
            supplier: 'Fornecedor Oficial',
            notes: m === MONTHS_12.length - 1 ? 'Custo base oficial vigente' : 'Histórico mensal',
            userId: admin.lastInsertRowid,
            userEmail: 'admin@custobase.local',
            checkAlerts: m === MONTHS_12.length - 1,
          });
        }
      }
    }

    // Seed Authentic Menu Recipes (Fichas Técnicas) & Products linked to the user's real ingredients
    const recipeDefs: Array<{
      name: string;
      category: string;
      yieldPortions: number;
      prepMinutes: number;
      laborOverhead: number;
      items: Array<[string, string, number, number]>; // category, name, qty, loss%
      product: { sku: string; name: string; price: number; packaging: number; targetMargin: number; volume: number };
    }> = [
      {
        name: 'Crepe Frango com Catupiry (10 un)',
        category: 'Crepes Salgados',
        yieldPortions: 10,
        prepMinutes: 35,
        laborOverhead: 18.0,
        items: [
          ['Proteínas', 'Frango desfiado', 1.1, 4],
          ['Queijos', 'Catupiry Bag', 0.65, 2],
          ['Queijos', 'Mucarela', 0.4, 2],
          ['Estoque Seco', 'Farinha de Trigo', 0.55, 1],
          ['Estoque Seco', 'Leite integral', 0.9, 0],
          ['Proteínas', 'Ovos in Natura (und)', 6, 0],
          ['Hortifruti', 'Tomate', 0.35, 8],
        ],
        product: {
          sku: 'PRD-101',
          name: 'Crepe Frango com Catupiry',
          price: 29.9,
          packaging: 1.74,
          targetMargin: 60,
          volume: 420,
        },
      },
      {
        name: 'Tapioca Carne Seca com Queijo Minas (10 un)',
        category: 'Tapiocas',
        yieldPortions: 10,
        prepMinutes: 30,
        laborOverhead: 16.0,
        items: [
          ['Proteínas', 'Carne Seca', 0.95, 5],
          ['Queijos', 'Minas', 0.55, 2],
          ['Estoque Seco', 'Goma Tapioca', 1.3, 3],
          ['Hortifruti', 'Cebola', 0.25, 12],
          ['Hortifruti', 'Salsa', 0.5, 5],
        ],
        product: {
          sku: 'PRD-102',
          name: 'Tapioca Carne Seca com Minas',
          price: 32.5,
          packaging: 1.74,
          targetMargin: 58,
          volume: 310,
        },
      },
      {
        name: 'Crepe Doce Nutella com Morango (10 un)',
        category: 'Crepes Doces',
        yieldPortions: 10,
        prepMinutes: 25,
        laborOverhead: 14.0,
        items: [
          ['Doces', 'Nutella', 0.75, 2],
          ['Hortifruti', 'Morango', 0.85, 10],
          ['Estoque Seco', 'Farinha de Trigo', 0.5, 1],
          ['Estoque Seco', 'Leite integral', 0.8, 0],
          ['Estoque Seco', 'Açucar', 0.15, 0],
          ['Proteínas', 'Ovos in Natura (und)', 5, 0],
        ],
        product: {
          sku: 'PRD-201',
          name: 'Crepe Nutella com Morango',
          price: 27.9,
          packaging: 1.55,
          targetMargin: 58,
          volume: 390,
        },
      },
      {
        name: 'Salada Caesar com Frango (8 porções)',
        category: 'Saladas',
        yieldPortions: 8,
        prepMinutes: 25,
        laborOverhead: 12.0,
        items: [
          ['Hortifruti', 'Alface Americana', 0.9, 12],
          ['Proteínas', 'Frango desfiado', 0.85, 4],
          ['Molhos', 'Molho Caesar', 0.48, 2],
          ['Queijos', 'Parmesão', 0.2, 2],
          ['Estoque Seco', 'Batata chips', 0.25, 2],
        ],
        product: {
          sku: 'PRD-301',
          name: 'Salada Caesar com Frango Inteira',
          price: 31.9,
          packaging: 1.74,
          targetMargin: 60,
          volume: 260,
        },
      },
      {
        name: 'Wrap Peito de Peru e Gorgonzola (10 un)',
        category: 'Wraps',
        yieldPortions: 10,
        prepMinutes: 30,
        laborOverhead: 15.0,
        items: [
          ['Proteínas', 'Peito de Peru', 0.9, 3],
          ['Queijos', 'Gorgonzola', 0.35, 2],
          ['Queijos', 'Creme de Queijos', 0.4, 2],
          ['Hortifruti', 'Alface Crespa', 0.3, 10],
          ['Hortifruti', 'Tomate', 0.4, 8],
          ['Estoque Seco', 'Farinha de Trigo', 0.6, 1],
        ],
        product: {
          sku: 'PRD-401',
          name: 'Wrap Peito de Peru e Gorgonzola',
          price: 28.5,
          packaging: 1.74,
          targetMargin: 58,
          volume: 290,
        },
      },
      {
        name: 'Tigela Açaí com Guaraná e Banana (10 un)',
        category: 'Polpas e Açaí',
        yieldPortions: 10,
        prepMinutes: 20,
        laborOverhead: 10.0,
        items: [
          ['Polpas e Açaí', 'Açaí com guaraná', 1.2, 3],
          ['Hortifruti', 'Banana', 0.9, 15],
          ['Estoque Seco', 'Leite Condensado caixinha', 0.35, 2],
          ['Estoque Seco', 'Leite em pó', 0.25, 1],
        ],
        product: {
          sku: 'PRD-501',
          name: 'Açaí com Guaraná e Banana 300ml',
          price: 26.9,
          packaging: 0.95,
          targetMargin: 55,
          volume: 480,
        },
      },
    ];

    for (const r of recipeDefs) {
      const rRes = runStatement(
        `INSERT INTO recipes (name, category, yield_portions, prep_minutes, labor_overhead)
         VALUES (?, ?, ?, ?, ?)`,
        [r.name, r.category, r.yieldPortions, r.prepMinutes, r.laborOverhead],
      );
      for (const [catName, ingName, qty, loss] of r.items) {
        const ingId = ingByKey.get(`${catName}::${ingName}`);
        if (!ingId) continue;
        runStatement(
          `INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, loss_factor_pct)
           VALUES (?, ?, ?, ?)`,
          [rRes.lastInsertRowid, ingId, qty, loss],
        );
      }
      runStatement(
        `INSERT INTO products (sku, name, recipe_id, selling_price, packaging_cost, target_margin_pct, monthly_volume)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          r.product.sku,
          r.product.name,
          rRes.lastInsertRowid,
          r.product.price,
          r.product.packaging,
          r.product.targetMargin,
          r.product.volume,
        ],
      );
    }

    // Seed purchase transactions linked to user's real ingredients
    const txSeeds: Array<[string, string, string, number, number, string]> = [
      ['2026-09-10', 'Proteínas', 'Frango desfiado', 40, 22.1, 'Reposição semanal frango desfiado'],
      ['2026-09-18', 'Queijos', 'Mucarela', 35, 32.5, 'Compra mensal mussarela'],
      ['2026-10-04', 'Doces', 'Nutella', 18, 52.8, 'Lote baldes Nutella'],
      ['2026-10-12', 'Estoque Seco', 'Goma Tapioca', 60, 9.6, 'Abastecimento tapioca'],
      ['2026-10-19', 'Hortifruti', 'Morango', 25, 24.5, 'Compra CEAGESP morango fresco'],
      ['2026-10-26', 'Basicos Delivery', 'Total Kit Básico de Viagem', 500, 1.71, 'Lote kit viagem delivery'],
      ['2026-11-03', 'Proteínas', 'Carne Seca', 20, 54.99, 'Reajuste carne seca novembro'],
      ['2026-11-07', 'Doces', 'Chocolate em Barra', 15, 89.9, 'Alta cacau chocolate em barra'],
      ['2026-11-11', 'Polpas e Açaí', 'Açaí com guaraná', 12, 150.0, 'Lote mensal açaí com guaraná'],
      ['2026-11-15', 'Queijos', 'Gorgonzola', 10, 49.9, 'Reposição queijos especiais'],
    ];

    for (const [date, catName, ingName, qty, unitAmt, notes] of txSeeds) {
      const total = Number((qty * unitAmt).toFixed(2));
      runStatement(
        `INSERT INTO transactions (transaction_date, category_id, ingredient_id, user_id, type, quantity, unit_amount, total_amount, notes)
         VALUES (?, ?, ?, ?, 'compra', ?, ?, ?, ?)`,
        [
          date,
          catMap.get(catName)!,
          ingByKey.get(`${catName}::${ingName}`) ?? null,
          operador.lastInsertRowid,
          qty,
          unitAmt,
          total,
          notes,
        ],
      );
    }

    // Default retention policies
    const policies: Array<[string, number, number]> = [
      ['audit_logs', 90, 1],
      ['price_alerts', 180, 1],
      ['backup_history', 365, 0],
    ];
    for (const [target, days, autoBkp] of policies) {
      runStatement(
        'INSERT INTO retention_policies (target_table, retention_days, auto_backup_before_purge) VALUES (?, ?, ?)',
        [target, days, autoBkp],
      );
    }

    logAudit({
      tableName: 'database',
      action: 'IMPORT',
      userId: admin.lastInsertRowid,
      userEmail: 'admin@custobase.local',
      newValues: {
        event: 'seed_official_user_catalog',
        categories: categorySeeds.length,
        ingredients: rawCatalog.length,
        recipes: recipeDefs.length,
      },
    });
  });

  recordLog('INFO', 'SQLite', 'Base oficial populada com 10 categorias e 114 ingredientes do usuário');
}

export async function initDatabase(): Promise<void> {
  if (db) return;
  const wasmPath = path.resolve(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm');
  SQL = await initSqlJs({
    locateFile: () => wasmPath,
  });

  if (fs.existsSync(DB_FILE_PATH)) {
    const fileBuf = fs.readFileSync(DB_FILE_PATH);
    db = new SQL.Database(new Uint8Array(fileBuf));
    db.run('PRAGMA foreign_keys = ON;');
    recordLog('INFO', 'SQLite', `Banco SQLite carregado do disco (${(fileBuf.length / 1024).toFixed(1)} KB)`);
  } else {
    db = new SQL.Database();
    db.exec(SCHEMA_DDL);
    seedInitialData();
    persistToDisk();
    recordLog('INFO', 'SQLite', 'Novo banco SQLite criado e inicializado em data/custobase.sqlite');
  }
}

export function exportSqliteBinary(): { buffer: Buffer; checksum: string } {
  if (!db) throw new Error('Database not initialized');
  const bytes = db.export();
  const buffer = Buffer.from(bytes);
  return { buffer, checksum: sha256Hex(buffer) };
}

export function getDatabaseMetadata() {
  const fileSizeBytes = fs.existsSync(DB_FILE_PATH) ? fs.statSync(DB_FILE_PATH).size : 0;
  const counts = queryOne<{
    ingredients: number;
    q2025: number;
    q2026: number;
    recipes: number;
    products: number;
    transactions: number;
    openAlerts: number;
    auditCount: number;
  }>(`
    SELECT
      (SELECT COUNT(*) FROM ingredients) AS ingredients,
      (SELECT COUNT(*) FROM quotations_2025) AS q2025,
      (SELECT COUNT(*) FROM quotations_2026) AS q2026,
      (SELECT COUNT(*) FROM recipes) AS recipes,
      (SELECT COUNT(*) FROM products) AS products,
      (SELECT COUNT(*) FROM transactions) AS transactions,
      (SELECT COUNT(*) FROM price_alerts WHERE status = 'aberto') AS openAlerts,
      (SELECT COUNT(*) FROM audit_logs) AS auditCount
  `);
  const totalRows =
    Number(counts?.ingredients || 0) +
    Number(counts?.q2025 || 0) +
    Number(counts?.q2026 || 0) +
    Number(counts?.recipes || 0) +
    Number(counts?.products || 0) +
    Number(counts?.transactions || 0) +
    Number(counts?.auditCount || 0);

  return {
    filePath: DB_FILE_PATH,
    fileSizeBytes,
    totalRows,
    openAlerts: Number(counts?.openAlerts || 0),
    auditCount: Number(counts?.auditCount || 0),
    partitions: {
      quotations_2025: Number(counts?.q2025 || 0),
      quotations_2026: Number(counts?.q2026 || 0),
    },
  };
}

export function exportFullJsonSnapshot() {
  return {
    schemaVersion: '1.0',
    exportedAt: new Date().toISOString(),
    categories: queryAll('SELECT * FROM categories ORDER BY id'),
    ingredients: queryAll('SELECT * FROM ingredients ORDER BY id'),
    quotations_2025: queryAll('SELECT * FROM quotations_2025 ORDER BY id'),
    quotations_2026: queryAll('SELECT * FROM quotations_2026 ORDER BY id'),
    recipes: queryAll('SELECT * FROM recipes ORDER BY id'),
    recipe_ingredients: queryAll('SELECT * FROM recipe_ingredients ORDER BY id'),
    products: queryAll('SELECT * FROM products ORDER BY id'),
    transactions: queryAll('SELECT * FROM transactions ORDER BY id'),
    price_alerts: queryAll('SELECT * FROM price_alerts ORDER BY id'),
    retention_policies: queryAll('SELECT * FROM retention_policies ORDER BY id'),
  };
}

export function restoreFromJsonSnapshot(
  snapshot: Record<string, unknown>,
  userId: number,
  userEmail: string,
): { restoredIngredients: number; restoredQuotations: number; restoredRecipes: number } {
  const categories = Array.isArray(snapshot.categories) ? snapshot.categories : [];
  const ingredients = Array.isArray(snapshot.ingredients) ? snapshot.ingredients : [];
  const q2025 = Array.isArray(snapshot.quotations_2025) ? snapshot.quotations_2025 : [];
  const q2026 = Array.isArray(snapshot.quotations_2026) ? snapshot.quotations_2026 : [];
  const recipes = Array.isArray(snapshot.recipes) ? snapshot.recipes : [];
  const recipeIngs = Array.isArray(snapshot.recipe_ingredients) ? snapshot.recipe_ingredients : [];
  const products = Array.isArray(snapshot.products) ? snapshot.products : [];

  if (categories.length === 0 || ingredients.length === 0) {
    throw new Error('Snapshot inválido: categorias ou ingredientes ausentes.');
  }

  return runInTransaction(() => {
    runStatement('DELETE FROM price_alerts');
    runStatement('DELETE FROM transactions');
    runStatement('DELETE FROM products');
    runStatement('DELETE FROM recipe_ingredients');
    runStatement('DELETE FROM recipes');
    runStatement('DELETE FROM quotations_2025');
    runStatement('DELETE FROM quotations_2026');
    runStatement('DELETE FROM ingredients');
    runStatement('DELETE FROM categories');

    for (const c of categories as Array<Record<string, SqlValue>>) {
      runStatement(
        'INSERT INTO categories (id, name, description, alert_threshold_pct, sort_order) VALUES (?, ?, ?, ?, ?)',
        [c.id, c.name, c.description || '', Number(c.alert_threshold_pct || 5), Number(c.sort_order || 0)],
      );
    }
    for (const i of ingredients as Array<Record<string, SqlValue>>) {
      runStatement(
        `INSERT INTO ingredients (id, sku, name, category_id, unit, supplier, package_size, base_cost, alert_threshold_pct, active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          i.id,
          i.sku,
          i.name,
          i.category_id,
          i.unit || 'kg',
          i.supplier || 'Fornecedor Oficial',
          Number(i.package_size || 1),
          i.base_cost !== undefined && i.base_cost !== null ? Number(i.base_cost) : null,
          Number(i.alert_threshold_pct || 5),
          i.active ?? 1,
        ],
      );
    }
    for (const q of q2025 as Array<Record<string, SqlValue>>) {
      runStatement(
        `INSERT INTO quotations_2025 (ingredient_id, category_id, quote_date, year_month, unit_price, supplier, notes, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          q.ingredient_id,
          q.category_id,
          q.quote_date,
          q.year_month,
          Number(q.unit_price),
          q.supplier || '',
          q.notes || '',
          userId,
        ],
      );
    }
    for (const q of q2026 as Array<Record<string, SqlValue>>) {
      runStatement(
        `INSERT INTO quotations_2026 (ingredient_id, category_id, quote_date, year_month, unit_price, supplier, notes, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          q.ingredient_id,
          q.category_id,
          q.quote_date,
          q.year_month,
          Number(q.unit_price),
          q.supplier || '',
          q.notes || '',
          userId,
        ],
      );
    }
    for (const r of recipes as Array<Record<string, SqlValue>>) {
      runStatement(
        'INSERT INTO recipes (id, name, category, yield_portions, prep_minutes, labor_overhead, notes) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [
          r.id,
          r.name,
          r.category || 'Produção',
          Number(r.yield_portions || 1),
          Number(r.prep_minutes || 30),
          Number(r.labor_overhead || 0),
          r.notes || '',
        ],
      );
    }
    for (const ri of recipeIngs as Array<Record<string, SqlValue>>) {
      runStatement(
        'INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, loss_factor_pct) VALUES (?, ?, ?, ?)',
        [ri.recipe_id, ri.ingredient_id, Number(ri.quantity), Number(ri.loss_factor_pct || 0)],
      );
    }
    for (const p of products as Array<Record<string, SqlValue>>) {
      runStatement(
        'INSERT INTO products (id, sku, name, recipe_id, selling_price, packaging_cost, target_margin_pct, monthly_volume) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [
          p.id,
          p.sku,
          p.name,
          p.recipe_id ?? null,
          Number(p.selling_price),
          Number(p.packaging_cost || 0),
          Number(p.target_margin_pct || 55),
          Number(p.monthly_volume || 100),
        ],
      );
    }

    logAudit({
      tableName: 'database',
      action: 'BACKUP',
      userId,
      userEmail,
      newValues: {
        restoredFromSnapshot: true,
        ingredients: ingredients.length,
        quotations: q2025.length + q2026.length,
      },
    });

    return {
      restoredIngredients: ingredients.length,
      restoredQuotations: q2025.length + q2026.length,
      restoredRecipes: recipes.length,
    };
  });
}
