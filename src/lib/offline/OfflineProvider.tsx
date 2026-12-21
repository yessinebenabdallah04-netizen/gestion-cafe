/**
 * Offline mode for the signed-in owner: opens the local SQLite database,
 * follows the connection, saves every confirmed sale on the device first and
 * sends the queue to the server (sync.ts). Stock movements (Phase 14) follow
 * the same path, in the same queue.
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
import * as stockApi from '@/lib/stock/api';
import { stockErrorMessage } from '@/lib/stock/messages';
import type { StockItem } from '@/lib/stock/stock';
import type { MovementValues } from '@/lib/stock/validation';
import type { Category, Product } from '@/types/models';

import type { SyncFailure } from './classify';
import { openLocalDb } from './expoDb';
import type { SqlDb } from './sqlDb';
import {
  summarizeMovements,
  summarizeQueue,
  syncState,
  wholeQueue,
  type MovementSummary,
  type QueueSummary,
  type SyncState,
} from './status';
import * as stockStore from './stockStore';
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

export type MovementResult =
  | { ok: true; state: stockStore.LocalMovementStatus; movement: stockStore.LocalMovement }
  | { ok: false; message: string };

/** Stock as this device knows it (Phase 14). */
export type StockState = {
  /** Every product with stock settings, waiting operations of this device included. */
  items: StockItem[];
  /** When the server's stock was last downloaded; null = never on this device. */
  updatedAt: string | null;
  /** Why the last download failed (French), or null. */
  error: string | null;
};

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
  stock: StockState;
  /** Stock movements made here: waiting, refused, or synchronised in the last 24 h. */
  localMovements: stockStore.LocalMovement[];
  movementSummary: MovementSummary;
  /** Downloads the server's stock again (after a change, or when a screen opens). */
  refreshStock: () => Promise<void>;
  /** Saves an entry, exit or correction on the device, then sends it. */
  recordMovement: (item: StockItem, values: MovementValues) => Promise<MovementResult>;
  dismissMovement: (id: string) => Promise<void>;
  recordSale: (cart: Cart) => Promise<RecordResult>;
  /** Sends again a sale refused for lack of stock. Resolves with a French error, or null. */
  resendSale: (id: string) => Promise<string | null>;
  syncNow: () => Promise<void>;
  saveCatalog: (catalog: { categories: Category[]; products: Product[] }) => Promise<void>;
  loadCatalog: () => Promise<store.CachedCatalog | null>;
  /** Small settings stored on this device (Phase 11 notification preferences); null until the database is open. */
  kv: { get: (key: string) => Promise<string | null>; set: (key: string, value: string) => Promise<void> } | null;
};

const OfflineContext = createContext<OfflineContextValue | null>(null);

const EMPTY_SUMMARY: QueueSummary = { pending: 0, rejected: 0, syncedRecently: 0, maxAttempts: 0 };

