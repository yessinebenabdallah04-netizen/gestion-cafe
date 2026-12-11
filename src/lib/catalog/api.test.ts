/**
 * Checks what the catalog API sends to Supabase: integer millimes, no owner_id
 * (filled by the database from the session), and errors passed through.
 */
import { createCategory, createProduct, deleteCategory, deleteProduct, updateProduct } from './api';

type Call = { table: string; method: string; args: unknown[] };

const mockCalls: Call[] = [];
let mockResult: { data: unknown; error: unknown } = { data: null, error: null };

function mockBuilder(table: string) {
  const chain: Record<string, unknown> = {};
  for (const method of ['select', 'insert', 'update', 'delete', 'eq', 'order', 'single']) {
    chain[method] = (...args: unknown[]) => {
      mockCalls.push({ table, method, args });
      return chain;
    };
  }
  chain.then = (resolve: (value: unknown) => void) => resolve(mockResult);
  return chain;
}

jest.mock('@/lib/supabase', () => ({
  requireSupabase: () => ({ from: (table: string) => mockBuilder(table) }),
}));

beforeEach(() => {
  mockCalls.length = 0;
  mockResult = { data: null, error: null };
});

const payloadOf = (method: string) => mockCalls.find((c) => c.method === method)?.args[0] as Record<string, unknown>;

describe('catalog api', () => {
  it('creates a product with integer millimes and without owner_id', async () => {
    mockResult = { data: { id: 'p1' }, error: null };
    await createProduct({ name: 'Café direct', price_millimes: 1500, category_id: 'c1', is_active: true });
    const payload = payloadOf('insert');
    expect(mockCalls[0].table).toBe('products');
    expect(payload).toEqual({ name: 'Café direct', price_millimes: 1500, category_id: 'c1', is_active: true });
    expect(Number.isInteger(payload.price_millimes)).toBe(true);
    expect(payload).not.toHaveProperty('owner_id');
  });

  it('updates one product by id', async () => {
    mockResult = { data: { id: 'p1' }, error: null };
    await updateProduct('p1', { is_active: false });
    expect(payloadOf('update')).toEqual({ is_active: false });
    expect(mockCalls.find((c) => c.method === 'eq')?.args).toEqual(['id', 'p1']);
  });

  it('creates a category with its position and without owner_id', async () => {
    mockResult = { data: { id: 'c9' }, error: null };
    await createCategory({ name: 'Jus frais', sort_order: 7 });
    expect(mockCalls[0].table).toBe('categories');
    expect(payloadOf('insert')).toEqual({ name: 'Jus frais', sort_order: 7 });
  });

  it('passes database errors through (e.g. a sold product cannot be deleted)', async () => {
    mockResult = { data: null, error: { code: '23001', message: 'violates RESTRICT setting' } };
    await expect(deleteProduct('p1')).rejects.toEqual({ code: '23001', message: 'violates RESTRICT setting' });
  });

  it('reports a delete that matched no row as not found', async () => {
    mockResult = { data: [], error: null };
    await expect(deleteCategory('c1')).rejects.toMatchObject({ code: 'PGRST116' });
    mockResult = { data: [{ id: 'c1' }], error: null };
    await expect(deleteCategory('c1')).resolves.toBeUndefined();
  });
});
