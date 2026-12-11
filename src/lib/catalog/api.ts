/**
 * Supabase access for products and categories. Every query runs with the
 * signed-in owner's session: Row Level Security limits reads and writes to the
 * owner's rows, and owner_id is filled by the database (default auth.uid()),
 * never sent by the app.
 */
import { requireSupabase } from '@/lib/supabase';
import type { Category, Product } from '@/types/models';

import type { CategoryValues, ProductValues } from './validation';

const CATEGORY_COLUMNS = 'id, owner_id, name, sort_order, created_at, updated_at';
const PRODUCT_COLUMNS = 'id, owner_id, category_id, name, price_millimes, image_url, is_active, created_at, updated_at';

export type Catalog = { categories: Category[]; products: Product[] };

export async function fetchCatalog(): Promise<Catalog> {
  const db = requireSupabase();
  const [categories, products] = await Promise.all([
    db.from('categories').select(CATEGORY_COLUMNS).order('sort_order').order('name'),
    db.from('products').select(PRODUCT_COLUMNS).order('name'),
  ]);
  if (categories.error) throw categories.error;
  if (products.error) throw products.error;
  return { categories: categories.data as Category[], products: products.data as Product[] };
}

export async function createProduct(values: ProductValues): Promise<Product> {
  const { data, error } = await requireSupabase()
    .from('products')
    .insert({
      name: values.name,
      price_millimes: values.price_millimes,
      category_id: values.category_id,
      is_active: values.is_active,
    })
    .select(PRODUCT_COLUMNS)
    .single();
  if (error) throw error;
  return data as Product;
}

export async function updateProduct(id: string, values: Partial<ProductValues>): Promise<Product> {
  const { data, error } = await requireSupabase()
    .from('products')
    .update(values)
    .eq('id', id)
    .select(PRODUCT_COLUMNS)
    .single();
  if (error) throw error;
  return data as Product;
}

/** Refused by the database (foreign key) when the product appears in a sale. */
export async function deleteProduct(id: string): Promise<void> {
  const { data, error } = await requireSupabase().from('products').delete().eq('id', id).select('id');
  if (error) throw error;
  if (!data || data.length === 0) throw { code: 'PGRST116', message: 'not found' };
}

export async function createCategory(values: CategoryValues & { sort_order: number }): Promise<Category> {
  const { data, error } = await requireSupabase()
    .from('categories')
    .insert({ name: values.name, sort_order: values.sort_order })
    .select(CATEGORY_COLUMNS)
    .single();
  if (error) throw error;
  return data as Category;
}

export async function updateCategory(
  id: string,
  values: Partial<CategoryValues & { sort_order: number }>,
): Promise<Category> {
  const { data, error } = await requireSupabase()
    .from('categories')
    .update(values)
    .eq('id', id)
    .select(CATEGORY_COLUMNS)
    .single();
  if (error) throw error;
  return data as Category;
}

/** Refused by the database (foreign key) while products still use the category. */
export async function deleteCategory(id: string): Promise<void> {
  const { data, error } = await requireSupabase().from('categories').delete().eq('id', id).select('id');
  if (error) throw error;
  if (!data || data.length === 0) throw { code: 'PGRST116', message: 'not found' };
}
