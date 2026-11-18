const IDB_NAME = 'custobase_offline_db';
const IDB_STORE = 'api_cache';

let currentJwt: string | null = null;

export function setAuthToken(token: string | null): void {
  currentJwt = token;
}

export function getAuthToken(): string | null {
  return currentJwt;
}

function openCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function writeOfflineCache(key: string, value: unknown): Promise<void> {
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({ data: value, cachedAt: Date.now() }, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore IndexedDB quota/privacy issues
  }
}

async function readOfflineCache<T>(key: string): Promise<T | null> {
  try {
    const db = await openCacheDb();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result ? (req.result.data as T) : null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (currentJwt && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${currentJwt}`);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const isGet = !options.method || options.method.toUpperCase() === 'GET';

  try {
    const res = await fetch(url, { ...options, headers });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      throw new Error(errBody.error || `Erro HTTP ${res.status}`);
    }
    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json')
      ? ((await res.json()) as T)
      : ((await res.text()) as unknown as T);
    if (isGet) {
      void writeOfflineCache(url, data);
    }
    return data;
  } catch (err) {
    if (isGet) {
      const cached = await readOfflineCache<T>(url);
      if (cached !== null) return cached;
    }
    throw err;
  }
}

export function formatCurrencyBRL(value: number): string {
  const hasSubCent = Math.abs(value * 100 - Math.round(value * 100)) > 1e-6;
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: hasSubCent ? 3 : 2,
    maximumFractionDigits: hasSubCent ? 4 : 2,
  }).format(value);
}

export function formatPercentSigned(value: number): string {
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2).replace('.', ',')}%`;
}

export function formatMonthShort(ym: string): string {
  const [y, m] = ym.split('-');
  const names = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const idx = Number(m) - 1;
  return idx >= 0 && idx < 12 ? `${names[idx]}/${y.slice(2)}` : ym;
}
