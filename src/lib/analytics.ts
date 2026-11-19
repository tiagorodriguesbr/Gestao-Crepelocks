import { MONTHS_12 } from './seedData';
import type {
  CategoryInflationStat,
  CategoryRow,
  DashboardPayload,
  FsIngredientDoc,
  FsProductDoc,
  FsRecipeDoc,
  IngredientMatrixRow,
  MonthlySeriesPoint,
  PriceAlertRow,
  ProductDetail,
  RecipeDetail,
} from '../types';

export function getAllAvailableMonths(ingredients: FsIngredientDoc[]): string[] {
  const set = new Set<string>(MONTHS_12);
  for (const ing of ingredients) {
    if (ing.prices) {
      for (const ym of Object.keys(ing.prices)) {
        if (/^\d{4}-\d{2}$/.test(ym)) set.add(ym);
      }
    }
  }
  return Array.from(set).sort();
}

export function computeIngredientMatrix(
  ingredients: FsIngredientDoc[],
  filters?: {
    categoryId?: string;
    search?: string;
    startMonth?: string;
    endMonth?: string;
  },
): { months: string[]; allMonths: string[]; rows: IngredientMatrixRow[] } {
  const allMonths = getAllAvailableMonths(ingredients);
  const start = filters?.startMonth || allMonths[0];
  const end = filters?.endMonth || allMonths[allMonths.length - 1];
  const activeMonths = allMonths.filter((m) => m >= start && m <= end);
  const months = activeMonths.length > 0 ? activeMonths : allMonths;

  const latestMonth = months[months.length - 1];
  const prevMonth = months.length >= 2 ? months[months.length - 2] : months[0];
  const firstMonth = months[0];

  const q = filters?.search?.trim().toLowerCase() || '';

  const filtered = ingredients
    .filter((ing) => ing.active !== false)
    .filter((ing) => (!filters?.categoryId ? true : ing.categoryId === filters.categoryId))
    .filter((ing) => {
      if (!q) return true;
      return (
        ing.name.toLowerCase().includes(q) ||
        ing.sku.toLowerCase().includes(q) ||
        ing.supplier.toLowerCase().includes(q) ||
        ing.categoryName.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      if (a.categorySortOrder !== b.categorySortOrder) {
        return a.categorySortOrder - b.categorySortOrder;
      }
      if (a.sortOrder !== b.sortOrder) {
        return a.sortOrder - b.sortOrder;
      }
      return a.name.localeCompare(b.name, 'pt-BR');
    });

  const rows: IngredientMatrixRow[] = filtered.map((ing) => {
    const filteredPrices: Record<string, number> = {};
    for (const m of months) {
      const val = ing.prices?.[m];
      if (typeof val === 'number' && val > 0) {
        filteredPrices[m] = val;
      }
    }
    const orderedKeys = Object.keys(filteredPrices).sort();
    const hasQuotes = orderedKeys.length > 0;
    const currentPrice = hasQuotes
      ? (filteredPrices[latestMonth] ?? filteredPrices[orderedKeys[orderedKeys.length - 1]])
      : null;
    const previousPrice = hasQuotes ? (filteredPrices[prevMonth] ?? currentPrice ?? 0) : 0;
    const basePrice = hasQuotes ? (filteredPrices[firstMonth] ?? currentPrice ?? 0) : 0;

    const momPct =
      currentPrice !== null && previousPrice > 0
        ? Number((((currentPrice - previousPrice) / previousPrice) * 100).toFixed(2))
        : 0;
    const trailing12mPct =
      currentPrice !== null && basePrice > 0
        ? Number((((currentPrice - basePrice) / basePrice) * 100).toFixed(2))
        : 0;

    const threshold = Number(ing.alertThresholdPct || 5);
    const status: IngredientMatrixRow['status'] = !hasQuotes
      ? 'sem_cotacao'
      : momPct > threshold * 1.5
        ? 'critico'
        : momPct > threshold
          ? 'atencao'
          : momPct < -0.5
            ? 'queda'
            : 'estavel';

    return {
      id: ing.id,
      sku: ing.sku,
      name: ing.name,
      category_id: ing.categoryId,
      category_name: ing.categoryName,
      category_sort_order: ing.categorySortOrder,
      sort_order: ing.sortOrder,
      unit: ing.unit,
      supplier: ing.supplier,
      package_size: Number(ing.packageSize || 1),
      base_cost: ing.baseCost !== null && ing.baseCost !== undefined ? Number(ing.baseCost) : null,
      alert_threshold_pct: threshold,
      prices: filteredPrices,
      currentPrice,
      previousPrice,
      basePrice,
      momPct,
      trailing12mPct,
      status,
    };
  });

  return { months, allMonths, rows };
}

export function computeRecipesAndProducts(
  recipes: FsRecipeDoc[],
  products: FsProductDoc[],
  ingredients: FsIngredientDoc[],
): { recipes: RecipeDetail[]; products: ProductDetail[] } {
  const allMonths = getAllAvailableMonths(ingredients);
  const latestMonth = allMonths[allMonths.length - 1];
  const baseMonth = allMonths[0];

  const ingById = new Map<string, FsIngredientDoc>();
  for (const ing of ingredients) ingById.set(ing.id, ing);

  const recipeCostMap = new Map<string, { currentPerPortion: number; basePerPortion: number }>();

  const enrichedRecipes: RecipeDetail[] = [...recipes]
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
    .map((r) => {
      const items = (r.items || []).map((it, idx) => {
        const ing = ingById.get(it.ingredientId);
        const priceEntries = ing?.prices ? Object.entries(ing.prices).sort(([a], [b]) => a.localeCompare(b)) : [];
        const curUnit =
          ing?.prices?.[latestMonth] ??
          (priceEntries.length > 0 ? priceEntries[priceEntries.length - 1][1] : ing?.baseCost ?? 0);
        const oldUnit =
          ing?.prices?.[baseMonth] ??
          (priceEntries.length > 0 ? priceEntries[0][1] : curUnit);

        const effectiveQty = Number(it.quantity) / Math.max(0.01, 1 - Number(it.lossFactorPct) / 100);
        const currentCost = Number((effectiveQty * curUnit).toFixed(2));
        const baseCost = Number((effectiveQty * oldUnit).toFixed(2));
        return {
          id: `${r.id}_${it.ingredientId}_${idx}`,
          recipe_id: r.id,
          ingredient_id: it.ingredientId,
          ingredient_name: ing?.name || it.ingredientName,
          unit: ing?.unit || it.unit,
          quantity: Number(it.quantity),
          loss_factor_pct: Number(it.lossFactorPct),
          currentUnitPrice: curUnit,
          currentCost,
          baseCost,
        };
      });

      const ingredientsTotal = items.reduce((acc, it) => acc + it.currentCost, 0);
      const baseIngredientsTotal = items.reduce((acc, it) => acc + it.baseCost, 0);
      const totalBatchCost = Number((ingredientsTotal + Number(r.laborOverhead)).toFixed(2));
      const baseBatchCost = Number((baseIngredientsTotal + Number(r.laborOverhead)).toFixed(2));
      const costPerPortion = Number((totalBatchCost / Math.max(1, Number(r.yieldPortions))).toFixed(2));
      const baseCostPerPortion = Number((baseBatchCost / Math.max(1, Number(r.yieldPortions))).toFixed(2));
      const inflation12mPct =
        baseCostPerPortion > 0
          ? Number((((costPerPortion - baseCostPerPortion) / baseCostPerPortion) * 100).toFixed(2))
          : 0;

      recipeCostMap.set(r.id, { currentPerPortion: costPerPortion, basePerPortion: baseCostPerPortion });

      return {
        id: r.id,
        name: r.name,
        category: r.category,
        yield_portions: Number(r.yieldPortions),
        prep_minutes: Number(r.prepMinutes),
        labor_overhead: Number(r.laborOverhead),
        notes: r.notes || '',
        ingredientsTotal: Number(ingredientsTotal.toFixed(2)),
        totalBatchCost,
        costPerPortion,
        baseCostPerPortion,
        inflation12mPct,
        items,
      };
    });

  const enrichedProducts: ProductDetail[] = [...products]
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
    .map((p) => {
      const rCost = p.recipeId ? recipeCostMap.get(p.recipeId) : undefined;
      const recipeCost = rCost?.currentPerPortion ?? 0;
      const baseRecipeCost = rCost?.basePerPortion ?? 0;
      const totalCmv = Number((recipeCost + Number(p.packagingCost)).toFixed(2));
      const baseCmv = Number((baseRecipeCost + Number(p.packagingCost)).toFixed(2));
      const sellingPrice = Number(p.sellingPrice);
      const grossMarginPct =
        sellingPrice > 0 ? Number((((sellingPrice - totalCmv) / sellingPrice) * 100).toFixed(2)) : 0;
      const baseMarginPct =
        sellingPrice > 0 ? Number((((sellingPrice - baseCmv) / sellingPrice) * 100).toFixed(2)) : 0;
      const marginDeltaPts = Number((grossMarginPct - baseMarginPct).toFixed(2));
      const suggestedPrice = Number(
        (totalCmv / Math.max(0.05, 1 - Number(p.targetMarginPct) / 100)).toFixed(2),
      );
      const monthlyRevenue = Number((sellingPrice * Number(p.monthlyVolume)).toFixed(2));
      const monthlyCmv = Number((totalCmv * Number(p.monthlyVolume)).toFixed(2));

      return {
        id: p.id,
        sku: p.sku,
        name: p.name,
        recipe_id: p.recipeId,
        selling_price: sellingPrice,
        packaging_cost: Number(p.packagingCost),
        target_margin_pct: Number(p.targetMarginPct),
        monthly_volume: Number(p.monthlyVolume),
        recipeCost,
        totalCmv,
        grossMarginPct,
        baseMarginPct,
        marginDeltaPts,
        suggestedPrice,
        monthlyRevenue,
        monthlyCmv,
        belowTarget: grossMarginPct < Number(p.targetMarginPct),
      };
    });

  return { recipes: enrichedRecipes, products: enrichedProducts };
}

export function computeDashboardPayload(params: {
  categories: CategoryRow[];
  ingredients: FsIngredientDoc[];
  recipes: FsRecipeDoc[];
  products: FsProductDoc[];
  alerts: PriceAlertRow[];
}): DashboardPayload {
  const { months, rows } = computeIngredientMatrix(params.ingredients);
  const sortedCats = [...params.categories].sort((a, b) => a.sort_order - b.sort_order);

  const shortNames = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

  const monthlySeries: MonthlySeriesPoint[] = months.map((m, idx) => {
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
    return {
      yearMonth: m,
      label: `${shortNames[Number(mm) - 1] || mm}/${y.slice(2)}`,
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

  const byCategory: CategoryInflationStat[] = sortedCats.map((cat) => {
    const catRows = rows.filter((r) => r.category_id === cat.id);
    const quotedRows = catRows.filter((r) => r.currentPrice !== null);
    const avgMom =
      quotedRows.length > 0
        ? Number((quotedRows.reduce((s, r) => s + r.momPct, 0) / quotedRows.length).toFixed(2))
        : 0;
    const avg12m =
      quotedRows.length > 0
        ? Number((quotedRows.reduce((s, r) => s + r.trailing12mPct, 0) / quotedRows.length).toFixed(2))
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

  const quotedRows = rows.filter((r) => r.currentPrice !== null);
  const topRisers = [...quotedRows].sort((a, b) => b.momPct - a.momPct).slice(0, 6);
  const top12mRisers = [...quotedRows].sort((a, b) => b.trailing12mPct - a.trailing12mPct).slice(0, 6);

  const openAlerts = params.alerts.filter((a) => a.status === 'aberto');
  const { products: computedProducts } = computeRecipesAndProducts(
    params.recipes,
    params.products,
    params.ingredients,
  );
  const avgCmvPct =
    computedProducts.length > 0
      ? Number(
          (
            computedProducts.reduce(
              (acc, p) => acc + (p.selling_price > 0 ? (p.totalCmv / p.selling_price) * 100 : 0),
              0,
            ) / computedProducts.length
          ).toFixed(1),
        )
      : 0;
  const productsBelowMargin = computedProducts.filter((p) => p.belowTarget).length;

  return {
    latestMonth: months[months.length - 1] || MONTHS_12[MONTHS_12.length - 1],
    kpis: {
      momInflationPct: latestPoint.momPct,
      trailing12mInflationPct: latestPoint.accumPct,
      trackedIngredients: rows.length,
      openAlerts: openAlerts.length,
      avgCmvPct,
      productsBelowMargin,
    },
    monthlySeries,
    byCategory,
    topRisers,
    top12mRisers,
    alerts: [...params.alerts].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    categories: sortedCats,
  };
}