/** What the device holds for one owner; never shown to another one. */
type LocalData = {
  ownerId: string;
  sales: store.LocalSale[];
  movements: stockStore.LocalMovement[];
  stock: stockStore.LocalStock | null;
  lastSyncAt: string | null;
};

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
  const [localData, setLocalData] = useState<LocalData | null>(null);
  const [stockError, setStockError] = useState<string | null>(null);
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
        engine.current = createSyncEngine({
          db: opened,
          recordSale: salesApi.recordSale,
          recordMovement: stockApi.recordMovement,
        });
        setDeviceId(device);
        setClockOffsetMs(offset === null ? null : Number(offset));
        setDb(opened);
      } catch {
        if (active) {
          setDbError('Le stockage local de cet appareil ne fonctionne pas : les ventes hors ligne sont impossibles.');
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
    setLocalData(await readLocal(db, ownerId));
  }, [db, ownerId]);

  // New owner or database: fresh list.
  useEffect(() => {
    if (!db || !ownerId) return;
    let active = true;
    readLocal(db, ownerId).then(
      (local) => {
        if (active) setLocalData(local);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [db, ownerId]);

  const refreshStock = useCallback(async () => {
    if (!db || !ownerId || !onlineRef.current) return;
    try {
      const order = await stockStore.beginStockDownload(db);
      await stockStore.saveStock(db, ownerId, await stockApi.fetchStock(), order, new Date());
      setStockError(null);
    } catch (error) {
      setStockError(stockErrorMessage(error)); // the previous copy stays in use
    }
    await reloadLocal();
  }, [db, ownerId, reloadLocal]);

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
        // The server's stock moved, or refused an operation because it had moved: get the real figures.
        // Not awaited: the sale or movement is already decided, and its confirmation must not depend
        // on this download. Until it ends, the stock shown is the previous copy plus these operations.
        const done = result.synced + result.movementsSynced;
        if (done + result.rejected + result.movementsRejected > 0) void refreshStock().catch(() => undefined);
        if (done > 0) setSyncVersion((v) => v + 1);
      } catch {
        setLastFailure({
          kind: 'retry',
          code: 'local',
          message: 'Erreur du stockage local pendant la synchronisation. Nouvel essai automatique.',
        });
      } finally {
        setSyncing(false);
        await reloadLocal();
      }
    },
    [db, ownerId, refreshStock, reloadLocal, setLastFailure],
  );

  // Automatic triggers: start, connection back, foreground, regular tick.
  useEffect(() => {
    if (db && ownerId && online) void runSync(false).then(refreshStock);
  }, [db, ownerId, online, runSync, refreshStock]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && onlineRef.current) void runSync(false).then(refreshStock);
    });
    const timer = setInterval(() => {
      if (onlineRef.current && !engine.current?.isRunning()) void runSync(false);
    }, SYNC_TICK_MS);
    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, [runSync, refreshStock]);

  const saveAndSendSale = useCallback(
    async (cart: Cart): Promise<RecordResult> => {
      const invalid = validateCart(cart);
      if (invalid) return { ok: false, message: invalid };
      if (!db || !ownerId || !deviceId) {
        return { ok: false, message: dbError ?? 'Stockage local en cours d’ouverture. Réessayez dans un instant.' };
      }
      let saved: store.LocalSale;
      const save = () =>
        store.enqueueSale(db, {
          ownerId,
          deviceId,
          payload: buildSalePayload(cart, randomUUID(), new Date(), randomUUID),
          now: new Date(),
        });
      try {
        // 1. Saved on the device first (atomic): nothing is lost if the app closes now.
        //    Refused if the known stock is too low; online, the copy may be old (restocked
        //    from another device), so it is downloaded again before refusing.
        saved = await save().catch(async (error: unknown) => {
          if (!(error instanceof store.StockShortageError) || !onlineRef.current) throw error;
          await refreshStock();
          return save();
        });
      } catch (error) {
        return {
          ok: false,
          message:
            'La vente n’a pas pu être enregistrée sur cet appareil : rien n’a été enregistré. ' +
            // Our own validation messages are French; a storage engine error is not shown as such.
            (error instanceof store.LocalSaleError ? error.message : 'Réessayez.'),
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
    [db, ownerId, deviceId, dbError, refreshStock, reloadLocal, runSync],
  );

  // The same cart confirmed again while it is being recorded (double tap) is the same sale.
  const recording = useRef<{ cart: Cart; result: Promise<RecordResult> } | null>(null);
  const recordSale = useCallback(
    (cart: Cart): Promise<RecordResult> => {
      if (recording.current?.cart === cart) return recording.current.result;
      const result = saveAndSendSale(cart).finally(() => {
        if (recording.current?.result === result) recording.current = null;
      });
      recording.current = { cart, result };
      return result;
    },
    [saveAndSendSale],
  );

  const resendSale = useCallback(
    async (id: string): Promise<string | null> => {
      if (!db || !ownerId) return dbError ?? 'Stockage local en cours d’ouverture. Réessayez dans un instant.';
      await refreshStock();
      try {
        await store.requeueSale(db, ownerId, id);
      } catch (error) {
        return error instanceof store.LocalSaleError ? error.message : 'La vente n’a pas pu être renvoyée. Réessayez.';
      }
      await reloadLocal();
      if (onlineRef.current) await runSync(false);
      return null;
    },
    [db, ownerId, dbError, refreshStock, reloadLocal, runSync],
  );

  const recordMovement = useCallback(
    async (item: StockItem, values: MovementValues): Promise<MovementResult> => {
      if (!db || !ownerId || !deviceId) {
        return { ok: false, message: dbError ?? 'Stockage local en cours d’ouverture. Réessayez dans un instant.' };
      }
      let saved: stockStore.LocalMovement;
      try {
        saved = await stockStore.enqueueMovement(db, {
          id: randomUUID(),
          ownerId,
          deviceId,
          productId: item.productId,
          values,
          seen: { unit: item.unit, quantityMilli: item.quantityMilli },
          now: new Date(),
        });
      } catch (error) {
        await reloadLocal();
        const reason = error instanceof stockStore.LocalMovementError ? error.message : 'Réessayez.';
        return { ok: false, message: `Rien n’a été enregistré. ${reason}` };
      }
      await reloadLocal();
      if (onlineRef.current) {
        await runSync(false);
        let current = await stockStore.getLocalMovement(db, saved.id);
        // The run in progress may have started before this movement was saved: one more pass.
        if (current?.status === 'pending' && current.attempts === 0) {
          await runSync(false);
          current = await stockStore.getLocalMovement(db, saved.id);
        }
        saved = current ?? saved;
      }
      return { ok: true, state: saved.status, movement: saved };
    },
    [db, ownerId, deviceId, dbError, reloadLocal, runSync],
  );

  const dismissMovement = useCallback(
    async (id: string) => {
      if (!db) return;
      await stockStore.dismissMovement(db, id);
      await reloadLocal();
    },
    [db, reloadLocal],
  );

  const syncNow = useCallback(() => runSync(true), [runSync]);

  const saveCatalog = useCallback(
    async (catalog: { categories: Category[]; products: Product[] }) => {
      if (db && ownerId) await store.saveCatalog(db, ownerId, catalog, new Date());
    },
    [db, ownerId],
  );
  const loadCatalog = useCallback(async () => (db && ownerId ? store.loadCatalog(db, ownerId) : null), [db, ownerId]);

  // Only the signed-in owner's data (reloaded when the owner changes).
  const local = localData?.ownerId === ownerId ? localData : null;
  const visibleSales = useMemo(() => local?.sales ?? [], [local]);
  const localMovements = useMemo(() => local?.movements ?? [], [local]);
  const lastSyncAt = local?.lastSyncAt ?? null;
  const stock = useMemo<StockState>(
    () => ({ items: local?.stock?.items ?? [], updatedAt: local?.stock?.updatedAt ?? null, error: stockError }),
    [local, stockError],
  );
  const kv = useMemo(
    () => (db ? { get: (key: string) => store.getMeta(db, key), set: (key: string, value: string) => store.setMeta(db, key, value) } : null),
    [db],
  );
  const summary = useMemo(() => (visibleSales.length ? summarizeQueue(visibleSales) : EMPTY_SUMMARY), [visibleSales]);
  const movementSummary = useMemo(() => summarizeMovements(localMovements), [localMovements]);
  const authError = lastFailure?.kind === 'auth' ? lastFailure : null;
  const state = syncState({ online, syncing, summary: wholeQueue(summary, movementSummary), authError });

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
      stock,
      localMovements,
      movementSummary,
      refreshStock,
      recordMovement,
      dismissMovement,
      recordSale,
      resendSale,
      syncNow,
      saveCatalog,
      loadCatalog,
      kv,
    }),
    [db, dbError, online, syncing, state, summary, visibleSales, lastSyncAt, lastFailure, clockOffsetMs, syncVersion, stock, localMovements, movementSummary, refreshStock, recordMovement, dismissMovement, recordSale, resendSale, syncNow, saveCatalog, loadCatalog, kv],
  );

  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
}

async function readLocal(db: SqlDb, ownerId: string): Promise<LocalData> {
  const syncedSince = new Date(Date.now() - RECENT_SYNCED_MS);
  return {
    ownerId,
    sales: await store.listLocalSales(db, ownerId, { syncedSince }),
    movements: await stockStore.listLocalMovements(db, ownerId, syncedSince),
    stock: await stockStore.loadStock(db, ownerId),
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
