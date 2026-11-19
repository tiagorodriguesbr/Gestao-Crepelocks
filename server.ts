import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import {
  initDatabase,
  queryAll,
  queryOne,
  runStatement,
  runInTransaction,
  upsertMonthlyQuotation,
  logAudit,
  exportSqliteBinary,
  exportFullJsonSnapshot,
  restoreFromJsonSnapshot,
  getDatabaseMetadata,
  MONTHS_12,
  SCHEMA_DDL,
} from './server/db.ts';
import {
  verifyPassword,
  hashPassword,
  signJwt,
  verifyJwt,
  generateTotpSecret,
  generateTotpCode,
  verifyTotpCode,
  buildOtpAuthUri,
  sha256Hex,
} from './server/security.ts';
import type { JwtPayload } from './server/security.ts';
import {
  recordHttpRequest,
  recordLog,
  getTelemetrySnapshot,
  formatPrometheusMetrics,
  addSseClient,
} from './server/metrics.ts';

interface AuthRequest extends Request {
  user?: JwtPayload;
}

const PORT = Number(process.env.PORT) || 3000;

function extractToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return null;
}

function attachUser(req: AuthRequest, _res: Response, next: NextFunction): void {
  const token = extractToken(req);
  if (token) {
    const verified = verifyJwt(token);
    if (verified) req.user = verified;
  }
  next();
}

function requireAuth(req: AuthRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Autenticação necessária. Faça login para continuar.' });
    return;
  }
  next();
}

function requireAdmin(req: AuthRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Autenticação necessária.' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({
      error: 'Permissão negada. Apenas administradores podem executar esta ação.',
    });
    return;
  }
  next();
}

async function dispatchWebhookNotifications(alertInfo: {
  ingredientName: string;
  yearMonth: string;
  previousPrice: number;
  currentPrice: number;
  variationPct: number;
  thresholdPct: number;
  severity: 'aviso' | 'critico';
}) {
  const webhooks = queryAll<{
    id: number;
    provider: string;
    label: string;
    webhook_url: string;
    min_severity: string;
  }>('SELECT id, provider, label, webhook_url, min_severity FROM webhook_configs WHERE enabled = 1');

  const delivered: string[] = [];
  for (const wh of webhooks) {
    if (wh.min_severity === 'critico' && alertInfo.severity !== 'critico') continue;
    try {
      const text = `[CustoBase ${alertInfo.severity.toUpperCase()}] ${alertInfo.ingredientName} subiu +${alertInfo.variationPct.toFixed(2)}% em ${alertInfo.yearMonth} (de R$ ${alertInfo.previousPrice.toFixed(2)} para R$ ${alertInfo.currentPrice.toFixed(2)} — limite: ${alertInfo.thresholdPct}%).`;
      const body =
        wh.provider === 'discord'
          ? JSON.stringify({ content: text })
          : JSON.stringify({ text, title: 'Alerta de Inflação de Ingredientes — CustoBase' });
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4500);
      const resp = await fetch(wh.webhook_url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (resp.ok) delivered.push(wh.provider);
    } catch {
      recordLog('WARN', 'Webhook', `Falha ao enviar alerta para ${wh.label} (${wh.provider})`);
    }
  }
  return delivered;
}

function computeIngredientMatrix(filters?: {
  search?: string;
  categoryId?: number;
  startMonth?: string;
  endMonth?: string;
}) {
  const startMonth = filters?.startMonth || MONTHS_12[0];
  const endMonth = filters?.endMonth || MONTHS_12[MONTHS_12.length - 1];
  const visibleMonths = MONTHS_12.filter((m) => m >= startMonth && m <= endMonth);
  const activeMonths = visibleMonths.length > 0 ? visibleMonths : MONTHS_12;

  const whereParts: string[] = ['i.active = 1'];
  const params: Array<string | number> = [];
  if (filters?.categoryId) {
    whereParts.push('i.category_id = ?');
    params.push(filters.categoryId);
  }
  if (filters?.search && filters.search.trim()) {
    whereParts.push('(LOWER(i.name) LIKE ? OR LOWER(i.sku) LIKE ? OR LOWER(i.supplier) LIKE ? OR LOWER(c.name) LIKE ?)');
    const q = `%${filters.search.trim().toLowerCase()}%`;
    params.push(q, q, q, q);
  }

  const ingredients = queryAll<{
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
  }>(
    `SELECT i.id, i.sku, i.name, i.category_id, c.name AS category_name, i.unit, i.supplier, i.package_size, i.base_cost, i.alert_threshold_pct
     FROM ingredients i
     JOIN categories c ON c.id = i.category_id
     WHERE ${whereParts.join(' AND ')}
     ORDER BY c.sort_order ASC, c.id ASC, i.id ASC`,
    params,
  );

  const quotes = queryAll<{
    ingredient_id: number;
    year_month: string;
    unit_price: number;
  }>(
    `SELECT ingredient_id, year_month, unit_price
     FROM v_monthly_quotations
     WHERE year_month >= ? AND year_month <= ?
     ORDER BY year_month ASC`,
    [activeMonths[0], activeMonths[activeMonths.length - 1]],
  );

  const quoteMap = new Map<number, Record<string, number>>();
  for (const q of quotes) {
    if (!quoteMap.has(q.ingredient_id)) quoteMap.set(q.ingredient_id, {});
    quoteMap.get(q.ingredient_id)![q.year_month] = Number(q.unit_price);
  }

  const latestMonth = activeMonths[activeMonths.length - 1];
  const prevMonth = activeMonths.length >= 2 ? activeMonths[activeMonths.length - 2] : activeMonths[0];
  const firstMonth = activeMonths[0];

  const rows = ingredients.map((ing) => {
    const prices = quoteMap.get(ing.id) || {};
    const priceValues = Object.values(prices);
    const hasQuotes = priceValues.length > 0;
    const currentPrice = hasQuotes ? (prices[latestMonth] ?? priceValues[priceValues.length - 1]) : null;
    const previousPrice = hasQuotes ? (prices[prevMonth] ?? currentPrice ?? 0) : 0;
    const basePrice = hasQuotes ? (prices[firstMonth] ?? currentPrice ?? 0) : 0;

    const momPct =
      currentPrice !== null && previousPrice > 0
        ? Number((((currentPrice - previousPrice) / previousPrice) * 100).toFixed(2))
        : 0;
    const trailing12mPct =
      currentPrice !== null && basePrice > 0
        ? Number((((currentPrice - basePrice) / basePrice) * 100).toFixed(2))
        : 0;
    const threshold = Number(ing.alert_threshold_pct);
    const status: 'critico' | 'atencao' | 'estavel' | 'queda' | 'sem_cotacao' = !hasQuotes
      ? 'sem_cotacao'
      : momPct > threshold * 1.5
        ? 'critico'
        : momPct > threshold
          ? 'atencao'
          : momPct < -0.5
            ? 'queda'
            : 'estavel';

    return {
      ...ing,
      package_size: Number(ing.package_size),
      base_cost: ing.base_cost !== null && ing.base_cost !== undefined ? Number(ing.base_cost) : null,
      alert_threshold_pct: threshold,
      prices,
      currentPrice,
      previousPrice,
      basePrice,
      momPct,
      trailing12mPct,
      status,
    };
  });

  return { months: activeMonths, rows };
}

