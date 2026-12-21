/**
 * Synchronisation of the sales and stock movements made on this device. One
 * run at a time; the queue is sent oldest first, one operation after the
 * other, each with the id it received when it was confirmed (record_sale and
 * record_stock_movement are idempotent on that id).
 *
 * A sale is marked "synced" only after the server returned it. A failure is
 * classified (classify.ts): temporary problems are retried later with a
 * growing delay, an expired session stops the run, and a refusal by the
 * server (closed day, invalid data…) is kept as "rejected" with its reason.
 */
import type { Millimes } from '@/lib/money';
import type { MovementPayload } from '@/lib/stock/api';

import { classifyFailure, retryDelayMs, SyncTimeoutError, type SyncFailure } from './classify';
import type { SqlDb } from './sqlDb';
import * as stockStore from './stockStore';
import * as store from './store';

export type ServerSale = {
  id: string;
  sale_number: number;
  business_date: string;
  total_millimes: Millimes;
  created_at?: string;
};

export type SyncDeps = {
  db: SqlDb;
  /** record_sale RPC (the existing server function). */
  recordSale: (payload: ReturnType<typeof store.payloadOf>) => Promise<ServerSale>;
  /** record_stock_movement RPC (Phase 14), idempotent on the movement id too. */
  recordMovement: (payload: MovementPayload) => Promise<{ id: string }>;
  now?: () => Date;
  /** Maximum wait for one sale before treating it as unknown and retrying later. */
  timeoutMs?: number;
};

export type SyncRunResult = {
  synced: number;
  rejected: number;
  /** Stock movements (sales are counted above). */
  movementsSynced: number;
  movementsRejected: number;
  retrying: number;
  /** The run stopped because the session expired. */
  authError: SyncFailure | null;
  /** The run stopped on a network problem (the rest of the queue waits). */
  networkError: SyncFailure | null;
  /** The server's clock minus the device's, measured on a sale sent right after it was made. */
  clockOffsetMs: number | null;
  /** Server total differing from the local total (should never happen; shown if it does). */
  mismatches: string[];
};

export function createSyncEngine(deps: SyncDeps) {
  const now = deps.now ?? (() => new Date());
  const timeoutMs = deps.timeoutMs ?? 20_000;
  let running: Promise<SyncRunResult> | null = null;

  function withTimeout<T>(promise: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new SyncTimeoutError()), timeoutMs);
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error: unknown) => {
          clearTimeout(timer);
          reject(error);
        },
      );
    });
  }

  const nextAttempt = (failure: SyncFailure, attempts: number) =>
    failure.kind === 'auth' ? null : new Date(now().getTime() + retryDelayMs(attempts + 1));

  /** Sends one sale. Returns the failure that must stop the run, or null to go on. */
  async function sendSale(sale: store.LocalSale, result: SyncRunResult): Promise<SyncFailure | null> {
    await store.markSyncing(deps.db, sale.id, now());
    const sentAt = now();
    try {
      const server = await withTimeout(deps.recordSale(store.payloadOf(sale)));
      if (server.id !== sale.id) throw new Error('Réponse du serveur inattendue');
      await store.markSynced(deps.db, sale.id, server, now());
      result.synced++;
      if (server.total_millimes !== sale.totalMillimes) result.mismatches.push(sale.id);
      // A sale sent within a minute of being made tells how far the device clock is from the server's.
      if (server.created_at && sentAt.getTime() - Date.parse(sale.createdAt) < 60_000) {
        result.clockOffsetMs = Date.parse(server.created_at) - sentAt.getTime();
      }
      return null;
    } catch (error) {
      const failure = classifyFailure(error);
      if (failure.kind === 'rejected') {
        await store.markRejected(deps.db, sale.id, failure);
        result.rejected++;
        return null; // the server checks each operation on its own: the next ones can go
      }
      await store.markRetry(deps.db, sale.id, failure, nextAttempt(failure, sale.attempts));
      return failure;
    }
  }

  /** Same rules for a stock movement. */
  async function sendMovement(m: stockStore.LocalMovement, result: SyncRunResult): Promise<SyncFailure | null> {
    await stockStore.markMovementSyncing(deps.db, m.id, now());
    try {
      const server = await withTimeout(deps.recordMovement(stockStore.movementPayload(m)));
      if (server.id !== m.id) throw new Error('Réponse du serveur inattendue');
      await stockStore.markMovementSynced(deps.db, m.id, now());
      result.movementsSynced++;
      return null;
    } catch (error) {
      const failure = classifyFailure(error, 'movement');
      const rejected = failure.kind === 'rejected';
      await stockStore.markMovementFailed(deps.db, m.id, failure, {
        rejected,
        nextAttemptAt: rejected ? null : nextAttempt(failure, m.attempts),
      });
      if (!rejected) return failure;
      result.movementsRejected++;
      return null;
    }
  }

  async function runOnce(ownerId: string, manual: boolean): Promise<SyncRunResult> {
    const result: SyncRunResult = {
      synced: 0,
      rejected: 0,
      movementsSynced: 0,
      movementsRejected: 0,
      retrying: 0,
      authError: null,
      networkError: null,
      clockOffsetMs: null,
      mismatches: [],
    };
    // Sales and stock movements go in the order they were made: an entry before the sale that needs it.
    const queue = [
      ...(await store.salesToSync(deps.db, ownerId)).map((sale) => ({ ...sale, send: () => sendSale(sale, result) })),
      ...(await stockStore.movementsToSync(deps.db, ownerId)).map((m) => ({ ...m, send: () => sendMovement(m, result) })),
    ].sort((a, b) => a.seq - b.seq);
    for (const operation of queue) {
      // Order is kept: an operation waiting for its retry delay holds back the ones after it.
      // A manual "Synchroniser maintenant" ignores the delays.
      if (!manual && operation.nextAttemptAt && Date.parse(operation.nextAttemptAt) > now().getTime()) break;
      const failure = await operation.send();
      if (failure) {
        result.retrying++;
        if (failure.kind === 'auth') result.authError = failure;
        else result.networkError = failure;
        break; // keep the order: the next operations wait for this one
      }
    }
    return result;
  }

  return {
    /** Sends the queue. A second call while running waits for the same run. */
    sync(ownerId: string, options: { manual?: boolean } = {}): Promise<SyncRunResult> {
      if (!running) {
        running = runOnce(ownerId, options.manual ?? false).finally(() => {
          running = null;
        });
      }
      return running;
    },
    isRunning: () => running !== null,
  };
}

export type SyncEngine = ReturnType<typeof createSyncEngine>;
