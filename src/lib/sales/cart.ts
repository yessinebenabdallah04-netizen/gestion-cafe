/**
 * Cart of the sale being prepared. Pure functions (no Supabase import), so the
 * rules are easy to test. Money is always integer millimes: line subtotals and
 * the total use lineTotal / sumMillimes, which refuse non-integers.
 *
 * The same limits are enforced by the database (record_sale, migration
 * 20261211150000_sales_rules.sql).
 */
import { lineTotal, sumMillimes, type Millimes } from '@/lib/money';
import type { Product } from '@/types/models';

export const MAX_QUANTITY = 999;
export const MAX_LINES = 50;

export type CartLine = {
  productId: string;
  /** Product name and price at the moment they were put in the cart (refreshed from the catalog). */
  name: string;
  unitPriceMillimes: Millimes;
  quantity: number;
};

export type Cart = readonly CartLine[];

type SellableProduct = Pick<Product, 'id' | 'name' | 'price_millimes'>;

export const EMPTY_CART: Cart = [];

export const CART_MESSAGES = {
  empty: 'Ajoutez au moins un produit à la vente.',
  tooManyLines: `Une vente ne peut pas dépasser ${MAX_LINES} produits différents.`,
  maxQuantity: `Quantité maximale : ${MAX_QUANTITY} par produit.`,
  invalidQuantity: `Quantité invalide (1 à ${MAX_QUANTITY}).`,
} as const;

/** Adds one unit of a product (a new line, or +1 on the existing line). */
export function addProduct(cart: Cart, product: SellableProduct): { cart: Cart; error: string | null } {
  const existing = cart.find((line) => line.productId === product.id);
  if (existing) {
    if (existing.quantity >= MAX_QUANTITY) return { cart, error: CART_MESSAGES.maxQuantity };
    return { cart: setQuantity(cart, product.id, existing.quantity + 1), error: null };
  }
  if (cart.length >= MAX_LINES) return { cart, error: CART_MESSAGES.tooManyLines };
  return {
    cart: [
      ...cart,
      { productId: product.id, name: product.name, unitPriceMillimes: product.price_millimes, quantity: 1 },
    ],
    error: null,
  };
}

/** Sets a line's quantity; 0 or less removes the line, above the maximum is capped. */
export function setQuantity(cart: Cart, productId: string, quantity: number): Cart {
  if (!Number.isInteger(quantity)) return cart;
  if (quantity <= 0) return removeLine(cart, productId);
  const capped = Math.min(quantity, MAX_QUANTITY);
  return cart.map((line) => (line.productId === productId ? { ...line, quantity: capped } : line));
}

export function removeLine(cart: Cart, productId: string): Cart {
  return cart.filter((line) => line.productId !== productId);
}

/** Parses a typed quantity: whole number from 1 to 999, otherwise null. */
export function parseQuantity(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,3}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= 1 && value <= MAX_QUANTITY ? value : null;
}

export function cartLineSubtotal(line: CartLine): Millimes {
  return lineTotal(line.quantity, line.unitPriceMillimes);
}

export function cartTotal(cart: Cart): Millimes {
  return sumMillimes(cart.map(cartLineSubtotal));
}

/** Number of units (sum of quantities). */
export function cartItemCount(cart: Cart): number {
  return cart.reduce((count, line) => count + line.quantity, 0);
}

export function quantityInCart(cart: Cart, productId: string): number {
  return cart.find((line) => line.productId === productId)?.quantity ?? 0;
}

/** Identifies the cart content; two carts with the same key describe the same sale. */
export function cartKey(cart: Cart): string {
  return cart
    .map((line) => `${line.productId}:${line.quantity}:${line.unitPriceMillimes}`)
    .sort()
    .join('|');
}

/** Checks the cart before recording; returns a French message or null. */
export function validateCart(cart: Cart): string | null {
  if (cart.length === 0) return CART_MESSAGES.empty;
  if (cart.length > MAX_LINES) return CART_MESSAGES.tooManyLines;
  for (const line of cart) {
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > MAX_QUANTITY) {
      return CART_MESSAGES.invalidQuantity;
    }
    if (!Number.isInteger(line.unitPriceMillimes) || line.unitPriceMillimes <= 0) {
      return 'Prix invalide pour « ' + line.name + ' ».';
    }
  }
  return null;
}

/**
 * Keeps the cart in line with the latest catalog: current name and price for
 * each product, and lines of products that were deleted or deactivated are
 * dropped (their names are returned so the screen can say so).
 */
export function syncCartWithProducts(
  cart: Cart,
  products: readonly Pick<Product, 'id' | 'name' | 'price_millimes' | 'is_active'>[],
): { cart: Cart; removed: string[] } {
  const byId = new Map(products.map((p) => [p.id, p]));
  const removed: string[] = [];
  const next: CartLine[] = [];
  for (const line of cart) {
    const product = byId.get(line.productId);
    if (!product || !product.is_active) {
      removed.push(line.name);
      continue;
    }
    next.push(
      product.name === line.name && product.price_millimes === line.unitPriceMillimes
        ? line
        : { ...line, name: product.name, unitPriceMillimes: product.price_millimes },
    );
  }
  const unchanged = removed.length === 0 && next.every((line, i) => line === cart[i]);
  return { cart: unchanged ? cart : next, removed };
}

/** Payload of the record_sale database function. */
export type SalePayload = {
  id: string;
  sold_at: string;
  items: {
    id: string;
    product_id: string;
    product_name: string;
    unit_price_millimes: Millimes;
    quantity: number;
  }[];
};

/**
 * Builds the record_sale payload. The sale id is generated on the device and
 * is the idempotency key: sending the same payload twice records one sale.
 * Name and price are copied into each line (snapshots), so later product edits
 * never change a recorded sale.
 */
export function buildSalePayload(cart: Cart, saleId: string, soldAt: Date, newId: () => string): SalePayload {
  return {
    id: saleId,
    sold_at: soldAt.toISOString(),
    items: cart.map((line) => ({
      id: newId(),
      product_id: line.productId,
      product_name: line.name,
      unit_price_millimes: line.unitPriceMillimes,
      quantity: line.quantity,
    })),
  };
}