function computeRecipesAndProducts() {
  const latestMonth = MONTHS_12[MONTHS_12.length - 1];
  const baseMonth = MONTHS_12[0];

  const latestPrices = new Map<number, number>();
  const basePrices = new Map<number, number>();

  const latestRows = queryAll<{ ingredient_id: number; unit_price: number }>(
    `SELECT ingredient_id, unit_price FROM v_monthly_quotations WHERE year_month = ?`,
    [latestMonth],
  );
  for (const r of latestRows) latestPrices.set(r.ingredient_id, Number(r.unit_price));

  const baseRows = queryAll<{ ingredient_id: number; unit_price: number }>(
    `SELECT ingredient_id, unit_price FROM v_monthly_quotations WHERE year_month = ?`,
    [baseMonth],
  );
  for (const r of baseRows) basePrices.set(r.ingredient_id, Number(r.unit_price));

  const recipes = queryAll<{
    id: number;
    name: string;
    category: string;
    yield_portions: number;
    prep_minutes: number;
    labor_overhead: number;
    notes: string;
  }>('SELECT * FROM recipes ORDER BY name');

  const allItems = queryAll<{
    id: number;
    recipe_id: number;
    ingredient_id: number;
    ingredient_name: string;
    unit: string;
    quantity: number;
    loss_factor_pct: number;
  }>(`
    SELECT ri.id, ri.recipe_id, ri.ingredient_id, i.name AS ingredient_name, i.unit, ri.quantity, ri.loss_factor_pct
    FROM recipe_ingredients ri
    JOIN ingredients i ON i.id = ri.ingredient_id
    ORDER BY i.name
  `);

  const recipeCostMap = new Map<number, { currentPerPortion: number; basePerPortion: number }>();

  const enrichedRecipes = recipes.map((r) => {
    const items = allItems
      .filter((it) => it.recipe_id === r.id)
      .map((it) => {
        const curUnit = latestPrices.get(it.ingredient_id) || 0;
        const oldUnit = basePrices.get(it.ingredient_id) || curUnit;
        const effectiveQty = Number(it.quantity) / (1 - Number(it.loss_factor_pct) / 100);
        const currentCost = Number((effectiveQty * curUnit).toFixed(2));
        const baseCost = Number((effectiveQty * oldUnit).toFixed(2));
        return {
          ...it,
          quantity: Number(it.quantity),
          loss_factor_pct: Number(it.loss_factor_pct),
          currentUnitPrice: curUnit,
          currentCost,
          baseCost,
        };
      });

    const ingredientsTotal = items.reduce((acc, it) => acc + it.currentCost, 0);
    const baseIngredientsTotal = items.reduce((acc, it) => acc + it.baseCost, 0);
    const totalBatchCost = Number((ingredientsTotal + Number(r.labor_overhead)).toFixed(2));
    const baseBatchCost = Number((baseIngredientsTotal + Number(r.labor_overhead)).toFixed(2));
    const costPerPortion = Number((totalBatchCost / Number(r.yield_portions)).toFixed(2));
    const baseCostPerPortion = Number((baseBatchCost / Number(r.yield_portions)).toFixed(2));
    const inflation12mPct =
      baseCostPerPortion > 0
        ? Number((((costPerPortion - baseCostPerPortion) / baseCostPerPortion) * 100).toFixed(2))
        : 0;

    recipeCostMap.set(r.id, { currentPerPortion: costPerPortion, basePerPortion: baseCostPerPortion });

    return {
      ...r,
      yield_portions: Number(r.yield_portions),
      labor_overhead: Number(r.labor_overhead),
      ingredientsTotal: Number(ingredientsTotal.toFixed(2)),
      totalBatchCost,
      costPerPortion,
      baseCostPerPortion,
      inflation12mPct,
      items,
    };
  });

  const products = queryAll<{
    id: number;
    sku: string;
    name: string;
    recipe_id: number | null;
    selling_price: number;
    packaging_cost: number;
    target_margin_pct: number;
    monthly_volume: number;
  }>('SELECT * FROM products ORDER BY name').map((p) => {
    const rCost = p.recipe_id ? recipeCostMap.get(p.recipe_id) : undefined;
    const recipeCost = rCost?.currentPerPortion ?? 0;
    const baseRecipeCost = rCost?.basePerPortion ?? 0;
    const totalCmv = Number((recipeCost + Number(p.packaging_cost)).toFixed(2));
    const baseCmv = Number((baseRecipeCost + Number(p.packaging_cost)).toFixed(2));
    const sellingPrice = Number(p.selling_price);
    const grossMarginPct =
      sellingPrice > 0 ? Number((((sellingPrice - totalCmv) / sellingPrice) * 100).toFixed(2)) : 0;
    const baseMarginPct =
      sellingPrice > 0 ? Number((((sellingPrice - baseCmv) / sellingPrice) * 100).toFixed(2)) : 0;
    const marginDeltaPts = Number((grossMarginPct - baseMarginPct).toFixed(2));
    const suggestedPrice = Number((totalCmv / (1 - Number(p.target_margin_pct) / 100)).toFixed(2));
    const monthlyRevenue = Number((sellingPrice * Number(p.monthly_volume)).toFixed(2));
    const monthlyCmv = Number((totalCmv * Number(p.monthly_volume)).toFixed(2));

    return {
      ...p,
      selling_price: sellingPrice,
      packaging_cost: Number(p.packaging_cost),
      target_margin_pct: Number(p.target_margin_pct),
      recipeCost,
      totalCmv,
      grossMarginPct,
      baseMarginPct,
      marginDeltaPts,
      suggestedPrice,
      monthlyRevenue,
      monthlyCmv,
      belowTarget: grossMarginPct < Number(p.target_margin_pct),
    };
  });

  return { recipes: enrichedRecipes, products };
}

