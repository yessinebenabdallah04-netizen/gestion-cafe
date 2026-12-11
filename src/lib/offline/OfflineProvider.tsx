/**
 * Offline mode for the signed-in owner: opens the local SQLite database,
 * follows the connection, saves every confirmed sale on the device first and
 * sends the queue to the server (sync.ts).
 *
 * Synchronisation starts: when the app opens, when the connection comes back,
 * when the app returns to the foreground, right after a sale, every 15 s while
 * sales wait (each sale's own retry delay is respected), and with
 * "Synchroniser maintenant".
 */
import { randomUUID } from 'expo-crypto';
import * as Network from 'expo-network';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { useAuth } from '@/lib/auth/AuthProvider';
import { buildSalePayload, validateCart, type Cart } from '@/lib/sales/cart';
import * as salesApi from '@/lib/sales/api';
import type { Category, Product } from '@/types/models';

import type { SyncFailure } from './classify';
import { openLocalDb } from './expoDb';
import type { SqlDb } from './sqlDb';
import { summarizeQueue, syncState, type QueueSummary, type SyncState } from './status';
import * as store from './store';
import { createSyncEngine, type SyncEngine } from './sync';

const SYNC_TICK_MS = 15_000;
const KEEP_SYNCED_DAYS = 30;
const RECENT_SYNCED_MS = 24 * 3600_000;

export type RecordResult =
  /** Confirmed by the server. */
  | { ok: true; state: 'synced'; sale: store.LocalSale }
  /** Saved on the device, waiting to be sent. */
  | { ok: true; state: 'pending'; sale: store.LocalSale }
  /** Saved on the device, refused by the server (kept, needs attention). */
  | { ok: true; state: 'rejected'; sale: store.LocalSale }
  /** Not saved at all (invalid cart or local storage failure). */
  | { ok: false; message: string };

type OfflineContextValue = {
  /** Local database opened (false while opening or if it failed). */
  ready: boolean;
  dbError: string | null;
  online: boolean;
  syncing: boolean;
  state: SyncState;
  summary: QueueSummary;
  /** Sales on this device: not yet on the server, plus those synchronised in the last 24 h. */
  localSales: store.LocalSale[];
  lastSyncAt: string | null;
  lastFailure: SyncFailure | null;
  clockOffsetMs: number | null;
  /** Increases each time sales reached the server: screens showing server figures refresh. */
  syncVersion: number;
  recordSale: (cart: Cart) => Promise<RecordResult>;
  syncNow: () => Promise<void>;
  saveCatalog: (catalog: { categories: Category[]; products: Product[] }) => Promise<void>;
  loadCatalog: () => Promise<store.CachedCatalog | null>;
  /** Small settings stored on this device (Phase 11 notification preferences); null until the database is open. */
  kv: { get: (key: string) => Promise<string | null>; set: (key: string, value: string) => Promise<void> } | null;
};

const OfflineContext = createContext<OfflineContextValue | null>(null);

const EMPTY_SUMMARY: QueueSummary = { pending: 0, rejected: 0, syncedRecently: 0, maxAttempts: 0 };

function isOnline(state: Network.NetworkState): boolean {
  return state.isConnected !== false && state.isInternetReachable !== false;
}

