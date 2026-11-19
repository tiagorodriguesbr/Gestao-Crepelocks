import { MONTHS_12 } from './seedData';
import { MENU_CATEGORY_ORDER, inferLegacyProductCategory } from './menuCatalog';
import type {
  CategoryInflationStat,
  CategoryRow,
  CmvMonthlySeriesPoint,
  DashboardPayload,
  FsIngredientDoc,
  FsProductDoc,
  FsRecipeDoc,
  IngredientMatrixRow,
  InsightItem,
  MonthlySeriesPoint,
  ProductDetail,
  ProductMonthCell,
  RecipeDetail,
} from '../types';

const SHORT_MONTHS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

function shortLabel(ym: string): string {
  const [y, mm] = ym.split('-');
  return `${SHORT_MONTHS[Number(mm) - 1] || mm}/${y.slice(2)}`;
}

export function getAllAvailableMonths(
  ingredients: FsIngredientDoc[],
  products?: FsProductDoc[],
): string[] {
  const set = new Set<string>(MONTHS_12);
  for (const ing of ingredients) {
    if (ing.prices) {
      for (const ym of Object.keys(ing.prices)) {
        if (/^\d{4}-\d{2}$/.test(ym)) set.add(ym);
      }
    }
  }
  if (products) {
    for (const p of products) {
      if (p.monthlyPrices) {
        for (const ym of Object.keys(p.monthlyPrices)) {
          if (/^\d{4}-\d{2}$/.test(ym)) set.add(ym);
        }
      }
      if (p.monthlyManualCosts) {
        for (const ym of Object.keys(p.monthlyManualCosts)) {
          if (/^\d{4}-\d{2}$/.test(ym)) set.add(ym);
        }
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

function getIngredientPriceForMonth(ing: FsIngredientDoc | undefined, ym: string): number {
  if (!ing) return 0;
  if (ing.prices && typeof ing.prices[ym] === 'number' && ing.prices[ym] > 0) {
    return ing.prices[ym];
  }
  const keys = Object.keys(ing.prices || {}).sort();
  // Try closest earlier month, otherwise earliest available or baseCost
  let fallback = 0;
  for (const k of keys) {
    if (k <= ym && ing.prices[k] > 0) fallback = ing.prices[k];
  }
  if (fallback > 0) return fallback;
  if (keys.length > 0 && ing.prices[keys[0]] > 0) return ing.prices[keys[0]];
  return ing.baseCost && ing.baseCost > 0 ? ing.baseCost : 0;
}

function computeRecipeItemUnitCost(
  it: FsRecipeDoc['items'][number],
  ing: FsIngredientDoc | undefined,
  ym: string,
): number {
  const monthPrice = ing ? getIngredientPriceForMonth(ing, ym) : 0;

  if (typeof it.unitCostRef === 'number' && Number.isFinite(it.unitCostRef) && it.unitCostRef >= 0) {
    if (
      ing &&
      monthPrice > 0 &&
      typeof it.refBasePrice === 'number' &&
      Number.isFinite(it.refBasePrice) &&
      it.refBasePrice > 0
    ) {
      return it.unitCostRef * (monthPrice / it.refBasePrice);
    }
    return it.unitCostRef;
  }

  if (ing && monthPrice > 0) {
    const ingUnit = (ing.unit || '').trim().toLowerCase();
    const itemUnit = (it.unit || '').trim().toLowerCase();
    if ((ingUnit === 'kg' && itemUnit === 'g') || (ingUnit === 'l' && itemUnit === 'ml')) {
      return monthPrice / 1000;
    }
    if ((ingUnit === 'g' && itemUnit === 'kg') || (ingUnit === 'ml' && itemUnit === 'l')) {
      return monthPrice * 1000;
    }
    return monthPrice;
  }

  return 0;
}

export function computeRecipesAndProducts(
  recipes: FsRecipeDoc[],
  products: FsProductDoc[],
  ingredients: FsIngredientDoc[],
): {
  months: string[];
  recipes: RecipeDetail[];
  products: ProductDetail[];
  cmvMonthlySeries: CmvMonthlySeriesPoint[];
} {
  const months = getAllAvailableMonths(ingredients, products);
  const latestMonth = months[months.length - 1];
  const baseMonth = months[0];

  const ingById = new Map<string, FsIngredientDoc>();
  for (const ing of ingredients) ingById.set(ing.id, ing);

  const recipeMonthlyMap = new Map<string, Record<string, number>>();

  const enrichedRecipes: RecipeDetail[] = [...recipes]
    .sort((a, b) => {
      const catA = a.category || inferLegacyProductCategory(a.name);
      const catB = b.category || inferLegacyProductCategory(b.name);
      const ordCatA = MENU_CATEGORY_ORDER[catA] ?? 999;
      const ordCatB = MENU_CATEGORY_ORDER[catB] ?? 999;
      if (ordCatA !== ordCatB) return ordCatA - ordCatB;
      const sortA = Number(a.sortOrder || 0);
      const sortB = Number(b.sortOrder || 0);
      if (sortA !== sortB && sortA > 0 && sortB > 0) return sortA - sortB;
      return a.name.localeCompare(b.name, 'pt-BR');
    })
    .map((r) => {
      const category = r.category || inferLegacyProductCategory(r.name);
      const subcategory = r.subcategory || '';
      const sortOrder = Number(r.sortOrder || 0);
      const monthlyCostPerPortion: Record<string, number> = {};
      const yieldP = Math.max(1, Number(r.yieldPortions || 1));
      const overhead = Number(r.laborOverhead || 0);

      for (const ym of months) {
        let sumIng = 0;
        for (const it of r.items || []) {
          const ing = it.ingredientId ? ingById.get(it.ingredientId) : undefined;
          const unitCost = computeRecipeItemUnitCost(it, ing, ym);
          const effectiveQty = Number(it.quantity) / Math.max(0.01, 1 - Number(it.lossFactorPct || 0) / 100);
          sumIng += effectiveQty * unitCost;
        }
        monthlyCostPerPortion[ym] = Number(((sumIng + overhead) / yieldP).toFixed(2));
      }

      recipeMonthlyMap.set(r.id, monthlyCostPerPortion);

      const items = (r.items || []).map((it, idx) => {
        const ing = it.ingredientId ? ingById.get(it.ingredientId) : undefined;
        const curUnit = computeRecipeItemUnitCost(it, ing, latestMonth);
        const oldUnit = computeRecipeItemUnitCost(it, ing, baseMonth);
        const effectiveQty = Number(it.quantity) / Math.max(0.01, 1 - Number(it.lossFactorPct || 0) / 100);
        const itemUnit = it.unit || ing?.unit || 'g';
        return {
          id: `${r.id}_${it.ingredientId || 'custom'}_${idx}`,
          recipe_id: r.id,
          ingredient_id: it.ingredientId || '',
          ingredient_name: it.ingredientName || ing?.name || 'Item',
          linked_ingredient_name: ing ? ing.name : null,
          unit: itemUnit,
          quantity: Number(it.quantity),
          loss_factor_pct: Number(it.lossFactorPct || 0),
          unit_cost_ref:
            typeof it.unitCostRef === 'number' && Number.isFinite(it.unitCostRef)
              ? it.unitCostRef
              : null,
          ref_base_price:
            typeof it.refBasePrice === 'number' && Number.isFinite(it.refBasePrice)
              ? it.refBasePrice
              : null,
          isLinkedToIngredient: Boolean(ing),
          currentUnitPrice: curUnit,
          currentCost: Number((effectiveQty * curUnit).toFixed(2)),
          baseCost: Number((effectiveQty * oldUnit).toFixed(2)),
        };
      });

      const totalWeightGrams = Number(
        items.reduce((acc, it) => acc + Number(it.quantity || 0), 0).toFixed(1),
      );
      const ingredientsTotal = Number(items.reduce((acc, it) => acc + it.currentCost, 0).toFixed(2));
      const totalBatchCost = Number((ingredientsTotal + overhead).toFixed(2));
      const costPerPortion = monthlyCostPerPortion[latestMonth] ?? Number((totalBatchCost / yieldP).toFixed(2));
      const baseCostPerPortion = monthlyCostPerPortion[baseMonth] ?? costPerPortion;
      const inflation12mPct =
        baseCostPerPortion > 0
          ? Number((((costPerPortion - baseCostPerPortion) / baseCostPerPortion) * 100).toFixed(2))
          : 0;

      return {
        id: r.id,
        name: r.name,
        category,
        subcategory,
        sortOrder,
        yield_portions: yieldP,
        prep_minutes: Number(r.prepMinutes || 0),
        labor_overhead: overhead,
        notes: r.notes || '',
        totalWeightGrams,
        ingredientsTotal,
        totalBatchCost,
        costPerPortion,
        baseCostPerPortion,
        inflation12mPct,
        monthlyCostPerPortion,
        items,
        rawDoc: { ...r, category, subcategory, sortOrder },
      };
    });

  const enrichedProducts: ProductDetail[] = [...products]
    .sort((a, b) => {
      const catA = a.category || inferLegacyProductCategory(a.name);
      const catB = b.category || inferLegacyProductCategory(b.name);
      const ordCatA = MENU_CATEGORY_ORDER[catA] ?? 999;
      const ordCatB = MENU_CATEGORY_ORDER[catB] ?? 999;
      if (ordCatA !== ordCatB) return ordCatA - ordCatB;
      const sortA = Number(a.sortOrder || 0);
      const sortB = Number(b.sortOrder || 0);
      if (sortA !== sortB && sortA > 0 && sortB > 0) return sortA - sortB;
      return a.name.localeCompare(b.name, 'pt-BR');
    })
    .map((p) => {
      const category = p.category || inferLegacyProductCategory(p.name);
      const subcategory = p.subcategory || '';
      const rMonthly = p.recipeId ? recipeMonthlyMap.get(p.recipeId) : undefined;
      const packaging = Number(p.packagingCost || 0);
      const targetMargin = Number(p.targetMarginPct || 55);
      const volume = Number(p.monthlyVolume || 0);

      const monthly: Record<string, ProductMonthCell> = {};
      for (const ym of months) {
        const autoRecipeCost = rMonthly?.[ym] ?? 0;
        const hasAutoRecipe = Boolean(rMonthly && autoRecipeCost > 0);
        const autoCost = hasAutoRecipe ? Number((autoRecipeCost + packaging).toFixed(2)) : 0;
        const rawManual = p.monthlyManualCosts?.[ym];
        const manualCost = typeof rawManual === 'number' && rawManual > 0 ? Number(rawManual.toFixed(2)) : null;
        const effectiveCost = manualCost !== null ? manualCost : autoCost;
        const hasCost = effectiveCost > 0;

        const rawPrice = p.monthlyPrices?.[ym];
        const sellPrice =
          typeof rawPrice === 'number' && rawPrice > 0
            ? Number(rawPrice.toFixed(2))
            : Number(p.sellingPrice || 0);
        const hasPrice = sellPrice > 0;

        const cmvPct = hasPrice && hasCost ? Number(((effectiveCost / sellPrice) * 100).toFixed(2)) : 0;
        const marginValue = hasPrice ? Number((sellPrice - effectiveCost).toFixed(2)) : 0;
        const marginPct = hasPrice
          ? Number((((sellPrice - effectiveCost) / sellPrice) * 100).toFixed(2))
          : 0;

        monthly[ym] = {
          yearMonth: ym,
          autoCost,
          manualCost,
          effectiveCost,
          isManualCost: manualCost !== null,
          hasCost,
          sellingPrice: sellPrice,
          hasPrice,
          cmvPct,
          marginValue,
          marginPct,
          belowTarget: hasPrice && hasCost && marginPct < targetMargin,
        };
      }

      const latestCell = monthly[latestMonth];
      const baseCell = monthly[baseMonth];
      const totalCmv = latestCell?.effectiveCost ?? 0;
      const hasCost = Boolean(latestCell?.hasCost);
      const sellingPrice = latestCell?.sellingPrice ?? Number(p.sellingPrice || 0);
      const hasPrice = sellingPrice > 0;
      const cmvPct = latestCell?.cmvPct ?? 0;
      const grossMarginValue = latestCell?.marginValue ?? 0;
      const grossMarginPct = latestCell?.marginPct ?? 0;
      const baseMarginPct = baseCell?.hasPrice ? baseCell.marginPct : grossMarginPct;
      const marginDeltaPts = hasPrice ? Number((grossMarginPct - baseMarginPct).toFixed(2)) : 0;
      const suggestedPrice = hasCost
        ? Number((totalCmv / Math.max(0.05, 1 - targetMargin / 100)).toFixed(2))
        : 0;
      const monthlyRevenue = hasPrice ? Number((sellingPrice * volume).toFixed(2)) : 0;
      const monthlyCmv = hasCost ? Number((totalCmv * volume).toFixed(2)) : 0;
      const monthlyProfit = hasPrice ? Number((monthlyRevenue - monthlyCmv).toFixed(2)) : 0;

      return {
        id: p.id,
        sku: p.sku,
        name: p.name,
        category,
        subcategory,
        sortOrder: Number(p.sortOrder || 0),
        recipe_id: p.recipeId,
        selling_price: sellingPrice,
        hasPrice,
        hasCost,
        packaging_cost: packaging,
        target_margin_pct: targetMargin,
        monthly_volume: volume,
        recipeCost: hasCost ? Number(Math.max(0, totalCmv - packaging).toFixed(2)) : 0,
        totalCmv,
        cmvPct,
        grossMarginValue,
        grossMarginPct,
        baseMarginPct,
        marginDeltaPts,
        suggestedPrice,
        monthlyRevenue,
        monthlyCmv,
        monthlyProfit,
        belowTarget: hasPrice && hasCost && grossMarginPct < targetMargin,
        hasManualCostLatest: Boolean(latestCell?.isManualCost),
        monthly,
        rawDoc: { ...p, category, subcategory },
      };
    });

  // Aggregated 12-month CMV & Margin series across priced products only
  const cmvMonthlySeries: CmvMonthlySeriesPoint[] = months.map((ym) => {
    let sumCost = 0;
    let sumPrice = 0;
    let sumCmvPct = 0;
    let sumMarginPct = 0;
    let totalRevenue = 0;
    let totalCmv = 0;
    let pricedCount = 0;

    for (const p of enrichedProducts) {
      const cell = p.monthly[ym];
      if (!cell || !cell.hasPrice) continue;
      pricedCount++;
      sumCost += cell.effectiveCost;
      sumPrice += cell.sellingPrice;
      sumCmvPct += cell.cmvPct;
      sumMarginPct += cell.marginPct;
      totalRevenue += cell.sellingPrice * p.monthly_volume;
      totalCmv += cell.effectiveCost * p.monthly_volume;
    }

    if (pricedCount === 0) {
      return {
        yearMonth: ym,
        label: shortLabel(ym),
        avgCost: 0,
        avgSellingPrice: 0,
        avgCmvPct: 0,
        avgMarginPct: 0,
        totalRevenue: 0,
        totalCmv: 0,
        grossProfit: 0,
        pricedCount: 0,
      };
    }

    return {
      yearMonth: ym,
      label: shortLabel(ym),
      avgCost: Number((sumCost / pricedCount).toFixed(2)),
      avgSellingPrice: Number((sumPrice / pricedCount).toFixed(2)),
      avgCmvPct: Number((sumCmvPct / pricedCount).toFixed(2)),
      avgMarginPct: Number((sumMarginPct / pricedCount).toFixed(2)),
      totalRevenue: Number(totalRevenue.toFixed(2)),
      totalCmv: Number(totalCmv.toFixed(2)),
      grossProfit: Number((totalRevenue - totalCmv).toFixed(2)),
      pricedCount,
    };
  });

  return {
    months,
    recipes: enrichedRecipes,
    products: enrichedProducts,
    cmvMonthlySeries,
  };
}

export function computeInsights(params: {
  rows: IngredientMatrixRow[];
  byCategory: CategoryInflationStat[];
  products: ProductDetail[];
}): InsightItem[] {
  const insights: InsightItem[] = [];
  const { rows, byCategory, products } = params;

  const outliers = rows
    .filter((r) => r.status === 'critico' || r.status === 'atencao')
    .sort((a, b) => b.momPct - a.momPct);

  if (outliers.length > 0) {
    const top = outliers[0];
    insights.push({
      id: `spike_${top.id}`,
      kind: 'spike',
      severity: top.status === 'critico' ? 'critico' : 'atencao',
      title: `Maior aceleração do mês: ${top.name}`,
      metricLabel: `+${top.momPct.toFixed(2).replace('.', ',')}% no mês`,
      detail: `Subiu acima do teto da categoria ${top.category_name} (${top.alert_threshold_pct.toFixed(1)}%). Total de ${outliers.length} insumos acima do limite neste ciclo.`,
      category: top.category_name,
      targetTab: 'spreadsheet',
    });
  }

  const belowTarget = [...products]
    .filter((p) => p.belowTarget)
    .sort((a, b) => a.grossMarginPct - b.grossMarginPct);

  if (belowTarget.length > 0) {
    const worst = belowTarget[0];
    insights.push({
      id: `margin_${worst.id}`,
      kind: 'margin_pressure',
      severity: 'critico',
      title: `Margem abaixo da meta em ${belowTarget.length} ${belowTarget.length === 1 ? 'produto' : 'produtos'}`,
      metricLabel: `${worst.grossMarginPct.toFixed(1).replace('.', ',')}% vs meta ${worst.target_margin_pct.toFixed(0)}%`,
      detail: `"${worst.name}" opera com CMV de ${worst.cmvPct.toFixed(1).replace('.', ',')}% (preço sugerido R$ ${worst.suggestedPrice.toFixed(2).replace('.', ',')}).`,
      targetTab: 'recipes',
    });
  }

  const topCat = [...byCategory].sort((a, b) => b.avg12mPct - a.avg12mPct)[0];
  if (topCat && topCat.avg12mPct > 0) {
    insights.push({
      id: `cat_${topCat.id}`,
      kind: 'category_pressure',
      severity: topCat.avg12mPct > 12 ? 'atencao' : 'info',
      title: `Categoria com maior pressão anual: ${topCat.name}`,
      metricLabel: `+${topCat.avg12mPct.toFixed(2).replace('.', ',')}% em 12M`,
      detail: `Média mensal de ${topCat.avgMomPct >= 0 ? '+' : ''}${topCat.avgMomPct.toFixed(2).replace('.', ',')}% distribuída em ${topCat.ingredientCount} insumos cadastrados.`,
      category: topCat.name,
      targetTab: 'cost-charts',
    });
  }

  const drops = rows
    .filter((r) => r.status === 'queda')
    .sort((a, b) => a.momPct - b.momPct);

  if (drops.length > 0) {
    const bestDrop = drops[0];
    insights.push({
      id: `drop_${bestDrop.id}`,
      kind: 'drop',
      severity: 'positivo',
      title: `Oportunidade de compra: ${bestDrop.name}`,
      metricLabel: `${bestDrop.momPct.toFixed(2).replace('.', ',')}% no mês`,
      detail: `${drops.length} insumos registraram queda de custo nesta competência, aliviando o CMV de ${bestDrop.category_name}.`,
      category: bestDrop.category_name,
      targetTab: 'cost-charts',
    });
  }

  const unpriced = rows.filter((r) => r.status === 'sem_cotacao');
  if (unpriced.length > 0) {
    insights.push({
      id: 'unpriced_items',
      kind: 'unpriced',
      severity: 'info',
      title: `${unpriced.length} ${unpriced.length === 1 ? 'insumo aguarda' : 'insumos aguardam'} primeira cotação`,
      metricLabel: `${unpriced.length} sem preço`,
      detail: `Itens como ${unpriced.slice(0, 3).map((u) => u.name).join(', ')} ainda não possuem custo base lançado nesta loja.`,
      targetTab: 'spreadsheet',
    });
  }

  const unpricedProducts = products.filter((p) => !p.hasPrice);
  if (unpricedProducts.length > 0) {
    insights.push({
      id: 'unpriced_products',
      kind: 'unpriced',
      severity: 'info',
      title: `${unpricedProducts.length} produtos do cardápio aguardam precificação`,
      metricLabel: `${products.length - unpricedProducts.length}/${products.length} cotados`,
      detail: `Preencha custo e preço de venda por aba em Receitas e CMV para expandir a cobertura dos gráficos de CMV e margem.`,
      targetTab: 'recipes',
    });
  }

  return insights;
}

export function computeDashboardPayload(params: {
  categories: CategoryRow[];
  ingredients: FsIngredientDoc[];
  recipes: FsRecipeDoc[];
  products: FsProductDoc[];
}): DashboardPayload {
  const { months, rows } = computeIngredientMatrix(params.ingredients);
  const sortedCats = [...params.categories].sort((a, b) => a.sort_order - b.sort_order);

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
    return {
      yearMonth: m,
      label: shortLabel(m),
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
    const aboveThresholdCount = catRows.filter(
      (r) => r.status === 'critico' || r.status === 'atencao',
    ).length;
    return {
      id: cat.id,
      name: cat.name,
      ingredientCount: catRows.length,
      avgMomPct: avgMom,
      avg12mPct: avg12m,
      thresholdPct: Number(cat.alert_threshold_pct),
      aboveThresholdCount,
    };
  });

  const quotedRows = rows.filter((r) => r.currentPrice !== null);
  const topRisers = [...quotedRows].sort((a, b) => b.momPct - a.momPct).slice(0, 8);
  const top12mRisers = [...quotedRows].sort((a, b) => b.trailing12mPct - a.trailing12mPct).slice(0, 8);
  const topDrops = [...quotedRows]
    .filter((r) => r.momPct < 0)
    .sort((a, b) => a.momPct - b.momPct)
    .slice(0, 8);
  const outliers = [...quotedRows]
    .filter((r) => r.status === 'critico' || r.status === 'atencao')
    .sort((a, b) => b.momPct - a.momPct);

  const { products: computedProducts, cmvMonthlySeries } = computeRecipesAndProducts(
    params.recipes,
    params.products,
    params.ingredients,
  );

  const latestCmvPoint = cmvMonthlySeries[cmvMonthlySeries.length - 1];
  const avgCmvPct = latestCmvPoint?.avgCmvPct ?? 0;
  const avgMarginPct = latestCmvPoint?.avgMarginPct ?? 0;
  const monthlyGrossProfit = latestCmvPoint?.grossProfit ?? 0;
  const productsBelowMargin = computedProducts.filter((p) => p.belowTarget).length;
  const pricedProductsCount = computedProducts.filter((p) => p.hasPrice).length;
  const unpricedIngredients = rows.filter((r) => r.status === 'sem_cotacao').length;

  const insights = computeInsights({
    rows,
    byCategory,
    products: computedProducts,
  });

  return {
    latestMonth: months[months.length - 1] || MONTHS_12[MONTHS_12.length - 1],
    months,
    kpis: {
      momInflationPct: latestPoint.momPct,
      trailing12mInflationPct: latestPoint.accumPct,
      trackedIngredients: rows.length,
      unpricedIngredients,
      outlierIngredientsCount: outliers.length,
      avgCmvPct,
      avgMarginPct,
      monthlyGrossProfit,
      productsBelowMargin,
      pricedProductsCount,
    },
    monthlySeries,
    cmvMonthlySeries,
    byCategory,
    topRisers,
    top12mRisers,
    topDrops,
    outliers,
    insights,
    categories: sortedCats,
  };
}