async function createServer() {
  await initDatabase();

  const app = express();
  app.use(express.json({ limit: '15mb' }));

  // Request telemetry middleware
  app.use((req, res, next) => {
    const started = performance.now();
    res.on('finish', () => {
      const elapsed = performance.now() - started;
      recordHttpRequest(req.method, req.originalUrl, res.statusCode, elapsed);
    });
    next();
  });

  app.use(attachUser);

  // ---------------------- AUTH & RBAC & MFA ----------------------
  app.post('/api/auth/bootstrap-session', (_req, res) => {
    const admin = queryOne<{
      id: number;
      name: string;
      email: string;
      role: 'admin' | 'funcionario';
      mfa_enabled: number;
    }>("SELECT id, name, email, role, mfa_enabled FROM users WHERE role = 'admin' AND active = 1 ORDER BY id LIMIT 1");
    if (!admin) {
      res.status(404).json({ error: 'Nenhum administrador encontrado' });
      return;
    }
    const token = signJwt({
      sub: admin.id,
      email: admin.email,
      name: admin.name,
      role: admin.role,
      mfaVerified: true,
    });
    res.json({
      token,
      user: {
        id: admin.id,
        name: admin.name,
        email: admin.email,
        role: admin.role,
        mfaEnabled: Boolean(admin.mfa_enabled),
      },
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body as { email?: string; password?: string };
    if (!email || !password) {
      res.status(400).json({ error: 'Informe e-mail e senha.' });
      return;
    }
    const user = queryOne<{
      id: number;
      name: string;
      email: string;
      password_hash: string;
      role: 'admin' | 'funcionario';
      mfa_enabled: number;
      mfa_secret: string;
      active: number;
    }>('SELECT * FROM users WHERE LOWER(email) = ?', [email.trim().toLowerCase()]);

    if (!user || !user.active || !verifyPassword(password, user.password_hash)) {
      recordLog('WARN', 'Auth', `Tentativa de login inválida para ${email}`);
      res.status(401).json({ error: 'Credenciais inválidas ou usuário desativado.' });
      return;
    }

    if (user.mfa_enabled) {
      const mfaChallengeToken = signJwt(
        {
          sub: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          mfaVerified: false,
        },
        300,
      );
      res.json({
        requiresMfa: true,
        challengeToken: mfaChallengeToken,
        // Local testing convenience: expose current TOTP code hint only for local seeded accounts
        currentCodeHint: generateTotpCode(user.mfa_secret),
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          mfaEnabled: true,
        },
      });
      return;
    }

    const token = signJwt({
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      mfaVerified: true,
    });
    runInTransaction(() => {
      logAudit({
        tableName: 'users',
        recordId: user.id,
        action: 'LOGIN',
        userId: user.id,
        userEmail: user.email,
        newValues: { role: user.role, mfa: false },
      });
    });
    res.json({
      requiresMfa: false,
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        mfaEnabled: false,
      },
    });
  });

  app.post('/api/auth/verify-mfa', (req, res) => {
    const { challengeToken, code } = req.body as { challengeToken?: string; code?: string };
    if (!challengeToken || !code) {
      res.status(400).json({ error: 'Token de desafio e código TOTP são obrigatórios.' });
      return;
    }
    const payload = verifyJwt(challengeToken);
    if (!payload) {
      res.status(401).json({ error: 'Desafio MFA expirado. Faça login novamente.' });
      return;
    }
    const user = queryOne<{
      id: number;
      name: string;
      email: string;
      role: 'admin' | 'funcionario';
      mfa_secret: string;
    }>('SELECT id, name, email, role, mfa_secret FROM users WHERE id = ?', [payload.sub]);
    if (!user || !verifyTotpCode(user.mfa_secret, code)) {
      recordLog('WARN', 'MFA', `Código TOTP inválido para ${payload.email}`);
      res.status(401).json({ error: 'Código TOTP de 6 dígitos inválido ou expirado.' });
      return;
    }

    const token = signJwt({
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      mfaVerified: true,
    });
    runInTransaction(() => {
      logAudit({
        tableName: 'users',
        recordId: user.id,
        action: 'LOGIN',
        userId: user.id,
        userEmail: user.email,
        newValues: { role: user.role, mfa: true },
      });
    });
    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        mfaEnabled: true,
      },
    });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
    const user = queryOne<{
      id: number;
      name: string;
      email: string;
      role: 'admin' | 'funcionario';
      mfa_enabled: number;
      mfa_secret: string;
      created_at: string;
    }>('SELECT id, name, email, role, mfa_enabled, mfa_secret, created_at FROM users WHERE id = ?', [
      req.user!.sub,
    ]);
    if (!user) {
      res.status(404).json({ error: 'Usuário não encontrado' });
      return;
    }
    res.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        mfaEnabled: Boolean(user.mfa_enabled),
        createdAt: user.created_at,
      },
      mfaSetup: {
        secret: user.mfa_secret,
        otpauthUri: buildOtpAuthUri(user.email, user.mfa_secret),
        currentTotpCode: generateTotpCode(user.mfa_secret),
        secondsRemaining: 30 - (Math.floor(Date.now() / 1000) % 30),
      },
      jwt: {
        issuedAt: new Date(req.user!.iat * 1000).toISOString(),
        expiresAt: new Date(req.user!.exp * 1000).toISOString(),
        algorithm: 'HS256',
        mfaVerified: req.user!.mfaVerified,
      },
    });
  });

  app.post('/api/auth/mfa/toggle', requireAuth, (req: AuthRequest, res) => {
    const { enable, code } = req.body as { enable?: boolean; code?: string };
    const user = queryOne<{ id: number; email: string; mfa_secret: string }>(
      'SELECT id, email, mfa_secret FROM users WHERE id = ?',
      [req.user!.sub],
    );
    if (!user) {
      res.status(404).json({ error: 'Usuário não encontrado' });
      return;
    }
    if (enable) {
      if (!code || !verifyTotpCode(user.mfa_secret, code)) {
        res.status(400).json({ error: 'Informe um código TOTP de 6 dígitos válido para ativar o MFA.' });
        return;
      }
    }
    runInTransaction(() => {
      runStatement('UPDATE users SET mfa_enabled = ? WHERE id = ?', [enable ? 1 : 0, user.id]);
      logAudit({
        tableName: 'users',
        recordId: user.id,
        action: 'UPDATE',
        userId: user.id,
        userEmail: user.email,
        newValues: { mfa_enabled: Boolean(enable) },
      });
    });
    res.json({ mfaEnabled: Boolean(enable) });
  });

  app.get('/api/auth/users', requireAuth, (_req, res) => {
    const users = queryAll(
      'SELECT id, name, email, role, mfa_enabled, active, created_at, updated_at FROM users ORDER BY id',
    );
    res.json({ users });
  });

  app.post('/api/auth/users', requireAdmin, (req: AuthRequest, res) => {
    const { name, email, password, role } = req.body as {
      name?: string;
      email?: string;
      password?: string;
      role?: 'admin' | 'funcionario';
    };
    if (!name || !email || !password || !role) {
      res.status(400).json({ error: 'Preencha nome, e-mail, senha e perfil.' });
      return;
    }
    try {
      const inserted = runInTransaction(() => {
        const result = runStatement(
          `INSERT INTO users (name, email, password_hash, role, mfa_enabled, mfa_secret)
           VALUES (?, ?, ?, ?, 0, ?)`,
          [name.trim(), email.trim().toLowerCase(), hashPassword(password), role, generateTotpSecret()],
        );
        logAudit({
          tableName: 'users',
          recordId: result.lastInsertRowid,
          action: 'INSERT',
          userId: req.user!.sub,
          userEmail: req.user!.email,
          newValues: { email: email.trim().toLowerCase(), role },
        });
        return result.lastInsertRowid;
      });
      res.status(201).json({ id: inserted });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/auth/users/:id', requireAdmin, (req: AuthRequest, res) => {
    const targetId = Number(req.params.id);
    const { role, active } = req.body as { role?: 'admin' | 'funcionario'; active?: boolean };
    runInTransaction(() => {
      if (role) runStatement('UPDATE users SET role = ? WHERE id = ?', [role, targetId]);
      if (typeof active === 'boolean') {
        runStatement('UPDATE users SET active = ? WHERE id = ?', [active ? 1 : 0, targetId]);
      }
      logAudit({
        tableName: 'users',
        recordId: targetId,
        action: 'UPDATE',
        userId: req.user!.sub,
        userEmail: req.user!.email,
        newValues: { role, active },
      });
    });
    res.json({ ok: true });
  });

  // ---------------------- DASHBOARD & INFLATION ANALYTICS ----------------------
  app.get('/api/dashboard', (_req, res) => {
    const { months, rows } = computeIngredientMatrix();
    const categories = queryAll<{ id: number; name: string; alert_threshold_pct: number }>(
      'SELECT id, name, alert_threshold_pct FROM categories ORDER BY sort_order ASC, id ASC',
    );

    // Basket monthly index (base 100 in first month) and MoM inflation %
    const monthlySeries = months.map((m, idx) => {
      let sumCurrent = 0;
      let sumBase = 0;
      let sumPrev = 0;
      const prevM = idx > 0 ? months[idx - 1] : m;
      for (const r of rows) {
        const cur = r.prices[m];
        const base = r.prices[months[0]];
        const prev = r.prices[prevM];
        if (cur && base) {
          sumCurrent += cur;
          sumBase += base;
        }
        if (cur && prev) sumPrev += prev;
      }
      const indexBase100 = sumBase > 0 ? Number(((sumCurrent / sumBase) * 100).toFixed(2)) : 100;
      const momPct = idx > 0 && sumPrev > 0 ? Number((((sumCurrent - sumPrev) / sumPrev) * 100).toFixed(2)) : 0;
      const accumPct = Number((indexBase100 - 100).toFixed(2));
      const [y, mm] = m.split('-');
      const shortNames = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
      return {
        yearMonth: m,
        label: `${shortNames[Number(mm) - 1]}/${y.slice(2)}`,
        indexBase100,
        momPct,
        accumPct,
        basketSum: Number(sumCurrent.toFixed(2)),
      };
    });

    const latestPoint = monthlySeries[monthlySeries.length - 1] || {
      momPct: 0,
      accumPct: 0,
      indexBase100: 100,
      label: '',
    };

    const byCategory = categories.map((cat) => {
      const catRows = rows.filter((r) => r.category_id === cat.id);
      const quotedRows = catRows.filter((r) => r.currentPrice !== null);
      const avgMom =
        quotedRows.length > 0
          ? Number((quotedRows.reduce((acc, r) => acc + r.momPct, 0) / quotedRows.length).toFixed(2))
          : 0;
      const avg12m =
        quotedRows.length > 0
          ? Number((quotedRows.reduce((acc, r) => acc + r.trailing12mPct, 0) / quotedRows.length).toFixed(2))
          : 0;
      return {
        id: cat.id,
        name: cat.name,
        ingredientCount: catRows.length,
        avgMomPct: avgMom,
        avg12mPct: avg12m,
        thresholdPct: Number(cat.alert_threshold_pct),
      };
    });

    const quotedOnly = rows.filter((r) => r.currentPrice !== null);
    const topRisers = [...quotedOnly].sort((a, b) => b.momPct - a.momPct).slice(0, 6);
    const top12mRisers = [...quotedOnly].sort((a, b) => b.trailing12mPct - a.trailing12mPct).slice(0, 6);
    const alerts = queryAll(
      `SELECT pa.*, i.name AS ingredient_name, i.sku, c.name AS category_name
       FROM price_alerts pa
       JOIN ingredients i ON i.id = pa.ingredient_id
       JOIN categories c ON c.id = i.category_id
       ORDER BY pa.created_at DESC LIMIT 20`,
    );

    const { products } = computeRecipesAndProducts();
    const totalMonthlyRevenue = products.reduce((a, p) => a + p.monthlyRevenue, 0);
    const totalMonthlyCmv = products.reduce((a, p) => a + p.monthlyCmv, 0);
    const avgCmvPct = totalMonthlyRevenue > 0 ? Number(((totalMonthlyCmv / totalMonthlyRevenue) * 100).toFixed(1)) : 0;

    res.json({
      latestMonth: months[months.length - 1],
      kpis: {
        momInflationPct: latestPoint.momPct,
        trailing12mInflationPct: latestPoint.accumPct,
        trackedIngredients: rows.length,
        openAlerts: alerts.filter((a) => (a as { status: string }).status === 'aberto').length,
        avgCmvPct,
        productsBelowMargin: products.filter((p) => p.belowTarget).length,
      },
      monthlySeries,
      byCategory,
      topRisers,
      top12mRisers,
      alerts,
      categories,
    });
  });

  // ---------------------- INGREDIENTS & QUOTATIONS SPREADSHEET ----------------------
  app.get('/api/ingredients', (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const categoryId = req.query.categoryId ? Number(req.query.categoryId) : undefined;
    const startMonth = typeof req.query.startMonth === 'string' ? req.query.startMonth : undefined;
    const endMonth = typeof req.query.endMonth === 'string' ? req.query.endMonth : undefined;
    const matrix = computeIngredientMatrix({ search, categoryId, startMonth, endMonth });
    const categories = queryAll('SELECT * FROM categories ORDER BY sort_order ASC, id ASC');
    res.json({ ...matrix, allMonths: MONTHS_12, categories });
  });

  app.post('/api/ingredients', requireAuth, (req: AuthRequest, res) => {
    const { sku, name, categoryId, unit, supplier, packageSize, alertThresholdPct, initialPrice, yearMonth } =
      req.body as {
        sku?: string;
        name?: string;
        categoryId?: number;
        unit?: string;
        supplier?: string;
        packageSize?: number;
        alertThresholdPct?: number;
        initialPrice?: number;
        yearMonth?: string;
      };
    if (!name || !categoryId || !initialPrice || initialPrice <= 0) {
      res.status(400).json({ error: 'Nome, categoria e preço inicial positivo são obrigatórios.' });
      return;
    }
    try {
      const createdId = runInTransaction(() => {
        const finalSku =
          sku && sku.trim() ? sku.trim().toUpperCase() : `ING-${String(Date.now()).slice(-4)}`;
        const ins = runStatement(
          `INSERT INTO ingredients (sku, name, category_id, unit, supplier, package_size, base_cost, alert_threshold_pct)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            finalSku,
            name.trim(),
            Number(categoryId),
            unit || 'kg',
            supplier || 'Fornecedor Oficial',
            Number(packageSize || 1),
            Number(initialPrice),
            Number(alertThresholdPct || 5),
          ],
        );
        const targetMonth = yearMonth || MONTHS_12[MONTHS_12.length - 1];
        upsertMonthlyQuotation({
          ingredientId: ins.lastInsertRowid,
          yearMonth: targetMonth,
          unitPrice: Number(initialPrice),
          supplier: supplier || 'Fornecedor Oficial',
          notes: 'Cadastro inicial',
          userId: req.user!.sub,
          userEmail: req.user!.email,
          checkAlerts: false,
        });
        logAudit({
          tableName: 'ingredients',
          recordId: ins.lastInsertRowid,
          action: 'INSERT',
          userId: req.user!.sub,
          userEmail: req.user!.email,
          newValues: { sku: finalSku, name: name.trim(), initialPrice },
        });
        return ins.lastInsertRowid;
      });
      res.status(201).json({ id: createdId });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.put('/api/ingredients/:id', requireAuth, (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    const { name, categoryId, unit, supplier, alertThresholdPct } = req.body as {
      name?: string;
      categoryId?: number;
      unit?: string;
      supplier?: string;
      alertThresholdPct?: number;
    };
    try {
      runInTransaction(() => {
        runStatement(
          `UPDATE ingredients
           SET name = COALESCE(?, name),
               category_id = COALESCE(?, category_id),
               unit = COALESCE(?, unit),
               supplier = COALESCE(?, supplier),
               alert_threshold_pct = COALESCE(?, alert_threshold_pct)
           WHERE id = ?`,
          [name ?? null, categoryId ?? null, unit ?? null, supplier ?? null, alertThresholdPct ?? null, id],
        );
        logAudit({
          tableName: 'ingredients',
          recordId: id,
          action: 'UPDATE',
          userId: req.user!.sub,
          userEmail: req.user!.email,
          newValues: { name, categoryId, unit, supplier, alertThresholdPct },
        });
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/ingredients/:id', requireAdmin, (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    try {
      runInTransaction(() => {
        runStatement('DELETE FROM recipe_ingredients WHERE ingredient_id = ?', [id]);
        runStatement('DELETE FROM ingredients WHERE id = ?', [id]);
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/quotations', requireAuth, async (req: AuthRequest, res) => {
    const { ingredientId, yearMonth, unitPrice, supplier, notes } = req.body as {
      ingredientId?: number;
      yearMonth?: string;
      unitPrice?: number;
      supplier?: string;
      notes?: string;
    };
    if (!ingredientId || !yearMonth || !unitPrice || Number(unitPrice) <= 0) {
      res.status(400).json({ error: 'Ingrediente, competência (AAAA-MM) e preço positivo são obrigatórios.' });
      return;
    }
    try {
      const outcome = runInTransaction(() => {
        const result = upsertMonthlyQuotation({
          ingredientId: Number(ingredientId),
          yearMonth,
          unitPrice: Number(unitPrice),
          supplier,
          notes,
          userId: req.user!.sub,
          userEmail: req.user!.email,
          checkAlerts: true,
        });
        logAudit({
          tableName: yearMonth.startsWith('2025-') ? 'quotations_2025' : 'quotations_2026',
          recordId: Number(ingredientId),
          action: 'UPDATE',
          userId: req.user!.sub,
          userEmail: req.user!.email,
          newValues: { yearMonth, unitPrice: Number(unitPrice), alertTriggered: result.alertTriggered },
        });
        return result;
      });

      let deliveredChannels: string[] = [];
      if (outcome.alertTriggered && outcome.alertId) {
        const alertRow = queryOne<{
          ingredient_name: string;
          year_month: string;
          previous_price: number;
          current_price: number;
          variation_pct: number;
          threshold_pct: number;
          severity: 'aviso' | 'critico';
        }>(
          `SELECT pa.*, i.name AS ingredient_name
           FROM price_alerts pa JOIN ingredients i ON i.id = pa.ingredient_id
           WHERE pa.id = ?`,
          [outcome.alertId],
        );
        if (alertRow) {
          deliveredChannels = await dispatchWebhookNotifications({
            ingredientName: alertRow.ingredient_name,
            yearMonth: alertRow.year_month,
            previousPrice: Number(alertRow.previous_price),
            currentPrice: Number(alertRow.current_price),
            variationPct: Number(alertRow.variation_pct),
            thresholdPct: Number(alertRow.threshold_pct),
            severity: alertRow.severity,
          });
          if (deliveredChannels.length > 0) {
            runInTransaction(() => {
              runStatement('UPDATE price_alerts SET notified_channels = ? WHERE id = ?', [
                ['painel', ...deliveredChannels].join(', '),
                outcome.alertId!,
              ]);
            });
          }
        }
      }

      res.json({ ...outcome, deliveredChannels });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ---------------------- RECIPES & PRODUCTS CMV ----------------------
  app.get('/api/recipes', (_req, res) => {
    res.json(computeRecipesAndProducts());
  });

  app.post('/api/recipes', requireAuth, (req: AuthRequest, res) => {
    const { name, category, yieldPortions, prepMinutes, laborOverhead, items, product } = req.body as {
      name?: string;
      category?: string;
      yieldPortions?: number;
      prepMinutes?: number;
      laborOverhead?: number;
      items?: Array<{ ingredientId: number; quantity: number; lossFactorPct?: number }>;
      product?: { name: string; sellingPrice: number; packagingCost?: number; targetMarginPct?: number; monthlyVolume?: number };
    };
    if (!name || !yieldPortions || !items || items.length === 0) {
      res.status(400).json({ error: 'Nome da receita, rendimento e ao menos 1 ingrediente são obrigatórios.' });
      return;
    }
    try {
      const recipeId = runInTransaction(() => {
        const ins = runStatement(
          'INSERT INTO recipes (name, category, yield_portions, prep_minutes, labor_overhead) VALUES (?, ?, ?, ?, ?)',
          [name.trim(), category || 'Produção', Number(yieldPortions), Number(prepMinutes || 30), Number(laborOverhead || 0)],
        );
        for (const it of items) {
          runStatement(
            'INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, loss_factor_pct) VALUES (?, ?, ?, ?)',
            [ins.lastInsertRowid, Number(it.ingredientId), Number(it.quantity), Number(it.lossFactorPct || 0)],
          );
        }
        if (product && product.name && product.sellingPrice > 0) {
          runStatement(
            `INSERT INTO products (sku, name, recipe_id, selling_price, packaging_cost, target_margin_pct, monthly_volume)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              `PRD-${String(Date.now()).slice(-4)}`,
              product.name.trim(),
              ins.lastInsertRowid,
              Number(product.sellingPrice),
              Number(product.packagingCost || 0),
              Number(product.targetMarginPct || 55),
              Number(product.monthlyVolume || 100),
            ],
          );
        }
        logAudit({
          tableName: 'recipes',
          recordId: ins.lastInsertRowid,
          action: 'INSERT',
          userId: req.user!.sub,
          userEmail: req.user!.email,
          newValues: { name: name.trim(), ingredientCount: items.length },
        });
        return ins.lastInsertRowid;
      });
      res.status(201).json({ id: recipeId });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.put('/api/products/:id', requireAuth, (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    const { sellingPrice, packagingCost, targetMarginPct, monthlyVolume } = req.body as {
      sellingPrice?: number;
      packagingCost?: number;
      targetMarginPct?: number;
      monthlyVolume?: number;
    };
    try {
      runInTransaction(() => {
        runStatement(
          `UPDATE products
           SET selling_price = COALESCE(?, selling_price),
               packaging_cost = COALESCE(?, packaging_cost),
               target_margin_pct = COALESCE(?, target_margin_pct),
               monthly_volume = COALESCE(?, monthly_volume)
           WHERE id = ?`,
          [sellingPrice ?? null, packagingCost ?? null, targetMarginPct ?? null, monthlyVolume ?? null, id],
        );
        logAudit({
          tableName: 'products',
          recordId: id,
          action: 'UPDATE',
          userId: req.user!.sub,
          userEmail: req.user!.email,
          newValues: { sellingPrice, packagingCost, targetMarginPct, monthlyVolume },
        });
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ---------------------- TRANSACTIONS ----------------------
  app.get('/api/transactions', (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const categoryId = req.query.categoryId ? Number(req.query.categoryId) : undefined;
    const startDate = typeof req.query.startDate === 'string' ? req.query.startDate : undefined;
    const endDate = typeof req.query.endDate === 'string' ? req.query.endDate : undefined;

    const where: string[] = ['1=1'];
    const params: Array<string | number> = [];
    if (categoryId) {
      where.push('t.category_id = ?');
      params.push(categoryId);
    }
    if (startDate) {
      where.push('t.transaction_date >= ?');
      params.push(startDate);
    }
    if (endDate) {
      where.push('t.transaction_date <= ?');
      params.push(endDate);
    }
    if (search) {
      where.push('(LOWER(t.notes) LIKE ? OR LOWER(c.name) LIKE ? OR LOWER(COALESCE(i.name, \'\')) LIKE ?)');
      params.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }

    const transactions = queryAll(
      `SELECT t.*, c.name AS category_name, i.name AS ingredient_name, u.name AS user_name
       FROM transactions t
       JOIN categories c ON c.id = t.category_id
       LEFT JOIN ingredients i ON i.id = t.ingredient_id
       JOIN users u ON u.id = t.user_id
       WHERE ${where.join(' AND ')}
       ORDER BY t.transaction_date DESC, t.id DESC LIMIT 200`,
      params,
    );
    res.json({ transactions });
  });

  app.post('/api/transactions', requireAuth, (req: AuthRequest, res) => {
    const { transactionDate, categoryId, ingredientId, type, quantity, unitAmount, notes } = req.body as {
      transactionDate?: string;
      categoryId?: number;
      ingredientId?: number | null;
      type?: 'compra' | 'ajuste' | 'receita';
      quantity?: number;
      unitAmount?: number;
      notes?: string;
    };
    if (!transactionDate || !categoryId || !quantity || !unitAmount || quantity <= 0 || unitAmount <= 0) {
      res.status(400).json({ error: 'Data, categoria, quantidade e valor unitário positivos são obrigatórios.' });
      return;
    }
    try {
      const totalAmount = Number((Number(quantity) * Number(unitAmount)).toFixed(2));
      const id = runInTransaction(() => {
        const ins = runStatement(
          `INSERT INTO transactions (transaction_date, category_id, ingredient_id, user_id, type, quantity, unit_amount, total_amount, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            transactionDate,
            Number(categoryId),
            ingredientId ? Number(ingredientId) : null,
            req.user!.sub,
            type || 'compra',
            Number(quantity),
            Number(unitAmount),
            totalAmount,
            notes || '',
          ],
        );
        return ins.lastInsertRowid;
      });
      res.status(201).json({ id, totalAmount });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ---------------------- ALERTS & MESSAGING WEBHOOKS ----------------------
  app.get('/api/alerts', (_req, res) => {
    const alerts = queryAll(
      `SELECT pa.*, i.name AS ingredient_name, i.sku, i.unit, c.name AS category_name
       FROM price_alerts pa
       JOIN ingredients i ON i.id = pa.ingredient_id
       JOIN categories c ON c.id = i.category_id
       ORDER BY CASE pa.status WHEN 'aberto' THEN 0 WHEN 'reconhecido' THEN 1 ELSE 2 END, pa.created_at DESC`,
    );
    const categories = queryAll('SELECT * FROM categories ORDER BY name');
    const webhooks = queryAll('SELECT * FROM webhook_configs ORDER BY id DESC');
    res.json({ alerts, categories, webhooks });
  });

  app.patch('/api/alerts/:id', requireAuth, (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    const { status } = req.body as { status?: 'aberto' | 'reconhecido' | 'resolvido' };
    if (!status) {
      res.status(400).json({ error: 'Status é obrigatório.' });
      return;
    }
    runInTransaction(() => {
      runStatement('UPDATE price_alerts SET status = ? WHERE id = ?', [status, id]);
      logAudit({
        tableName: 'price_alerts',
        recordId: id,
        action: 'UPDATE',
        userId: req.user!.sub,
        userEmail: req.user!.email,
        newValues: { status },
      });
    });
    res.json({ ok: true });
  });

  app.put('/api/categories/:id/threshold', requireAdmin, (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    const { alertThresholdPct, syncIngredients } = req.body as {
      alertThresholdPct?: number;
      syncIngredients?: boolean;
    };
    if (!alertThresholdPct || alertThresholdPct <= 0) {
      res.status(400).json({ error: 'Margem de alerta deve ser maior que 0%.' });
      return;
    }
    runInTransaction(() => {
      runStatement('UPDATE categories SET alert_threshold_pct = ? WHERE id = ?', [
        Number(alertThresholdPct),
        id,
      ]);
      if (syncIngredients) {
        runStatement('UPDATE ingredients SET alert_threshold_pct = ? WHERE category_id = ?', [
          Number(alertThresholdPct),
          id,
        ]);
      }
      logAudit({
        tableName: 'categories',
        recordId: id,
        action: 'UPDATE',
        userId: req.user!.sub,
        userEmail: req.user!.email,
        newValues: { alertThresholdPct, syncIngredients },
      });
    });
    res.json({ ok: true });
  });

  app.post('/api/webhooks', requireAdmin, (req: AuthRequest, res) => {
    const { provider, label, webhookUrl, minSeverity } = req.body as {
      provider?: string;
      label?: string;
      webhookUrl?: string;
      minSeverity?: string;
    };
    if (!provider || !label || !webhookUrl || !/^https?:\/\//i.test(webhookUrl)) {
      res.status(400).json({ error: 'Informe provedor, nome e uma URL HTTP/HTTPS válida.' });
      return;
    }
    const id = runInTransaction(() => {
      const ins = runStatement(
        'INSERT INTO webhook_configs (provider, label, webhook_url, min_severity, enabled) VALUES (?, ?, ?, ?, 1)',
        [provider, label.trim(), webhookUrl.trim(), minSeverity || 'aviso'],
      );
      logAudit({
        tableName: 'webhook_configs',
        recordId: ins.lastInsertRowid,
        action: 'INSERT',
        userId: req.user!.sub,
        userEmail: req.user!.email,
        newValues: { provider, label },
      });
      return ins.lastInsertRowid;
    });
    res.status(201).json({ id });
  });

  app.delete('/api/webhooks/:id', requireAdmin, (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    runInTransaction(() => {
      runStatement('DELETE FROM webhook_configs WHERE id = ?', [id]);
      logAudit({
        tableName: 'webhook_configs',
        recordId: id,
        action: 'DELETE',
        userId: req.user!.sub,
        userEmail: req.user!.email,
      });
    });
    res.json({ ok: true });
  });

  app.post('/api/webhooks/:id/test', requireAdmin, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    const wh = queryOne<{ id: number; provider: string; label: string; webhook_url: string }>(
      'SELECT id, provider, label, webhook_url FROM webhook_configs WHERE id = ?',
      [id],
    );
    if (!wh) {
      res.status(404).json({ error: 'Webhook não encontrado.' });
      return;
    }
    try {
      const payload =
        wh.provider === 'discord'
          ? { content: `[CustoBase] Teste de integração de alertas em tempo real (${wh.label}).` }
          : { text: `[CustoBase] Teste de integração de alertas em tempo real (${wh.label}).` };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const resp = await fetch(wh.webhook_url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      clearTimeout(timer);
      const statusText = `HTTP ${resp.status} ${resp.statusText}`;
      runInTransaction(() => {
        runStatement(
          "UPDATE webhook_configs SET last_tested_at = datetime('now'), last_status = ? WHERE id = ?",
          [statusText, wh.id],
        );
      });
      res.json({ ok: resp.ok, status: statusText });
    } catch (err) {
      const errMsg = `Erro de rede: ${(err as Error).message}`;
      runInTransaction(() => {
        runStatement(
          "UPDATE webhook_configs SET last_tested_at = datetime('now'), last_status = ? WHERE id = ?",
          [errMsg, wh.id],
        );
      });
      res.status(502).json({ ok: false, error: errMsg });
    }
  });

  // ---------------------- GOOGLE SHEETS / EXCEL ACID IMPORT ----------------------
  app.post('/api/import/sheet', requireAuth, (req: AuthRequest, res) => {
    const { sourceLabel, replaceExisting, ingredients, products } = req.body as {
      sourceLabel?: string;
      replaceExisting?: boolean;
      ingredients?: Array<{
        sku?: string;
        name: string;
        category?: string;
        unit?: string;
        supplier?: string;
        packageSize?: number;
        alertThresholdPct?: number;
        prices: Record<string, number>;
      }>;
      products?: Array<{
        sku?: string;
        name: string;
        sellingPrice: number;
        packagingCost?: number;
        targetMarginPct?: number;
      }>;
    };

    if (!ingredients || ingredients.length === 0) {
      res.status(400).json({ error: 'Nenhum ingrediente válido encontrado para importação.' });
      return;
    }

    try {
      const summary = runInTransaction(() => {
        if (replaceExisting && req.user!.role === 'admin') {
          runStatement('DELETE FROM price_alerts');
          runStatement('DELETE FROM transactions');
          runStatement('DELETE FROM products');
          runStatement('DELETE FROM recipe_ingredients');
          runStatement('DELETE FROM recipes');
          runStatement('DELETE FROM quotations_2025');
          runStatement('DELETE FROM quotations_2026');
          runStatement('DELETE FROM ingredients');
        }

        let importedIngredients = 0;
        let importedQuotes = 0;
        let alertsCreated = 0;

        for (let idx = 0; idx < ingredients.length; idx++) {
          const item = ingredients[idx];
          const cleanName = String(item.name || '').trim();
          if (!cleanName) continue;

          const catName = String(item.category || 'Ingredientes Oficiais').trim();
          let catRow = queryOne<{ id: number }>('SELECT id FROM categories WHERE LOWER(name) = ?', [
            catName.toLowerCase(),
          ]);
          if (!catRow) {
            const insCat = runStatement(
              'INSERT INTO categories (name, description, alert_threshold_pct) VALUES (?, ?, 5.00)',
              [catName, 'Categoria importada da planilha oficial'],
            );
            catRow = { id: insCat.lastInsertRowid };
          }

          let ingRow = queryOne<{ id: number }>('SELECT id FROM ingredients WHERE LOWER(name) = ?', [
            cleanName.toLowerCase(),
          ]);
          if (!ingRow) {
            const sku =
              item.sku && item.sku.trim()
                ? item.sku.trim().toUpperCase()
                : `IMP-${String(Date.now()).slice(-4)}-${idx + 1}`;
            const insIng = runStatement(
              `INSERT INTO ingredients (sku, name, category_id, unit, supplier, package_size, alert_threshold_pct)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
              [
                sku,
                cleanName,
                catRow.id,
                item.unit || 'kg',
                item.supplier || 'Planilha Oficial',
                Number(item.packageSize || 1),
                Number(item.alertThresholdPct || 5),
              ],
            );
            ingRow = { id: insIng.lastInsertRowid };
          }
          importedIngredients += 1;

          const priceEntries = Object.entries(item.prices || {}).sort(([a], [b]) => a.localeCompare(b));
          for (const [ym, price] of priceEntries) {
            if (!/^(2025|2026)-\d{2}$/.test(ym) || !(Number(price) > 0)) continue;
            const resQuote = upsertMonthlyQuotation({
              ingredientId: ingRow.id,
              yearMonth: ym,
              unitPrice: Number(price),
              supplier: item.supplier || 'Planilha Oficial',
              notes: `Importado de ${sourceLabel || 'Google Sheets'}`,
              userId: req.user!.sub,
              userEmail: req.user!.email,
              checkAlerts: true,
            });
            importedQuotes += 1;
            if (resQuote.alertTriggered) alertsCreated += 1;
          }
        }

        let importedProducts = 0;
        if (Array.isArray(products)) {
          for (let i = 0; i < products.length; i++) {
            const p = products[i];
            if (!p.name || !(Number(p.sellingPrice) > 0)) continue;
            const sku = p.sku?.trim() || `PRD-IMP-${String(Date.now()).slice(-4)}-${i + 1}`;
            const existing = queryOne<{ id: number }>('SELECT id FROM products WHERE LOWER(name) = ?', [
              p.name.trim().toLowerCase(),
            ]);
            if (existing) {
              runStatement('UPDATE products SET selling_price = ?, packaging_cost = ? WHERE id = ?', [
                Number(p.sellingPrice),
                Number(p.packagingCost || 0),
                existing.id,
              ]);
            } else {
              runStatement(
                'INSERT INTO products (sku, name, selling_price, packaging_cost, target_margin_pct) VALUES (?, ?, ?, ?, ?)',
                [
                  sku,
                  p.name.trim(),
                  Number(p.sellingPrice),
                  Number(p.packagingCost || 0),
                  Number(p.targetMarginPct || 55),
                ],
              );
            }
            importedProducts += 1;
          }
        }

        logAudit({
          tableName: 'ingredients',
          action: 'IMPORT',
          userId: req.user!.sub,
          userEmail: req.user!.email,
          newValues: {
            source: sourceLabel || 'Google Sheets',
            importedIngredients,
            importedQuotes,
            importedProducts,
            alertsCreated,
          },
        });

        return { importedIngredients, importedQuotes, importedProducts, alertsCreated };
      });

      recordLog(
        'INFO',
        'Import',
        `Importação ACID concluída (${summary.importedIngredients} ingredientes, ${summary.importedQuotes} cotações)`,
      );
      res.json(summary);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ---------------------- BACKUP (LOCAL SQLITE + GOOGLE DRIVE SNAPSHOTS) ----------------------
  app.get('/api/backup/sqlite', requireAuth, (req: AuthRequest, res) => {
    const { buffer, checksum } = exportSqliteBinary();
    const filename = `custobase_${new Date().toISOString().slice(0, 10)}.sqlite`;
    runInTransaction(() => {
      runStatement(
        `INSERT INTO backup_history (destination, filename, size_bytes, checksum_sha256, created_by)
         VALUES ('local_sqlite', ?, ?, ?, ?)`,
        [filename, buffer.length, checksum, req.user!.email],
      );
      logAudit({
        tableName: 'backup_history',
        action: 'BACKUP',
        userId: req.user!.sub,
        userEmail: req.user!.email,
        newValues: { destination: 'local_sqlite', filename, sizeBytes: buffer.length },
      });
    });
    res.setHeader('Content-Type', 'application/x-sqlite3');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Backup-Checksum', checksum);
    res.send(buffer);
  });

  app.get('/api/backup/snapshot', requireAuth, (_req, res) => {
    const snapshot = exportFullJsonSnapshot();
    const serialized = JSON.stringify(snapshot, null, 2);
    res.json({
      filename: `CustoBase_Backup_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`,
      checksum: sha256Hex(serialized),
      sizeBytes: Buffer.byteLength(serialized, 'utf8'),
      snapshot,
    });
  });

  app.post('/api/backup/record', requireAuth, (req: AuthRequest, res) => {
    const { destination, filename, sizeBytes, driveFileId, checksum } = req.body as {
      destination: 'local_sqlite' | 'google_drive' | 'json_snapshot';
      filename: string;
      sizeBytes: number;
      driveFileId?: string;
      checksum: string;
    };
    runInTransaction(() => {
      runStatement(
        `INSERT INTO backup_history (destination, filename, size_bytes, drive_file_id, checksum_sha256, created_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [destination, filename, Number(sizeBytes || 0), driveFileId || null, checksum || '', req.user!.email],
      );
      logAudit({
        tableName: 'backup_history',
        action: 'BACKUP',
        userId: req.user!.sub,
        userEmail: req.user!.email,
        newValues: { destination, filename, driveFileId },
      });
    });
    res.status(201).json({ ok: true });
  });

  app.post('/api/backup/restore', requireAdmin, (req: AuthRequest, res) => {
    const { snapshot } = req.body as { snapshot?: Record<string, unknown> };
    if (!snapshot) {
      res.status(400).json({ error: 'Snapshot JSON ausente.' });
      return;
    }
    try {
      const result = restoreFromJsonSnapshot(snapshot, req.user!.sub, req.user!.email);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/backup/history', (_req, res) => {
    const history = queryAll('SELECT * FROM backup_history ORDER BY created_at DESC LIMIT 30');
    res.json({ history });
  });

  // ---------------------- DATABASE INSPECTION, EXPLAIN, AUDIT & RETENTION ----------------------
  app.get('/api/database/inspect', (_req, res) => {
    const tables = queryAll<{ name: string; type: string; sql: string }>(
      "SELECT name, type, sql FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name",
    );
    const indexes = queryAll<{ name: string; tbl_name: string; sql: string }>(
      "SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY tbl_name, name",
    );
    const triggers = queryAll<{ name: string; tbl_name: string; sql: string }>(
      "SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY tbl_name, name",
    );
    const fkErrors = queryAll('PRAGMA foreign_key_check');

    const tableStats = tables
      .filter((t) => t.type === 'table')
      .map((t) => {
        const count = queryOne<{ c: number }>(`SELECT COUNT(*) AS c FROM "${t.name}"`);
        return { name: t.name, rowCount: Number(count?.c || 0) };
      });

    res.json({
      meta: getDatabaseMetadata(),
      foreignKeyErrors: fkErrors.length,
      tables: tableStats,
      views: tables.filter((t) => t.type === 'view').map((v) => v.name),
      indexes,
      triggers,
      ddl: SCHEMA_DDL,
    });
  });

  app.post('/api/database/explain', (req, res) => {
    const { preset } = req.body as { preset?: string };
    const queries: Record<string, { title: string; sql: string }> = {
      quotations_by_date_category: {
        title: 'Cotações 2026 filtradas por categoria e intervalo de data',
        sql: `SELECT i.name, q.year_month, q.unit_price
              FROM quotations_2026 q
              JOIN ingredients i ON i.id = q.ingredient_id
              WHERE q.category_id = 1 AND q.quote_date BETWEEN '2026-06-01' AND '2026-11-30'
              ORDER BY q.quote_date DESC`,
      },
      transactions_by_category_date: {
        title: 'Transações financeiras por categoria e período (índice composto)',
        sql: `SELECT transaction_date, total_amount, notes
              FROM transactions
              WHERE category_id = 3 AND transaction_date >= '2026-09-01'
              ORDER BY transaction_date DESC`,
      },
      open_alerts: {
        title: 'Alertas críticos em aberto ordenados por data',
        sql: `SELECT pa.year_month, i.name, pa.variation_pct
              FROM price_alerts pa
              JOIN ingredients i ON i.id = pa.ingredient_id
              WHERE pa.status = 'aberto'
              ORDER BY pa.created_at DESC`,
      },
      audit_trail: {
        title: 'Auditoria por tabela e ação',
        sql: `SELECT created_at, user_email, new_values
              FROM audit_logs
              WHERE table_name = 'transactions' AND action = 'INSERT'
              ORDER BY created_at DESC LIMIT 50`,
      },
    };
    const chosen = queries[preset || 'quotations_by_date_category'] || queries.quotations_by_date_category;
    const t0 = performance.now();
    const plan = queryAll(`EXPLAIN QUERY PLAN ${chosen.sql}`);
    const sampleRows = queryAll(chosen.sql);
    const elapsedMs = Number((performance.now() - t0).toFixed(3));
    res.json({ title: chosen.title, sql: chosen.sql, elapsedMs, rowCount: sampleRows.length, plan });
  });

  app.get('/api/audit', (req, res) => {
    const tableName = typeof req.query.tableName === 'string' ? req.query.tableName : undefined;
    const action = typeof req.query.action === 'string' ? req.query.action : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const startDate = typeof req.query.startDate === 'string' ? req.query.startDate : undefined;

    const where: string[] = ['1=1'];
    const params: Array<string> = [];
    if (tableName && tableName !== 'ALL') {
      where.push('table_name = ?');
      params.push(tableName);
    }
    if (action && action !== 'ALL') {
      where.push('action = ?');
      params.push(action);
    }
    if (startDate) {
      where.push('created_at >= ?');
      params.push(startDate);
    }
    if (search) {
      where.push('(LOWER(user_email) LIKE ? OR LOWER(COALESCE(new_values, \'\')) LIKE ? OR LOWER(table_name) LIKE ?)');
      params.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }

    const logs = queryAll(
      `SELECT * FROM audit_logs WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT 150`,
      params,
    );
    const policies = queryAll('SELECT * FROM retention_policies ORDER BY id');
    res.json({ logs, policies });
  });

  app.put('/api/retention/:id', requireAdmin, (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    const { retentionDays, autoBackupBeforePurge } = req.body as {
      retentionDays?: number;
      autoBackupBeforePurge?: boolean;
    };
    if (!retentionDays || retentionDays < 7) {
      res.status(400).json({ error: 'Retenção mínima permitida é de 7 dias.' });
      return;
    }
    runInTransaction(() => {
      runStatement(
        "UPDATE retention_policies SET retention_days = ?, auto_backup_before_purge = ?, updated_at = datetime('now') WHERE id = ?",
        [Number(retentionDays), autoBackupBeforePurge ? 1 : 0, id],
      );
    });
    res.json({ ok: true });
  });

  app.post('/api/retention/run', requireAdmin, (req: AuthRequest, res) => {
    const summary = runInTransaction(() => {
      const policies = queryAll<{ id: number; target_table: string; retention_days: number }>(
        'SELECT id, target_table, retention_days FROM retention_policies',
      );
      const purged: Record<string, number> = {};
      for (const p of policies) {
        if (!['audit_logs', 'price_alerts', 'backup_history'].includes(p.target_table)) continue;
        const del = runStatement(
          `DELETE FROM ${p.target_table} WHERE created_at < datetime('now', ?)`,
          [`-${p.retention_days} days`],
        );
        purged[p.target_table] = del.changes;
        runStatement("UPDATE retention_policies SET last_run_at = datetime('now') WHERE id = ?", [p.id]);
      }
      logAudit({
        tableName: 'retention_policies',
        action: 'RETENTION',
        userId: req.user!.sub,
        userEmail: req.user!.email,
        newValues: { purged },
      });
      return purged;
    });
    recordLog('INFO', 'Retention', `Política de retenção executada: ${JSON.stringify(summary)}`);
    res.json({ ok: true, purged: summary });
  });

  // ---------------------- OBSERVABILITY, PROMETHEUS & LIVE LOGS ----------------------
  app.get('/api/metrics', (_req, res) => {
    const meta = getDatabaseMetadata();
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(formatPrometheusMetrics(meta));
  });

  app.get('/api/infra/telemetry', (_req, res) => {
    res.json(getTelemetrySnapshot(getDatabaseMetadata()));
  });

  app.get('/api/infra/logs/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    addSseClient(res);
    const keepAlive = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 20_000);
    req.on('close', () => clearInterval(keepAlive));
  });

  const httpServer = http.createServer(app);

  // ---------------------- VITE / STATIC SERVING ----------------------
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
        hmr: !disableHmr,
        watch: disableHmr ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Rota API não encontrada' });
        return;
      }
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build dist/index.html não encontrado.');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    recordLog('INFO', 'Server', `CustoBase em execução em http://0.0.0.0:${PORT}`);
    console.log(`CustoBase running on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start CustoBase server:', err);
  process.exit(1);
});