export function OfflineProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const ownerId = session?.user.id ?? null;

  const [db, setDb] = useState<SqlDb | null>(null);
  const [dbError, setDbError] = useState<string | null>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [localSales, setLocalSales] = useState<store.LocalSale[]>([]);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  // Kept per owner: another account's failure is never shown.
  const [failureState, setFailureState] = useState<{ ownerId: string | null; failure: SyncFailure | null }>({
    ownerId: null,
    failure: null,
  });
  const lastFailure = failureState.ownerId === ownerId ? failureState.failure : null;
  const setLastFailure = useCallback(
    (failure: SyncFailure | null) => setFailureState({ ownerId, failure }),
    [ownerId],
  );
  const [clockOffsetMs, setClockOffsetMs] = useState<number | null>(null);
  const [syncVersion, setSyncVersion] = useState(0);

  const engine = useRef<SyncEngine | null>(null);
  const onlineRef = useRef(online);
  useEffect(() => {
    onlineRef.current = online;
  }, [online]);

  // Open the database once.
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const opened = await openLocalDb();
        // A run interrupted by a crash or a restart is sent again (same ids: no duplicate).
        await store.resetInterrupted(opened);
        await store.pruneSynced(opened, new Date(Date.now() - KEEP_SYNCED_DAYS * 24 * 3600_000));
        const device = await store.getDeviceId(opened, randomUUID);
        const offset = await store.getMeta(opened, 'clock_offset_ms');
        if (!active) return;
        engine.current = createSyncEngine({ db: opened, recordSale: salesApi.recordSale });
        setDeviceId(device);
        setClockOffsetMs(offset === null ? null : Number(offset));
        setDb(opened);
      } catch (error) {
        if (active) {
          setDbError(
            'Le stockage local de cet appareil ne fonctionne pas : les ventes hors ligne sont impossibles. ' +
              (error instanceof Error ? error.message : ''),
          );
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Connection state.
  useEffect(() => {
    let active = true;
    Network.getNetworkStateAsync().then(
      (s) => active && setOnline(isOnline(s)),
      () => undefined,
    );
    const sub = Network.addNetworkStateListener((s) => setOnline(isOnline(s)));
    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  const reloadLocal = useCallback(async () => {
    if (!db || !ownerId) return; // nothing shown without a signed-in owner (see visibleSales)
    const local = await readLocal(db, ownerId);
    setLocalSales(local.sales);
    setLastSyncAt(local.lastSyncAt);
  }, [db, ownerId]);

  // New owner or database: fresh list.
  useEffect(() => {
    if (!db || !ownerId) return;
    let active = true;
    readLocal(db, ownerId).then(
      (local) => {
        if (!active) return;
        setLocalSales(local.sales);
        setLastSyncAt(local.lastSyncAt);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [db, ownerId]);

  const runSync = useCallback(
    async (manual: boolean) => {
      if (!db || !ownerId || !engine.current) return;
      setSyncing(true);
      try {
        const result = await engine.current.sync(ownerId, { manual });
        const failure = result.authError ?? result.networkError;
        setLastFailure(failure);
        if (!failure) {
          const at = new Date().toISOString();
          await store.setMeta(db, `last_sync_at:${ownerId}`, at);
        }
        if (result.clockOffsetMs !== null) {
          await store.setMeta(db, 'clock_offset_ms', String(result.clockOffsetMs));
          setClockOffsetMs(result.clockOffsetMs);
        }
        if (result.synced > 0) setSyncVersion((v) => v + 1);
      } catch (error) {
        setLastFailure({
          kind: 'retry',
          code: 'local',
          message: 'Erreur du stockage local pendant la synchronisation : ' + (error instanceof Error ? error.message : ''),
        });
      } finally {
        setSyncing(false);
        await reloadLocal();
      }
    },
    [db, ownerId, reloadLocal, setLastFailure],
  );

  // Automatic triggers: start, connection back, foreground, regular tick.
  useEffect(() => {
    if (db && ownerId && online) void runSync(false);
  }, [db, ownerId, online, runSync]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && onlineRef.current) void runSync(false);
    });
    const timer = setInterval(() => {
      if (onlineRef.current && !engine.current?.isRunning()) void runSync(false);
    }, SYNC_TICK_MS);
    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, [runSync]);

  const recordSale = useCallback(
    async (cart: Cart): Promise<RecordResult> => {
      const invalid = validateCart(cart);
      if (invalid) return { ok: false, message: invalid };
      if (!db || !ownerId || !deviceId) {
        return { ok: false, message: dbError ?? 'Stockage local en cours d’ouverture. Réessayez dans un instant.' };
      }
      let saved: store.LocalSale;
      try {
        // 1. Saved on the device first (atomic): nothing is lost if the app closes now.
        saved = await store.enqueueSale(db, {
          ownerId,
          deviceId,
          payload: buildSalePayload(cart, randomUUID(), new Date(), randomUUID),
          now: new Date(),
        });
      } catch (error) {
        return {
          ok: false,
          message:
            'La vente n’a pas pu être enregistrée sur cet appareil : rien n’a été enregistré. ' +
            (error instanceof Error ? error.message : ''),
        };
      }
      await reloadLocal();
      // 2. Sent right away when online (same id as any later retry).
      if (onlineRef.current) {
        await runSync(false);
        let current = await store.getLocalSale(db, saved.id);
        // The run in progress may have started before this sale was saved: one more pass.
        if (current?.status === 'pending' && current.attempts === 0) {
          await runSync(false);
          current = await store.getLocalSale(db, saved.id);
        }
        if (current?.status === 'synced') return { ok: true, state: 'synced', sale: current };
        if (current?.status === 'rejected') return { ok: true, state: 'rejected', sale: current };
        return { ok: true, state: 'pending', sale: current ?? saved };
      }
      return { ok: true, state: 'pending', sale: saved };
    },
    [db, ownerId, deviceId, dbError, reloadLocal, runSync],
  );

  const syncNow = useCallback(() => runSync(true), [runSync]);

  const saveCatalog = useCallback(
    async (catalog: { categories: Category[]; products: Product[] }) => {
      if (db && ownerId) await store.saveCatalog(db, ownerId, catalog, new Date());
    },
    [db, ownerId],
  );
  const loadCatalog = useCallback(async () => (db && ownerId ? store.loadCatalog(db, ownerId) : null), [db, ownerId]);

  // Only the signed-in owner's sales (the list is reloaded when the owner changes).
  const visibleSales = useMemo(
    () => (db && ownerId ? localSales.filter((s) => s.ownerId === ownerId) : []),
    [db, ownerId, localSales],
  );
  const kv = useMemo(
    () => (db ? { get: (key: string) => store.getMeta(db, key), set: (key: string, value: string) => store.setMeta(db, key, value) } : null),
    [db],
  );
  const summary = useMemo(() => (visibleSales.length ? summarizeQueue(visibleSales) : EMPTY_SUMMARY), [visibleSales]);
  const authError = lastFailure?.kind === 'auth' ? lastFailure : null;
  const state = syncState({ online, syncing, summary, authError });

  const value = useMemo<OfflineContextValue>(
    () => ({
      ready: db !== null,
      dbError,
      online,
      syncing,
      state,
      summary,
      localSales: visibleSales,
      lastSyncAt,
      lastFailure,
      clockOffsetMs,
      syncVersion,
      recordSale,
      syncNow,
      saveCatalog,
      loadCatalog,
      kv,
    }),
    [db, dbError, online, syncing, state, summary, visibleSales, lastSyncAt, lastFailure, clockOffsetMs, syncVersion, recordSale, syncNow, saveCatalog, loadCatalog, kv],
  );

  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
}

async function readLocal(db: SqlDb, ownerId: string) {
  return {
    sales: await store.listLocalSales(db, ownerId, { syncedSince: new Date(Date.now() - RECENT_SYNCED_MS) }),
    lastSyncAt: await store.getMeta(db, `last_sync_at:${ownerId}`),
  };
}

export function useOffline(): OfflineContextValue {
  const value = useContext(OfflineContext);
  if (!value) throw new Error('useOffline doit être utilisé dans OfflineProvider');
  return value;
}

/** 0 outside the provider (tests): screens refresh their server figures when it changes. */
export function useSyncVersion(): number {
  return useContext(OfflineContext)?.syncVersion ?? 0;
}
