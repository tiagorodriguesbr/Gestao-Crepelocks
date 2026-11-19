import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  deleteDoc,
  where,
  writeBatch,
  type DocumentData,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
} from './firebase';
import {
  CATEGORY_SEEDS,
  MONTHS_12,
  RAW_OFFICIAL_CATALOG,
  RECIPE_SEEDS,
  TRANSACTION_SEEDS,
  buildHistoricalSeries,
} from './seedData';
import { sha256HexBrowser, timestampToIso } from './api';
import type {
  AuditLogRow,
  AuthUser,
  BackupHistoryRow,
  CategoryRow,
  FsIngredientDoc,
  FsProductDoc,
  FsRecipeDoc,
  FsWorkspaceMeta,
  PriceAlertRow,
  TransactionRow,
  UserRole,
  WorkspaceCollections,
} from '../types';
import type { ParsedImportIngredient, ParsedImportProduct } from './googleWorkspace';

interface BatchOp {
  type: 'set' | 'update' | 'delete';
  path: string;
  id: string;
  data?: Record<string, unknown>;
}

function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function sanitizeId(raw: string, fallbackPrefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
  return cleaned.length > 0 ? cleaned : makeDocId(fallbackPrefix);
}

function previousYearMonth(ym: string): string {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (m <= 1) return `${y - 1}-12`;
  return `${y}-${String(m - 1).padStart(2, '0')}`;
}

async function commitChunkedOps(ops: BatchOp[], opType: OperationType, labelPath: string): Promise<void> {
  const CHUNK_SIZE = 380;
  try {
    for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
      const slice = ops.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const op of slice) {
        const ref = doc(db, op.path, op.id);
        if (op.type === 'set' && op.data) {
          batch.set(ref, op.data);
        } else if (op.type === 'update' && op.data) {
          batch.update(ref, op.data);
        } else if (op.type === 'delete') {
          batch.delete(ref);
        }
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, opType, labelPath);
  }
}

