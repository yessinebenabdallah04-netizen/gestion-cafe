import { NO_CACHE_MESSAGE, resolveCatalog } from './catalogSource';
import { clockWarning, countLabel, frenchDates, summarizeQueue, syncState, SYNC_STATE_LABELS } from './status';
import type { LocalSale } from './store';

const sale = (status: LocalSale['status'], attempts = 0) => ({ status, attempts }) as LocalSale;
const summary = (sales: LocalSale[]) => summarizeQueue(sales);

describe('synchronisation state', () => {
  const none = summary([]);
  it('is "Synchronisé" when online with nothing waiting', () => {
    expect(syncState({ online: true, syncing: false, summary: none, authError: null })).toBe('synced');
    expect(SYNC_STATE_LABELS.synced).toBe('Synchronisé');
  });
  it('shows offline, syncing, pending and error states', () => {
    const waiting = summary([sale('pending', 1)]);
    expect(syncState({ online: false, syncing: false, summary: waiting, authError: null })).toBe('offline');
    expect(syncState({ online: true, syncing: true, summary: waiting, authError: null })).toBe('syncing');
    expect(syncState({ online: true, syncing: false, summary: waiting, authError: null })).toBe('pending');
    expect(syncState({ online: true, syncing: false, summary: summary([sale('pending', 5)]), authError: null })).toBe('error');
  });
  it('asks for action when a sale was refused or the session expired, even offline', () => {
    expect(syncState({ online: false, syncing: false, summary: summary([sale('rejected')]), authError: null })).toBe('attention');
    expect(
      syncState({
        online: true,
        syncing: false,
        summary: summary([sale('pending')]),
        authError: { kind: 'auth', code: 'PGRST303', message: '' },
      }),
    ).toBe('attention');
  });
  it('counts pending, refused and recently synced sales', () => {
    expect(summary([sale('pending', 2), sale('syncing', 3), sale('rejected'), sale('synced'), sale('synced')])).toEqual({
      pending: 2,
      rejected: 1,
      syncedRecently: 2,
      maxAttempts: 3,
    });
    expect(countLabel(1, 'pending')).toBe('1 vente en attente');
    expect(countLabel(3, 'rejected')).toBe('3 ventes à vérifier');
    expect(countLabel(2, 'synced')).toBe('2 ventes synchronisées');
  });
});

describe('messages', () => {
  it('shows French dates in server messages', () => {
    expect(frenchDates('La journée du 2026-12-10 est déjà clôturée')).toBe('La journée du 10/12/2026 est déjà clôturée');
  });
  it('warns only when the device clock is more than 5 minutes off', () => {
    expect(clockWarning(null)).toBeNull();
    expect(clockWarning(4 * 60_000)).toBeNull();
    expect(clockWarning(-7 * 60_000)).toContain('7 min d’avance');
    expect(clockWarning(10 * 60_000)).toContain('10 min de retard');
  });
});

describe('Vente catalog source', () => {
  const server = { categories: [{ id: 'c1' }], products: [{ id: 'p1' }] } as never;
  const cached = { categories: [{ id: 'c1' }], products: [{ id: 'old' }], updatedAt: '2026-12-10T08:00:00.000Z' } as never;

  it('uses the server when online and refreshes the copy on the device', async () => {
    const saveCache = jest.fn(async () => undefined);
    const r = await resolveCatalog({ online: true, fetchServer: async () => server, saveCache, loadCache: async () => cached });
    expect(r).toMatchObject({ ok: true, source: 'server', cacheError: false });
    expect(saveCache).toHaveBeenCalledWith(server);
  });

  it('still shows server products if the copy could not be saved', async () => {
    const r = await resolveCatalog({
      online: true,
      fetchServer: async () => server,
      saveCache: async () => {
        throw new Error('disk');
      },
      loadCache: async () => null,
    });
    expect(r).toMatchObject({ ok: true, source: 'server', cacheError: true });
  });

  it('uses the copy on the device when offline or when the server fails, without calling the server offline', async () => {
    const fetchServer = jest.fn(async () => server);
    const offline = await resolveCatalog({ online: false, fetchServer, saveCache: async () => undefined, loadCache: async () => cached });
    expect(offline).toMatchObject({ ok: true, source: 'cache', updatedAt: '2026-12-10T08:00:00.000Z' });
    expect(fetchServer).not.toHaveBeenCalled();
    const failing = await resolveCatalog({
      online: true,
      fetchServer: async () => {
        throw new TypeError('Failed to fetch');
      },
      saveCache: async () => undefined,
      loadCache: async () => cached,
    });
    expect(failing).toMatchObject({ ok: true, source: 'cache' });
  });

  it('never invents products: no copy on the device means a clear message', async () => {
    const r = await resolveCatalog({ online: false, fetchServer: async () => server, saveCache: async () => undefined, loadCache: async () => null });
    expect(r).toEqual({ ok: false, noCache: true, error: null });
    expect(NO_CACHE_MESSAGE).toContain('Connectez-vous à Internet une première fois');
  });
});