export async function ensureUserProfileAndSeed(firebaseUser: User): Promise<{
  profile: AuthUser;
  meta: FsWorkspaceMeta | null;
  justSeeded: boolean;
}> {
  const uid = firebaseUser.uid;
  const email = (firebaseUser.email || '').trim().toLowerCase();
  const displayName = (firebaseUser.displayName || email.split('@')[0] || 'Usuário').slice(0, 120);
  const isBootstrapped = email === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();

  let profile: AuthUser;
  try {
    const userRef = doc(db, 'users', uid);
    const userSnap = await getDoc(userRef);

    let isAdminMarker = isBootstrapped;
    if (!isAdminMarker) {
      try {
        const adminSnap = await getDoc(doc(db, 'admins', uid));
        isAdminMarker = adminSnap.exists();
      } catch {
        isAdminMarker = false;
      }
    }

    if (!userSnap.exists()) {
      const role: UserRole = isAdminMarker ? 'admin' : 'funcionario';
      const newProfile = {
        uid,
        name: displayName,
        email,
        role,
        active: true,
        workspaceOwnerId: isBootstrapped ? uid : '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(userRef, newProfile);
      profile = {
        uid,
        name: displayName,
        email,
        role,
        active: true,
        workspaceOwnerId: isBootstrapped ? uid : '',
        photoURL: firebaseUser.photoURL,
        createdAt: new Date().toISOString(),
      };
    } else {
      const d = userSnap.data();
      profile = {
        uid: d.uid || uid,
        name: d.name || displayName,
        email: d.email || email,
        role: isBootstrapped ? 'admin' : (d.role === 'admin' ? 'admin' : 'funcionario'),
        active: d.active !== false,
        workspaceOwnerId: d.workspaceOwnerId || '',
        photoURL: firebaseUser.photoURL,
        createdAt: timestampToIso(d.createdAt),
      };
    }

    // Ensure bootstrapped admin marker doc exists
    if (isBootstrapped) {
      const adminRef = doc(db, 'admins', uid);
      const adminSnap = await getDoc(adminRef);
      if (!adminSnap.exists()) {
        await setDoc(adminRef, {
          uid,
          email,
          grantedBy: uid,
          createdAt: serverTimestamp(),
        });
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }

  // Fetch or bootstrap workspaceMeta/default
  let meta: FsWorkspaceMeta | null = null;
  let justSeeded = false;

  try {
    const metaRef = doc(db, 'workspaceMeta', 'default');
    let metaSnap = null;
    try {
      metaSnap = await getDoc(metaRef);
    } catch {
      // Non-member employee cannot read workspaceMeta/default until granted access
      metaSnap = null;
    }

    if (metaSnap && metaSnap.exists()) {
      const d = metaSnap.data();
      meta = {
        id: d.id || 'default',
        seeded: Boolean(d.seeded),
        ownerId: d.ownerId,
        memberIds: Array.isArray(d.memberIds) ? d.memberIds : [d.ownerId],
        retentionAuditDays: Number(d.retentionAuditDays || 365),
        retentionAlertsDays: Number(d.retentionAlertsDays || 180),
        retentionBackupsDays: Number(d.retentionBackupsDays || 180),
        lastRetentionRunAt: d.lastRetentionRunAt ?? null,
        createdAt: timestampToIso(d.createdAt),
        updatedAt: timestampToIso(d.updatedAt),
      };
    } else if (profile.role === 'admin') {
      await setDoc(metaRef, {
        id: 'default',
        seeded: false,
        ownerId: uid,
        memberIds: [uid],
        retentionAuditDays: 365,
        retentionAlertsDays: 180,
        retentionBackupsDays: 180,
        lastRetentionRunAt: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      meta = {
        id: 'default',
        seeded: false,
        ownerId: uid,
        memberIds: [uid],
        retentionAuditDays: 365,
        retentionAlertsDays: 180,
        retentionBackupsDays: 180,
        lastRetentionRunAt: null,
      };
    }

    // Seed official 10 categories, 114 ingredients, 6 recipes/products, alerts, and transactions once
    if (profile.role === 'admin' && meta && !meta.seeded) {
      await seedOfficialWorkspace(uid, email, displayName, meta.ownerId, meta.memberIds);
      await updateDoc(doc(db, 'workspaceMeta', 'default'), {
        seeded: true,
        updatedAt: serverTimestamp(),
      });
      meta = { ...meta, seeded: true };
      justSeeded = true;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'workspaceMeta/default');
  }

  return { profile, meta, justSeeded };
}

async function seedOfficialWorkspace(
  actorUid: string,
  actorEmail: string,
  actorName: string,
  ownerId: string,
  memberIds: string[],
): Promise<void> {
  const ops: BatchOp[] = [];
  const catByName = new Map<string, { id: string; sortOrder: number; threshold: number }>();

  for (const c of CATEGORY_SEEDS) {
    catByName.set(c.name, { id: c.id, sortOrder: c.sortOrder, threshold: c.alertThresholdPct });
    ops.push({
      type: 'set',
      path: 'categories',
      id: c.id,
      data: {
        id: c.id,
        name: c.name,
        description: c.description,
        alertThresholdPct: c.alertThresholdPct,
        sortOrder: c.sortOrder,
        ownerId,
        memberIds,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  const ingIdByKey = new Map<string, { id: string; unit: string; name: string }>();
  const latestYm = MONTHS_12[MONTHS_12.length - 1];
  const prevYm = MONTHS_12[MONTHS_12.length - 2];

  for (let idx = 0; idx < RAW_OFFICIAL_CATALOG.length; idx++) {
    const [catName, name, baseCost, unit, annualDrift, lastJump] = RAW_OFFICIAL_CATALOG[idx];
    const cat = catByName.get(catName)!;
    const ingId = `ing_${String(idx + 1).padStart(3, '0')}`;
    const sku = `ING-${String(idx + 1).padStart(3, '0')}`;
    const prices =
      baseCost !== null && baseCost > 0
        ? buildHistoricalSeries(baseCost, annualDrift, lastJump, idx)
        : {};

    ingIdByKey.set(`${catName}::${name}`, { id: ingId, unit, name });

    ops.push({
      type: 'set',
      path: 'ingredients',
      id: ingId,
      data: {
        id: ingId,
        sku,
        name,
        categoryId: cat.id,
        categoryName: catName,
        categorySortOrder: cat.sortOrder,
        unit,
        supplier: 'Fornecedor Oficial',
        packageSize: 1,
        baseCost: baseCost !== null && baseCost > 0 ? baseCost : null,
        alertThresholdPct: cat.threshold,
        prices,
        active: true,
        sortOrder: idx + 1,
        ownerId,
        memberIds,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });

    // Generate initial November alerts where MoM > threshold
    if (prices[latestYm] && prices[prevYm] && prices[prevYm] > 0) {
      const variationPct = Number(
        (((prices[latestYm] - prices[prevYm]) / prices[prevYm]) * 100).toFixed(2),
      );
      if (variationPct > cat.threshold) {
        const alertId = `alr_${ingId}_${latestYm}`;
        ops.push({
          type: 'set',
          path: 'alerts',
          id: alertId,
          data: {
            id: alertId,
            ingredientId: ingId,
            ingredientName: name,
            sku,
            unit,
            categoryName: catName,
            yearMonth: latestYm,
            previousPrice: prices[prevYm],
            currentPrice: prices[latestYm],
            variationPct,
            thresholdPct: cat.threshold,
            severity: variationPct > cat.threshold * 1.5 ? 'critico' : 'aviso',
            status: 'aberto',
            notifiedChannels: 'app,firestore',
            createdByUid: actorUid,
            ownerId,
            memberIds,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }
    }
  }

  // Recipes & Products
  for (const r of RECIPE_SEEDS) {
    const items = r.items
      .map(([cName, iName, qty, loss]) => {
        const found = ingIdByKey.get(`${cName}::${iName}`);
        if (!found) return null;
        return {
          ingredientId: found.id,
          ingredientName: found.name,
          unit: found.unit,
          quantity: qty,
          lossFactorPct: loss,
        };
      })
      .filter(Boolean);

    ops.push({
      type: 'set',
      path: 'recipes',
      id: r.id,
      data: {
        id: r.id,
        name: r.name,
        category: r.category,
        yieldPortions: r.yieldPortions,
        prepMinutes: r.prepMinutes,
        laborOverhead: r.laborOverhead,
        notes: 'Ficha técnica oficial sincronizada às cotações vigentes.',
        items,
        ownerId,
        memberIds,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });

    ops.push({
      type: 'set',
      path: 'products',
      id: r.product.id,
      data: {
        id: r.product.id,
        sku: r.product.sku,
        name: r.product.name,
        recipeId: r.id,
        sellingPrice: r.product.price,
        packagingCost: r.product.packaging,
        targetMarginPct: r.product.targetMargin,
        monthlyVolume: r.product.volume,
        ownerId,
        memberIds,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  // Transactions
  for (let i = 0; i < TRANSACTION_SEEDS.length; i++) {
    const [date, catName, ingName, qty, unitAmt, notes] = TRANSACTION_SEEDS[i];
    const cat = catByName.get(catName);
    const ing = ingIdByKey.get(`${catName}::${ingName}`);
    if (!cat) continue;
    const txId = `tx_${String(i + 1).padStart(2, '0')}`;
    ops.push({
      type: 'set',
      path: 'transactions',
      id: txId,
      data: {
        id: txId,
        transactionDate: date,
        categoryId: cat.id,
        categoryName: catName,
        ingredientId: ing ? ing.id : null,
        ingredientName: ing ? ing.name : null,
        userId: actorUid,
        userName: actorName,
        type: 'compra',
        quantity: qty,
        unitAmount: unitAmt,
        totalAmount: Number((qty * unitAmt).toFixed(2)),
        notes,
        ownerId,
        memberIds,
        createdAt: serverTimestamp(),
      },
    });
  }

  // Initial SEED Audit Log
  const seedLogId = 'log_seed_initial';
  ops.push({
    type: 'set',
    path: 'auditLogs',
    id: seedLogId,
    data: {
      id: seedLogId,
      tableName: 'ingredients',
      recordId: null,
      action: 'SEED',
      userId: actorUid,
      userEmail: actorEmail,
      summary: `Carga inicial concluída no Cloud Firestore: ${CATEGORY_SEEDS.length} categorias, ${RAW_OFFICIAL_CATALOG.length} ingredientes oficiais e ${RECIPE_SEEDS.length} fichas técnicas.`,
      ownerId,
      memberIds,
      createdAt: serverTimestamp(),
    },
  });

  await commitChunkedOps(ops, OperationType.CREATE, 'seedWorkspace');
}

export function subscribeWorkspaceData(
  user: AuthUser,
  onChange: (partial: Partial<WorkspaceCollections>) => void,
  onError: (err: Error) => void,
): () => void {
  const unsubs: Unsubscribe[] = [];
  const uid = user.uid;
  const isBootstrapped = user.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();

  const wrapErr = (path: string) => (err: Error) => {
    console.error(`Firestore snapshot error (${path}):`, err);
    onError(err);
  };

  // 1. workspaceMeta
  unsubs.push(
    onSnapshot(
      query(collection(db, 'workspaceMeta'), where('memberIds', 'array-contains', uid)),
      (snap) => {
        const first = snap.docs[0]?.data();
        onChange({
          meta: first
            ? {
                id: first.id || snap.docs[0].id,
                seeded: Boolean(first.seeded),
                ownerId: first.ownerId,
                memberIds: Array.isArray(first.memberIds) ? first.memberIds : [first.ownerId],
                retentionAuditDays: Number(first.retentionAuditDays || 365),
                retentionAlertsDays: Number(first.retentionAlertsDays || 180),
                retentionBackupsDays: Number(first.retentionBackupsDays || 180),
                lastRetentionRunAt: first.lastRetentionRunAt ?? null,
                createdAt: timestampToIso(first.createdAt),
                updatedAt: timestampToIso(first.updatedAt),
              }
            : null,
        });
      },
      wrapErr('workspaceMeta'),
    ),
  );

  // 2. categories
  unsubs.push(
    onSnapshot(
      query(collection(db, 'categories'), where('memberIds', 'array-contains', uid)),
      (snap) => {
        const categories: CategoryRow[] = snap.docs
          .map((d) => {
            const v = d.data();
            return {
              id: d.id,
              name: String(v.name || ''),
              description: String(v.description || ''),
              alert_threshold_pct: Number(v.alertThresholdPct || 5),
              sort_order: Number(v.sortOrder || 0),
              ownerId: v.ownerId,
              memberIds: v.memberIds,
            };
          })
          .sort((a, b) => a.sort_order - b.sort_order);
        onChange({ categories });
      },
      wrapErr('categories'),
    ),
  );

  // 3. ingredients
  unsubs.push(
    onSnapshot(
      query(collection(db, 'ingredients'), where('memberIds', 'array-contains', uid)),
      (snap) => {
        const ingredients: FsIngredientDoc[] = snap.docs.map((d) => {
          const v = d.data();
          return {
            id: d.id,
            sku: String(v.sku || ''),
            name: String(v.name || ''),
            categoryId: String(v.categoryId || ''),
            categoryName: String(v.categoryName || ''),
            categorySortOrder: Number(v.categorySortOrder || 0),
            unit: String(v.unit || 'kg'),
            supplier: String(v.supplier || ''),
            packageSize: Number(v.packageSize || 1),
            baseCost: v.baseCost !== null && v.baseCost !== undefined ? Number(v.baseCost) : null,
            alertThresholdPct: Number(v.alertThresholdPct || 5),
            prices: (v.prices && typeof v.prices === 'object' ? v.prices : {}) as Record<string, number>,
            active: v.active !== false,
            sortOrder: Number(v.sortOrder || 0),
            ownerId: String(v.ownerId || ''),
            memberIds: Array.isArray(v.memberIds) ? v.memberIds : [],
            createdAt: timestampToIso(v.createdAt),
            updatedAt: timestampToIso(v.updatedAt),
          };
        });
        onChange({ ingredients });
      },
      wrapErr('ingredients'),
    ),
  );

  // 4. recipes
  unsubs.push(
    onSnapshot(
      query(collection(db, 'recipes'), where('memberIds', 'array-contains', uid)),
      (snap) => {
        const recipes: FsRecipeDoc[] = snap.docs.map((d) => {
          const v = d.data();
          return {
            id: d.id,
            name: String(v.name || ''),
            category: String(v.category || ''),
            yieldPortions: Number(v.yieldPortions || 1),
            prepMinutes: Number(v.prepMinutes || 0),
            laborOverhead: Number(v.laborOverhead || 0),
            notes: String(v.notes || ''),
            items: Array.isArray(v.items) ? v.items : [],
            ownerId: String(v.ownerId || ''),
            memberIds: Array.isArray(v.memberIds) ? v.memberIds : [],
          };
        });
        onChange({ recipes });
      },
      wrapErr('recipes'),
    ),
  );

  // 5. products
  unsubs.push(
    onSnapshot(
      query(collection(db, 'products'), where('memberIds', 'array-contains', uid)),
      (snap) => {
        const products: FsProductDoc[] = snap.docs.map((d) => {
          const v = d.data();
          return {
            id: d.id,
            sku: String(v.sku || ''),
            name: String(v.name || ''),
            recipeId: v.recipeId ?? null,
            sellingPrice: Number(v.sellingPrice || 0),
            packagingCost: Number(v.packagingCost || 0),
            targetMarginPct: Number(v.targetMarginPct || 55),
            monthlyVolume: Number(v.monthlyVolume || 0),
            ownerId: String(v.ownerId || ''),
            memberIds: Array.isArray(v.memberIds) ? v.memberIds : [],
          };
        });
        onChange({ products });
      },
      wrapErr('products'),
    ),
  );

  // 6. alerts
  unsubs.push(
    onSnapshot(
      query(collection(db, 'alerts'), where('memberIds', 'array-contains', uid)),
      (snap) => {
        const alerts: PriceAlertRow[] = snap.docs
          .map((d) => {
            const v = d.data();
            return {
              id: d.id,
              ingredient_id: String(v.ingredientId || ''),
              ingredient_name: String(v.ingredientName || ''),
              sku: String(v.sku || ''),
              unit: String(v.unit || ''),
              category_name: String(v.categoryName || ''),
              year_month: String(v.yearMonth || ''),
              previous_price: Number(v.previousPrice || 0),
              current_price: Number(v.currentPrice || 0),
              variation_pct: Number(v.variationPct || 0),
              threshold_pct: Number(v.thresholdPct || 5),
              severity: (v.severity === 'critico' ? 'critico' : 'aviso') as 'aviso' | 'critico',
              status: (v.status || 'aberto') as 'aberto' | 'reconhecido' | 'resolvido',
              notified_channels: String(v.notifiedChannels || 'app'),
              created_by_uid: String(v.createdByUid || ''),
              created_at: timestampToIso(v.createdAt),
            };
          })
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        onChange({ alerts });
      },
      wrapErr('alerts'),
    ),
  );

  // 7. transactions
  unsubs.push(
    onSnapshot(
      query(collection(db, 'transactions'), where('memberIds', 'array-contains', uid)),
      (snap) => {
        const transactions: TransactionRow[] = snap.docs
          .map((d) => {
            const v = d.data();
            return {
              id: d.id,
              transaction_date: String(v.transactionDate || ''),
              category_id: String(v.categoryId || ''),
              category_name: String(v.categoryName || ''),
              ingredient_id: v.ingredientId ?? null,
              ingredient_name: v.ingredientName ?? null,
              user_id: String(v.userId || ''),
              user_name: String(v.userName || ''),
              type: (v.type || 'compra') as 'compra' | 'ajuste' | 'receita',
              quantity: Number(v.quantity || 0),
              unit_amount: Number(v.unitAmount || 0),
              total_amount: Number(v.totalAmount || 0),
              notes: String(v.notes || ''),
              created_at: timestampToIso(v.createdAt),
            };
          })
          .sort((a, b) => b.transaction_date.localeCompare(a.transaction_date));
        onChange({ transactions });
      },
      wrapErr('transactions'),
    ),
  );

  // 8. auditLogs
  unsubs.push(
    onSnapshot(
      query(collection(db, 'auditLogs'), where('memberIds', 'array-contains', uid)),
      (snap) => {
        const auditLogs: AuditLogRow[] = snap.docs
          .map((d) => {
            const v = d.data();
            return {
              id: d.id,
              table_name: String(v.tableName || ''),
              record_id: v.recordId ?? null,
              action: String(v.action || ''),
              user_id: String(v.userId || ''),
              user_email: String(v.userEmail || ''),
              summary: String(v.summary || ''),
              created_at: timestampToIso(v.createdAt),
            };
          })
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        onChange({ auditLogs });
      },
      wrapErr('auditLogs'),
    ),
  );

  // 9. backupHistory
  unsubs.push(
    onSnapshot(
      query(collection(db, 'backupHistory'), where('memberIds', 'array-contains', uid)),
      (snap) => {
        const backupHistory: BackupHistoryRow[] = snap.docs
          .map((d) => {
            const v = d.data();
            return {
              id: d.id,
              destination: (v.destination === 'google_drive' ? 'google_drive' : 'json_snapshot') as
                | 'google_drive'
                | 'json_snapshot',
              filename: String(v.filename || ''),
              size_bytes: Number(v.sizeBytes || 0),
              drive_file_id: v.driveFileId ?? null,
              checksum_sha256: String(v.checksumSha256 || ''),
              created_by: String(v.createdByEmail || ''),
              created_at: timestampToIso(v.createdAt),
            };
          })
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        onChange({ backupHistory });
      },
      wrapErr('backupHistory'),
    ),
  );

  // 10. users (RBAC-compliant list query)
  const usersQuery = isBootstrapped
    ? collection(db, 'users')
    : user.role === 'admin'
      ? query(collection(db, 'users'), where('workspaceOwnerId', '==', uid))
      : query(collection(db, 'users'), where('uid', '==', uid));

  unsubs.push(
    onSnapshot(
      usersQuery,
      (snap) => {
        const users: AuthUser[] = snap.docs
          .map((d) => {
            const v = d.data();
            return {
              uid: String(v.uid || d.id),
              name: String(v.name || ''),
              email: String(v.email || ''),
              role: (v.role === 'admin' ? 'admin' : 'funcionario') as UserRole,
              active: v.active !== false,
              workspaceOwnerId: String(v.workspaceOwnerId || ''),
              createdAt: timestampToIso(v.createdAt),
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
        onChange({ users });
      },
      wrapErr('users'),
    ),
  );

  return () => {
    for (const unsub of unsubs) unsub();
  };
}

// ==================== DOMAIN MUTATIONS ====================

export async function upsertMonthlyQuotationFs(params: {
  user: AuthUser;
  meta: FsWorkspaceMeta;
  ingredient: FsIngredientDoc;
  yearMonth: string;
  unitPrice: number;
  notes?: string;
}): Promise<{ alertTriggered: boolean; variationPct: number | null }> {
  const { user, meta, ingredient, yearMonth, unitPrice, notes } = params;
  if (!(unitPrice > 0)) {
    throw new Error('O valor da cotação deve ser estritamente positivo.');
  }
  const cleanPrice = Number(unitPrice.toFixed(4));
  const nextPrices: Record<string, number> = {
    ...(ingredient.prices || {}),
    [yearMonth]: cleanPrice,
  };
  const nextBaseCost =
    ingredient.baseCost === null || yearMonth === MONTHS_12[MONTHS_12.length - 1]
      ? cleanPrice
      : ingredient.baseCost;

  const prevYm = previousYearMonth(yearMonth);
  const prevPrice = ingredient.prices?.[prevYm];
  let variationPct: number | null = null;
  let alertTriggered = false;

  const ops: BatchOp[] = [
    {
      type: 'update',
      path: 'ingredients',
      id: ingredient.id,
      data: {
        prices: nextPrices,
        baseCost: nextBaseCost,
        updatedAt: serverTimestamp(),
      },
    },
  ];

  if (typeof prevPrice === 'number' && prevPrice > 0) {
    variationPct = Number((((cleanPrice - prevPrice) / prevPrice) * 100).toFixed(2));
    if (variationPct > ingredient.alertThresholdPct) {
      alertTriggered = true;
      const alertId = makeDocId(`alr_${ingredient.id}`);
      const severity = variationPct > ingredient.alertThresholdPct * 1.5 ? 'critico' : 'aviso';
      ops.push({
        type: 'set',
        path: 'alerts',
        id: alertId,
        data: {
          id: alertId,
          ingredientId: ingredient.id,
          ingredientName: ingredient.name.slice(0, 140),
          sku: ingredient.sku.slice(0, 40),
          unit: ingredient.unit.slice(0, 20),
          categoryName: ingredient.categoryName.slice(0, 100),
          yearMonth,
          previousPrice: prevPrice,
          currentPrice: cleanPrice,
          variationPct,
          thresholdPct: ingredient.alertThresholdPct,
          severity,
          status: 'aberto',
          notifiedChannels:
            typeof Notification !== 'undefined' && Notification.permission === 'granted'
              ? 'app,browser'
              : 'app',
          createdByUid: user.uid,
          ownerId: meta.ownerId,
          memberIds: meta.memberIds,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });

      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          new Notification(`CustoBase: Alerta de Margem — ${ingredient.name}`, {
            body: `Alta de +${variationPct.toFixed(2)}% em ${yearMonth} (limite ${ingredient.alertThresholdPct}%).`,
          });
        } catch {
          // ignore browser notification block
        }
      }
    }
  }

  const logId = makeDocId('log');
  ops.push({
    type: 'set',
    path: 'auditLogs',
    id: logId,
    data: {
      id: logId,
      tableName: 'ingredients',
      recordId: ingredient.id,
      action: 'UPDATE',
      userId: user.uid,
      userEmail: user.email,
      summary: `Cotação ${yearMonth} de "${ingredient.name}" atualizada para R$ ${cleanPrice.toFixed(4).replace('.', ',')}${notes ? ` (${notes.slice(0, 120)})` : ''}.`,
      ownerId: meta.ownerId,
      memberIds: meta.memberIds,
      createdAt: serverTimestamp(),
    },
  });

  await commitChunkedOps(ops, OperationType.WRITE, `ingredients/${ingredient.id}`);
  return { alertTriggered, variationPct };
}

export async function createIngredientFs(params: {
  user: AuthUser;
  meta: FsWorkspaceMeta;
  category: CategoryRow;
  existingCount: number;
  sku?: string;
  name: string;
  unit: string;
  supplier: string;
  packageSize: number;
  alertThresholdPct: number;
  initialPrice: number;
  yearMonth: string;
}): Promise<string> {
  const { user, meta, category, existingCount } = params;
  const id = makeDocId('ing');
  const sku = (params.sku?.trim() || `ING-${String(existingCount + 1).padStart(3, '0')}`).slice(0, 40);
  const price = Number(params.initialPrice.toFixed(4));
  if (!(price > 0)) throw new Error('Informe um custo base positivo.');

  const ops: BatchOp[] = [
    {
      type: 'set',
      path: 'ingredients',
      id,
      data: {
        id,
        sku,
        name: params.name.trim().slice(0, 140),
        categoryId: category.id,
        categoryName: category.name.slice(0, 100),
        categorySortOrder: category.sort_order,
        unit: (params.unit || 'kg').trim().slice(0, 20),
        supplier: (params.supplier || 'Fornecedor Oficial').trim().slice(0, 140),
        packageSize: Math.max(0.0001, Number(params.packageSize) || 1),
        baseCost: price,
        alertThresholdPct: Math.min(500, Math.max(0.5, Number(params.alertThresholdPct) || 5)),
        prices: { [params.yearMonth]: price },
        active: true,
        sortOrder: existingCount + 1,
        ownerId: meta.ownerId,
        memberIds: meta.memberIds,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    },
    {
      type: 'set',
      path: 'auditLogs',
      id: makeDocId('log'),
      data: {
        id: makeDocId('log'),
        tableName: 'ingredients',
        recordId: id,
        action: 'INSERT',
        userId: user.uid,
        userEmail: user.email,
        summary: `Ingrediente "${params.name.trim()}" (${sku}) cadastrado em ${category.name} a R$ ${price.toFixed(2)}.`,
        ownerId: meta.ownerId,
        memberIds: meta.memberIds,
        createdAt: serverTimestamp(),
      },
    },
  ];
  // Ensure log doc id matches payload.id
  ops[1].id = String(ops[1].data!.id);

  await commitChunkedOps(ops, OperationType.CREATE, `ingredients/${id}`);
  return id;
}

export async function deleteIngredientFs(params: {
  user: AuthUser;
  meta: FsWorkspaceMeta;
  ingredientId: string;
  ingredientName: string;
}): Promise<void> {
  const logId = makeDocId('log');
  const ops: BatchOp[] = [
    { type: 'delete', path: 'ingredients', id: params.ingredientId },
    {
      type: 'set',
      path: 'auditLogs',
      id: logId,
      data: {
        id: logId,
        tableName: 'ingredients',
        recordId: params.ingredientId,
        action: 'DELETE',
        userId: params.user.uid,
        userEmail: params.user.email,
        summary: `Ingrediente "${params.ingredientName}" removido definitivamente.`,
        ownerId: params.meta.ownerId,
        memberIds: params.meta.memberIds,
        createdAt: serverTimestamp(),
      },
    },
  ];
  await commitChunkedOps(ops, OperationType.DELETE, `ingredients/${params.ingredientId}`);
}

export async function updateProductPriceFs(params: {
  user: AuthUser;
  meta: FsWorkspaceMeta;
  productId: string;
  productName: string;
  sellingPrice: number;
}): Promise<void> {
  const price = Number(params.sellingPrice.toFixed(2));
  if (!(price > 0)) throw new Error('O preço de venda deve ser positivo.');
  const logId = makeDocId('log');
  const ops: BatchOp[] = [
    {
      type: 'update',
      path: 'products',
      id: params.productId,
      data: {
        sellingPrice: price,
        updatedAt: serverTimestamp(),
      },
    },
    {
      type: 'set',
      path: 'auditLogs',
      id: logId,
      data: {
        id: logId,
        tableName: 'products',
        recordId: params.productId,
        action: 'UPDATE',
        userId: params.user.uid,
        userEmail: params.user.email,
        summary: `Preço de venda de "${params.productName}" ajustado para R$ ${price.toFixed(2)}.`,
        ownerId: params.meta.ownerId,
        memberIds: params.meta.memberIds,
        createdAt: serverTimestamp(),
      },
    },
  ];
  await commitChunkedOps(ops, OperationType.UPDATE, `products/${params.productId}`);
}

export async function updateAlertStatusFs(params: {
  user: AuthUser;
  meta: FsWorkspaceMeta;
  alertId: string;
  ingredientName: string;
  status: 'reconhecido' | 'resolvido';
}): Promise<void> {
  const logId = makeDocId('log');
  const ops: BatchOp[] = [
    {
      type: 'update',
      path: 'alerts',
      id: params.alertId,
      data: {
        status: params.status,
        updatedAt: serverTimestamp(),
      },
    },
    {
      type: 'set',
      path: 'auditLogs',
      id: logId,
      data: {
        id: logId,
        tableName: 'alerts',
        recordId: params.alertId,
        action: 'UPDATE',
        userId: params.user.uid,
        userEmail: params.user.email,
        summary: `Alerta de "${params.ingredientName}" alterado para status "${params.status}".`,
        ownerId: params.meta.ownerId,
        memberIds: params.meta.memberIds,
        createdAt: serverTimestamp(),
      },
    },
  ];
  await commitChunkedOps(ops, OperationType.UPDATE, `alerts/${params.alertId}`);
}

export async function updateCategoryThresholdFs(params: {
  user: AuthUser;
  meta: FsWorkspaceMeta;
  category: CategoryRow;
  alertThresholdPct: number;
  ingredients: FsIngredientDoc[];
}): Promise<void> {
  const threshold = Math.min(500, Math.max(0.5, Number(params.alertThresholdPct.toFixed(2))));
  const logId = makeDocId('log');
  const ops: BatchOp[] = [
    {
      type: 'update',
      path: 'categories',
      id: params.category.id,
      data: {
        alertThresholdPct: threshold,
        updatedAt: serverTimestamp(),
      },
    },
  ];

  for (const ing of params.ingredients) {
    if (ing.categoryId === params.category.id) {
      ops.push({
        type: 'update',
        path: 'ingredients',
        id: ing.id,
        data: {
          alertThresholdPct: threshold,
          updatedAt: serverTimestamp(),
        },
      });
    }
  }

  ops.push({
    type: 'set',
    path: 'auditLogs',
    id: logId,
    data: {
      id: logId,
      tableName: 'categories',
      recordId: params.category.id,
      action: 'UPDATE',
      userId: params.user.uid,
      userEmail: params.user.email,
      summary: `Margem de alerta da categoria "${params.category.name}" e seus insumos definida em ${threshold}%.`,
      ownerId: params.meta.ownerId,
      memberIds: params.meta.memberIds,
      createdAt: serverTimestamp(),
    },
  });

  await commitChunkedOps(ops, OperationType.UPDATE, `categories/${params.category.id}`);
}

export async function createTransactionFs(params: {
  user: AuthUser;
  meta: FsWorkspaceMeta;
  transactionDate: string;
  category: CategoryRow;
  type: 'compra' | 'ajuste' | 'receita';
  quantity: number;
  unitAmount: number;
  notes: string;
}): Promise<void> {
  const qty = Number(params.quantity);
  const unitAmt = Number(params.unitAmount);
  if (!(qty > 0) || !(unitAmt > 0)) {
    throw new Error('Quantidade e valor unitário devem ser maiores que zero.');
  }
  const totalAmount = Number((qty * unitAmt).toFixed(2));
  const txId = makeDocId('tx');
  const logId = makeDocId('log');

  const ops: BatchOp[] = [
    {
      type: 'set',
      path: 'transactions',
      id: txId,
      data: {
        id: txId,
        transactionDate: params.transactionDate,
        categoryId: params.category.id,
        categoryName: params.category.name.slice(0, 100),
        ingredientId: null,
        ingredientName: null,
        userId: params.user.uid,
        userName: params.user.name.slice(0, 120),
        type: params.type,
        quantity: qty,
        unitAmount: unitAmt,
        totalAmount,
        notes: (params.notes || '').trim().slice(0, 300),
        ownerId: params.meta.ownerId,
        memberIds: params.meta.memberIds,
        createdAt: serverTimestamp(),
      },
    },
    {
      type: 'set',
      path: 'auditLogs',
      id: logId,
      data: {
        id: logId,
        tableName: 'transactions',
        recordId: txId,
        action: 'INSERT',
        userId: params.user.uid,
        userEmail: params.user.email,
        summary: `Transação (${params.type}) em ${params.category.name} no valor total de R$ ${totalAmount.toFixed(2)}.`,
        ownerId: params.meta.ownerId,
        memberIds: params.meta.memberIds,
        createdAt: serverTimestamp(),
      },
    },
  ];
  await commitChunkedOps(ops, OperationType.CREATE, `transactions/${txId}`);
}

export async function importSheetBatchFs(params: {
  user: AuthUser;
  meta: FsWorkspaceMeta;
  sourceLabel: string;
  replaceExisting: boolean;
  existingCategories: CategoryRow[];
  existingIngredients: FsIngredientDoc[];
  existingProducts: FsProductDoc[];
  ingredients: ParsedImportIngredient[];
  products: ParsedImportProduct[];
}): Promise<{
  importedIngredients: number;
  importedQuotes: number;
  importedProducts: number;
  alertsCreated: number;
}> {
  const { user, meta, replaceExisting } = params;
  const ops: BatchOp[] = [];

  if (replaceExisting && user.role === 'admin') {
    for (const ing of params.existingIngredients) {
      ops.push({ type: 'delete', path: 'ingredients', id: ing.id });
    }
    if (ops.length > 0) {
      await commitChunkedOps(ops, OperationType.DELETE, 'ingredients');
      ops.length = 0;
    }
  }

  const catByLower = new Map<string, CategoryRow>();
  let maxCatSort = 0;
  for (const c of params.existingCategories) {
    catByLower.set(c.name.toLowerCase(), c);
    if (c.sort_order > maxCatSort) maxCatSort = c.sort_order;
  }

  const ingByKey = new Map<string, FsIngredientDoc>();
  let maxIngSort = 0;
  if (!replaceExisting) {
    for (const ing of params.existingIngredients) {
      ingByKey.set(`${ing.categoryName.toLowerCase()}::${ing.name.toLowerCase()}`, ing);
      if (ing.sortOrder > maxIngSort) maxIngSort = ing.sortOrder;
    }
  }

  let importedIngredients = 0;
  let importedQuotes = 0;
  let alertsCreated = 0;

  for (let i = 0; i < params.ingredients.length; i++) {
    const item = params.ingredients[i];
    const catName = (item.category || 'Ingredientes Oficiais').trim().slice(0, 100);
    let cat = catByLower.get(catName.toLowerCase());
    if (!cat) {
      maxCatSort += 1;
      const newCatId = makeDocId('cat');
      cat = {
        id: newCatId,
        name: catName,
        description: 'Categoria importada de planilha externa',
        alert_threshold_pct: 5,
        sort_order: maxCatSort,
      };
      catByLower.set(catName.toLowerCase(), cat);
      ops.push({
        type: 'set',
        path: 'categories',
        id: newCatId,
        data: {
          id: newCatId,
          name: cat.name,
          description: cat.description,
          alertThresholdPct: cat.alert_threshold_pct,
          sortOrder: cat.sort_order,
          ownerId: meta.ownerId,
          memberIds: meta.memberIds,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }

    const validPrices: Record<string, number> = {};
    for (const [ym, val] of Object.entries(item.prices || {})) {
      if (/^20[2-9]\d-(0[1-9]|1[0-2])$/.test(ym) && Number(val) > 0) {
        validPrices[ym] = Number(Number(val).toFixed(4));
      }
    }
    const priceKeys = Object.keys(validPrices).sort();
    importedQuotes += priceKeys.length;
    const latestPrice = priceKeys.length > 0 ? validPrices[priceKeys[priceKeys.length - 1]] : null;

    const existing = ingByKey.get(`${cat.name.toLowerCase()}::${item.name.trim().toLowerCase()}`);
    if (existing) {
      const mergedPrices = { ...(existing.prices || {}), ...validPrices };
      ops.push({
        type: 'update',
        path: 'ingredients',
        id: existing.id,
        data: {
          prices: mergedPrices,
          baseCost: latestPrice ?? existing.baseCost,
          updatedAt: serverTimestamp(),
        },
      });
      importedIngredients += 1;

      if (priceKeys.length > 0) {
        const ym = priceKeys[priceKeys.length - 1];
        const prevYm = previousYearMonth(ym);
        const prevVal = mergedPrices[prevYm];
        const curVal = mergedPrices[ym];
        if (prevVal > 0 && curVal > 0) {
          const vPct = Number((((curVal - prevVal) / prevVal) * 100).toFixed(2));
          if (vPct > existing.alertThresholdPct) {
            alertsCreated += 1;
            const alertId = makeDocId('alr');
            ops.push({
              type: 'set',
              path: 'alerts',
              id: alertId,
              data: {
                id: alertId,
                ingredientId: existing.id,
                ingredientName: existing.name.slice(0, 140),
                sku: existing.sku.slice(0, 40),
                unit: existing.unit.slice(0, 20),
                categoryName: existing.categoryName.slice(0, 100),
                yearMonth: ym,
                previousPrice: prevVal,
                currentPrice: curVal,
                variationPct: vPct,
                thresholdPct: existing.alertThresholdPct,
                severity: vPct > existing.alertThresholdPct * 1.5 ? 'critico' : 'aviso',
                status: 'aberto',
                notifiedChannels: 'app,import',
                createdByUid: user.uid,
                ownerId: meta.ownerId,
                memberIds: meta.memberIds,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              },
            });
          }
        }
      }
    } else {
      maxIngSort += 1;
      const newIngId = makeDocId('ing');
      const sku = (item.sku?.trim() || `IMP-${String(maxIngSort).padStart(3, '0')}`).slice(0, 40);
      ops.push({
        type: 'set',
        path: 'ingredients',
        id: newIngId,
        data: {
          id: newIngId,
          sku,
          name: item.name.trim().slice(0, 140),
          categoryId: cat.id,
          categoryName: cat.name.slice(0, 100),
          categorySortOrder: cat.sort_order,
          unit: (item.unit || 'kg').trim().slice(0, 20),
          supplier: (item.supplier || 'Planilha Oficial').trim().slice(0, 140),
          packageSize: Math.max(0.0001, Number(item.packageSize) || 1),
          baseCost: latestPrice,
          alertThresholdPct: Math.min(500, Math.max(0.5, Number(item.alertThresholdPct) || 5)),
          prices: validPrices,
          active: true,
          sortOrder: maxIngSort,
          ownerId: meta.ownerId,
          memberIds: meta.memberIds,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
      importedIngredients += 1;
    }
  }

  let importedProducts = 0;
  const prodByName = new Map<string, FsProductDoc>();
  for (const p of params.existingProducts) prodByName.set(p.name.toLowerCase(), p);

  for (const p of params.products) {
    if (!(p.sellingPrice > 0)) continue;
    const existing = prodByName.get(p.name.trim().toLowerCase());
    if (existing) {
      ops.push({
        type: 'update',
        path: 'products',
        id: existing.id,
        data: {
          sellingPrice: Number(p.sellingPrice.toFixed(2)),
          updatedAt: serverTimestamp(),
        },
      });
    } else {
      const pid = makeDocId('prd');
      ops.push({
        type: 'set',
        path: 'products',
        id: pid,
        data: {
          id: pid,
          sku: (p.sku || `PRD-${String(params.existingProducts.length + importedProducts + 1).padStart(3, '0')}`).slice(0, 40),
          name: p.name.trim().slice(0, 160),
          recipeId: null,
          sellingPrice: Number(p.sellingPrice.toFixed(2)),
          packagingCost: Math.max(0, Number(p.packagingCost) || 0),
          targetMarginPct: Math.min(95, Math.max(5, Number(p.targetMarginPct) || 55)),
          monthlyVolume: 100,
          ownerId: meta.ownerId,
          memberIds: meta.memberIds,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }
    importedProducts += 1;
  }

  const logId = makeDocId('log');
  ops.push({
    type: 'set',
    path: 'auditLogs',
    id: logId,
    data: {
      id: logId,
      tableName: 'ingredients',
      recordId: null,
      action: 'IMPORT',
      userId: user.uid,
      userEmail: user.email,
      summary: `Importação "${params.sourceLabel.slice(0, 120)}": ${importedIngredients} ingredientes, ${importedQuotes} cotações, ${alertsCreated} alertas.`,
      ownerId: meta.ownerId,
      memberIds: meta.memberIds,
      createdAt: serverTimestamp(),
    },
  });

  await commitChunkedOps(ops, OperationType.WRITE, 'importSheetBatch');
  return { importedIngredients, importedQuotes, importedProducts, alertsCreated };
}

export async function buildWorkspaceSnapshot(data: WorkspaceCollections): Promise<{
  filename: string;
  serialized: string;
  sizeBytes: number;
  checksum: string;
  snapshot: Record<string, unknown>;
}> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `CustoBase_Backup_${stamp}.json`;
  const snapshot = {
    version: '2.0-firestore',
    exportedAt: new Date().toISOString(),
    categories: data.categories.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      alertThresholdPct: c.alert_threshold_pct,
      sortOrder: c.sort_order,
    })),
    ingredients: data.ingredients.map((i) => ({
      id: i.id,
      sku: i.sku,
      name: i.name,
      categoryId: i.categoryId,
      categoryName: i.categoryName,
      categorySortOrder: i.categorySortOrder,
      unit: i.unit,
      supplier: i.supplier,
      packageSize: i.packageSize,
      baseCost: i.baseCost,
      alertThresholdPct: i.alertThresholdPct,
      prices: i.prices,
      active: i.active,
      sortOrder: i.sortOrder,
    })),
    recipes: data.recipes.map((r) => ({
      id: r.id,
      name: r.name,
      category: r.category,
      yieldPortions: r.yieldPortions,
      prepMinutes: r.prepMinutes,
      laborOverhead: r.laborOverhead,
      notes: r.notes,
      items: r.items,
    })),
    products: data.products.map((p) => ({
      id: p.id,
      sku: p.sku,
      name: p.name,
      recipeId: p.recipeId,
      sellingPrice: p.sellingPrice,
      packagingCost: p.packagingCost,
      targetMarginPct: p.targetMarginPct,
      monthlyVolume: p.monthlyVolume,
    })),
  };
  const serialized = JSON.stringify(snapshot, null, 2);
  const sizeBytes = new Blob([serialized]).size;
  const checksum = await sha256HexBrowser(serialized);
  return { filename, serialized, sizeBytes, checksum, snapshot };
}

export async function recordBackupFs(params: {
  user: AuthUser;
  meta: FsWorkspaceMeta;
  destination: 'google_drive' | 'json_snapshot';
  filename: string;
  sizeBytes: number;
  driveFileId: string | null;
  checksumSha256: string;
}): Promise<void> {
  const bkpId = makeDocId('bkp');
  const logId = makeDocId('log');
  const ops: BatchOp[] = [
    {
      type: 'set',
      path: 'backupHistory',
      id: bkpId,
      data: {
        id: bkpId,
        destination: params.destination,
        filename: params.filename.slice(0, 160),
        sizeBytes: Math.max(0, Math.round(params.sizeBytes)),
        driveFileId: params.driveFileId ? params.driveFileId.slice(0, 160) : null,
        checksumSha256: params.checksumSha256.slice(0, 128),
        createdByUid: params.user.uid,
        createdByEmail: params.user.email,
        ownerId: params.meta.ownerId,
        memberIds: params.meta.memberIds,
        createdAt: serverTimestamp(),
      },
    },
    {
      type: 'set',
      path: 'auditLogs',
      id: logId,
      data: {
        id: logId,
        tableName: 'backupHistory',
        recordId: bkpId,
        action: 'BACKUP',
        userId: params.user.uid,
        userEmail: params.user.email,
        summary: `Backup (${params.destination}) "${params.filename}" salvo (${(params.sizeBytes / 1024).toFixed(1)} KB).`,
        ownerId: params.meta.ownerId,
        memberIds: params.meta.memberIds,
        createdAt: serverTimestamp(),
      },
    },
  ];
  await commitChunkedOps(ops, OperationType.CREATE, `backupHistory/${bkpId}`);
}

export async function restoreSnapshotBatchFs(params: {
  user: AuthUser;
  meta: FsWorkspaceMeta;
  current: WorkspaceCollections;
  snapshot: Record<string, unknown>;
}): Promise<{ restoredIngredients: number; restoredQuotations: number }> {
  const { user, meta, current, snapshot } = params;
  const rawCats = Array.isArray(snapshot.categories) ? (snapshot.categories as Record<string, unknown>[]) : [];
  const rawIngs = Array.isArray(snapshot.ingredients) ? (snapshot.ingredients as Record<string, unknown>[]) : [];
  const rawRecs = Array.isArray(snapshot.recipes) ? (snapshot.recipes as Record<string, unknown>[]) : [];
  const rawProds = Array.isArray(snapshot.products) ? (snapshot.products as Record<string, unknown>[]) : [];

  if (rawCats.length === 0 && rawIngs.length === 0) {
    throw new Error('Arquivo de backup inválido: categorias ou ingredientes não encontrados.');
  }

  // Step 1: Delete existing catalog docs so restored docs cleanly hit `allow create`
  const deleteOps: BatchOp[] = [];
  for (const c of current.categories) deleteOps.push({ type: 'delete', path: 'categories', id: c.id });
  for (const i of current.ingredients) deleteOps.push({ type: 'delete', path: 'ingredients', id: i.id });
  for (const r of current.recipes) deleteOps.push({ type: 'delete', path: 'recipes', id: r.id });
  for (const p of current.products) deleteOps.push({ type: 'delete', path: 'products', id: p.id });
  if (deleteOps.length > 0) {
    await commitChunkedOps(deleteOps, OperationType.DELETE, 'restoreCleanup');
  }

  // Step 2: Recreate normalized docs from snapshot
  const writeOps: BatchOp[] = [];
  let restoredQuotations = 0;

  for (let idx = 0; idx < rawCats.length; idx++) {
    const c = rawCats[idx];
    const id = sanitizeId(String(c.id || `cat_${idx + 1}`), 'cat');
    writeOps.push({
      type: 'set',
      path: 'categories',
      id,
      data: {
        id,
        name: String(c.name || `Categoria ${idx + 1}`).slice(0, 100),
        description: String(c.description || '').slice(0, 300),
        alertThresholdPct: Math.min(500, Math.max(0.5, Number(c.alertThresholdPct ?? c.alert_threshold_pct ?? 5))),
        sortOrder: Number(c.sortOrder ?? c.sort_order ?? idx + 1),
        ownerId: meta.ownerId,
        memberIds: meta.memberIds,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (let idx = 0; idx < rawIngs.length; idx++) {
    const i = rawIngs[idx];
    const id = sanitizeId(String(i.id || `ing_${idx + 1}`), 'ing');
    const pricesObj = (i.prices && typeof i.prices === 'object' ? i.prices : {}) as Record<string, number>;
    const cleanPrices: Record<string, number> = {};
    for (const [ym, val] of Object.entries(pricesObj)) {
      if (Number(val) > 0) {
        cleanPrices[ym] = Number(val);
        restoredQuotations += 1;
      }
    }
    const rawBase = i.baseCost ?? i.base_cost;
    const baseCost = rawBase !== null && rawBase !== undefined && Number(rawBase) > 0 ? Number(rawBase) : null;
    writeOps.push({
      type: 'set',
      path: 'ingredients',
      id,
      data: {
        id,
        sku: String(i.sku || `ING-${String(idx + 1).padStart(3, '0')}`).slice(0, 40),
        name: String(i.name || `Insumo ${idx + 1}`).slice(0, 140),
        categoryId: sanitizeId(String(i.categoryId ?? i.category_id ?? 'cat_01'), 'cat'),
        categoryName: String(i.categoryName ?? i.category_name ?? 'Geral').slice(0, 100),
        categorySortOrder: Number(i.categorySortOrder ?? 0),
        unit: String(i.unit || 'kg').slice(0, 20),
        supplier: String(i.supplier || 'Fornecedor Oficial').slice(0, 140),
        packageSize: Math.max(0.0001, Number(i.packageSize ?? i.package_size ?? 1)),
        baseCost,
        alertThresholdPct: Math.min(500, Math.max(0.5, Number(i.alertThresholdPct ?? i.alert_threshold_pct ?? 5))),
        prices: cleanPrices,
        active: i.active !== false,
        sortOrder: Number(i.sortOrder ?? idx + 1),
        ownerId: meta.ownerId,
        memberIds: meta.memberIds,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (let idx = 0; idx < rawRecs.length; idx++) {
    const r = rawRecs[idx];
    const id = sanitizeId(String(r.id || `rec_${idx + 1}`), 'rec');
    writeOps.push({
      type: 'set',
      path: 'recipes',
      id,
      data: {
        id,
        name: String(r.name || `Receita ${idx + 1}`).slice(0, 160),
        category: String(r.category || 'Cardápio').slice(0, 80),
        yieldPortions: Math.max(1, Number(r.yieldPortions ?? r.yield_portions ?? 1)),
        prepMinutes: Math.max(0, Number(r.prepMinutes ?? r.prep_minutes ?? 0)),
        laborOverhead: Math.max(0, Number(r.laborOverhead ?? r.labor_overhead ?? 0)),
        notes: String(r.notes || '').slice(0, 500),
        items: Array.isArray(r.items) ? r.items.slice(0, 30) : [],
        ownerId: meta.ownerId,
        memberIds: meta.memberIds,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (let idx = 0; idx < rawProds.length; idx++) {
    const p = rawProds[idx];
    const id = sanitizeId(String(p.id || `prd_${idx + 1}`), 'prd');
    writeOps.push({
      type: 'set',
      path: 'products',
      id,
      data: {
        id,
        sku: String(p.sku || `PRD-${String(idx + 1).padStart(3, '0')}`).slice(0, 40),
        name: String(p.name || `Produto ${idx + 1}`).slice(0, 160),
        recipeId: p.recipeId ? sanitizeId(String(p.recipeId), 'rec') : null,
        sellingPrice: Math.max(0.01, Number(p.sellingPrice ?? p.selling_price ?? 10)),
        packagingCost: Math.max(0, Number(p.packagingCost ?? p.packaging_cost ?? 0)),
        targetMarginPct: Math.min(95, Math.max(5, Number(p.targetMarginPct ?? p.target_margin_pct ?? 55))),
        monthlyVolume: Math.max(0, Number(p.monthlyVolume ?? p.monthly_volume ?? 0)),
        ownerId: meta.ownerId,
        memberIds: meta.memberIds,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  const logId = makeDocId('log');
  writeOps.push({
    type: 'set',
    path: 'auditLogs',
    id: logId,
    data: {
      id: logId,
      tableName: 'backupHistory',
      recordId: null,
      action: 'RESTORE',
      userId: user.uid,
      userEmail: user.email,
      summary: `Restauração de snapshot concluída: ${rawIngs.length} ingredientes e ${restoredQuotations} cotações recuperados.`,
      ownerId: meta.ownerId,
      memberIds: meta.memberIds,
      createdAt: serverTimestamp(),
    },
  });

  await commitChunkedOps(writeOps, OperationType.CREATE, 'restoreSnapshot');
  return { restoredIngredients: rawIngs.length, restoredQuotations };
}

export async function updateRetentionPolicyFs(params: {
  user: AuthUser;
  meta: FsWorkspaceMeta;
  field: 'retentionAuditDays' | 'retentionAlertsDays' | 'retentionBackupsDays';
  days: number;
}): Promise<void> {
  const clamped = Math.min(3650, Math.max(7, Math.round(params.days)));
  const logId = makeDocId('log');
  const ops: BatchOp[] = [
    {
      type: 'update',
      path: 'workspaceMeta',
      id: 'default',
      data: {
        [params.field]: clamped,
        updatedAt: serverTimestamp(),
      },
    },
    {
      type: 'set',
      path: 'auditLogs',
      id: logId,
      data: {
        id: logId,
        tableName: 'workspaceMeta',
        recordId: 'default',
        action: 'UPDATE',
        userId: params.user.uid,
        userEmail: params.user.email,
        summary: `Política ${params.field} ajustada para ${clamped} dias.`,
        ownerId: params.meta.ownerId,
        memberIds: params.meta.memberIds,
        createdAt: serverTimestamp(),
      },
    },
  ];
  await commitChunkedOps(ops, OperationType.UPDATE, 'workspaceMeta/default');
}

export async function runRetentionPurgeFs(params: {
  user: AuthUser;
  meta: FsWorkspaceMeta;
  auditLogs: AuditLogRow[];
  alerts: PriceAlertRow[];
  backupHistory: BackupHistoryRow[];
}): Promise<{ auditLogs: number; alerts: number; backupHistory: number }> {
  const now = Date.now();
  const msDay = 86_400_000;
  const ops: BatchOp[] = [];
  let purgedLogs = 0;
  let purgedAlerts = 0;
  let purgedBackups = 0;

  for (const log of params.auditLogs) {
    const ageDays = (now - new Date(log.created_at).getTime()) / msDay;
    if (ageDays > params.meta.retentionAuditDays) {
      ops.push({ type: 'delete', path: 'auditLogs', id: log.id });
      purgedLogs += 1;
    }
  }
  for (const al of params.alerts) {
    const ageDays = (now - new Date(al.created_at).getTime()) / msDay;
    if (al.status === 'resolvido' && ageDays > params.meta.retentionAlertsDays) {
      ops.push({ type: 'delete', path: 'alerts', id: al.id });
      purgedAlerts += 1;
    }
  }
  for (const bkp of params.backupHistory) {
    const ageDays = (now - new Date(bkp.created_at).getTime()) / msDay;
    if (ageDays > params.meta.retentionBackupsDays) {
      ops.push({ type: 'delete', path: 'backupHistory', id: bkp.id });
      purgedBackups += 1;
    }
  }

  const nowIso = new Date().toISOString();
  const logId = makeDocId('log');
  ops.push({
    type: 'update',
    path: 'workspaceMeta',
    id: 'default',
    data: {
      lastRetentionRunAt: nowIso,
      updatedAt: serverTimestamp(),
    },
  });
  ops.push({
    type: 'set',
    path: 'auditLogs',
    id: logId,
    data: {
      id: logId,
      tableName: 'auditLogs',
      recordId: null,
      action: 'RETENTION',
      userId: params.user.uid,
      userEmail: params.user.email,
      summary: `Expurgo de retenção executado: ${purgedLogs} logs, ${purgedAlerts} alertas resolvidos e ${purgedBackups} históricos de backup removidos.`,
      ownerId: params.meta.ownerId,
      memberIds: params.meta.memberIds,
      createdAt: serverTimestamp(),
    },
  });

  await commitChunkedOps(ops, OperationType.WRITE, 'retentionPurge');
  return { auditLogs: purgedLogs, alerts: purgedAlerts, backupHistory: purgedBackups };
}

export async function updateTeamMemberAccessFs(params: {
  adminUser: AuthUser;
  meta: FsWorkspaceMeta;
  targetUser: AuthUser;
  role: UserRole;
  active: boolean;
  grantWorkspaceAccess: boolean;
}): Promise<void> {
  const { adminUser, meta, targetUser, role, active, grantWorkspaceAccess } = params;
  const currentMembers = new Set<string>(meta.memberIds);
  if (active && grantWorkspaceAccess) {
    currentMembers.add(targetUser.uid);
  } else if (targetUser.uid !== meta.ownerId) {
    currentMembers.delete(targetUser.uid);
  }
  const nextMembers = Array.from(currentMembers).slice(0, 25);

  try {
    // 1. Update target user profile
    await updateDoc(doc(db, 'users', targetUser.uid), {
      role,
      active,
      workspaceOwnerId: active && grantWorkspaceAccess ? meta.ownerId : '',
      updatedAt: serverTimestamp(),
    });

    // 2. Sync admins/{uid} marker
    const adminRef = doc(db, 'admins', targetUser.uid);
    if (role === 'admin' && active) {
      const snap = await getDoc(adminRef);
      if (!snap.exists()) {
        await setDoc(adminRef, {
          uid: targetUser.uid,
          email: targetUser.email,
          grantedBy: adminUser.uid,
          createdAt: serverTimestamp(),
        });
      }
    } else if (targetUser.uid !== adminUser.uid) {
      const snap = await getDoc(adminRef);
      if (snap.exists()) {
        await deleteDoc(adminRef);
      }
    }

    // 3. Propagate memberIds to workspaceMeta and all shared collections
    const ops: BatchOp[] = [
      {
        type: 'update',
        path: 'workspaceMeta',
        id: 'default',
        data: { memberIds: nextMembers, updatedAt: serverTimestamp() },
      },
    ];

    const sharedColsWithUpdatedAt = ['categories', 'ingredients', 'recipes', 'products', 'alerts'];
    for (const colName of sharedColsWithUpdatedAt) {
      const snap = await getDocs(
        query(collection(db, colName), where('memberIds', 'array-contains', adminUser.uid)),
      );
      snap.forEach((d) => {
        ops.push({
          type: 'update',
          path: colName,
          id: d.id,
          data: { memberIds: nextMembers, updatedAt: serverTimestamp() },
        });
      });
    }

    const sharedColsNoUpdatedAt = ['transactions', 'backupHistory'];
    for (const colName of sharedColsNoUpdatedAt) {
      const snap = await getDocs(
        query(collection(db, colName), where('memberIds', 'array-contains', adminUser.uid)),
      );
      snap.forEach((d) => {
        ops.push({
          type: 'update',
          path: colName,
          id: d.id,
          data: { memberIds: nextMembers },
        });
      });
    }

    const logId = makeDocId('log');
    ops.push({
      type: 'set',
      path: 'auditLogs',
      id: logId,
      data: {
        id: logId,
        tableName: 'users',
        recordId: targetUser.uid,
        action: 'UPDATE',
        userId: adminUser.uid,
        userEmail: adminUser.email,
        summary: `Acesso de ${targetUser.email} atualizado: perfil=${role}, ativo=${active}, workspace=${grantWorkspaceAccess}.`,
        ownerId: meta.ownerId,
        memberIds: nextMembers,
        createdAt: serverTimestamp(),
      },
    });

    await commitChunkedOps(ops, OperationType.UPDATE, `users/${targetUser.uid}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${targetUser.uid}`);
  }
}

export async function triggerReseedIfEmptyFs(
  user: AuthUser,
  meta: FsWorkspaceMeta,
): Promise<void> {
  await seedOfficialWorkspace(user.uid, user.email, user.name, meta.ownerId, meta.memberIds);
}

// Keep unused DocumentData type clean
export type { DocumentData };
