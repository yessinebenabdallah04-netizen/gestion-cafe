/**
 * Records a cart as a sale, at most once:
 * - a second submit while one is running is ignored;
 * - the sale id is generated on the device and is the idempotency key, so a
 *   retry after a network failure reuses it and the server never records the
 *   same sale twice (record_sale returns the existing sale);
 * - if the cart was changed after such a failure, the earlier attempt is looked
 *   up first, so it cannot silently become a second sale.
 * Offline queueing (sales kept on the phone until the network is back) is
 * Phase 10; for now the owner retries when the connection is back.
 *
 * No React or Supabase import: the dependencies are passed in, so the rules
 * can be tested with a fake server.
 */
import { isNetworkError } from '@/lib/errors';
import type { Sale } from '@/types/models';

import { buildSalePayload, cartKey, validateCart, type Cart, type SalePayload } from './cart';
import { chooseSaleId, previousSaleRecordedMessage, saleErrorMessage, type UncertainAttempt } from './messages';

export type CheckoutResult =
  | { ok: true; sale: Sale }
  | { ok: false; message: string }
  /** A second submit while a sale is being recorded: ignored. */
  | { ok: false; ignored: true };

export type CheckoutDeps = {
  recordSale: (payload: SalePayload) => Promise<Sale>;
  findSale: (saleId: string) => Promise<Sale | null>;
  newId: () => string;
  now?: () => Date;
};

export function createCheckout(deps: CheckoutDeps) {
  let busy = false;
  let uncertain: UncertainAttempt | null = null;

  async function submit(cart: Cart): Promise<CheckoutResult> {
    if (busy) return { ok: false, ignored: true };
    const invalid = validateCart(cart);
    if (invalid) return { ok: false, message: invalid };

    busy = true;
    try {
      const key = cartKey(cart);
      let decision = chooseSaleId(uncertain, key, deps.newId);
      if (decision.kind === 'checkPrevious') {
        const previous = await deps.findSale(decision.previousId);
        uncertain = null;
        if (previous) return { ok: false, message: previousSaleRecordedMessage(previous) };
        decision = { kind: 'use', saleId: deps.newId() };
      }
      const saleId = decision.saleId;
      try {
        const sale = await deps.recordSale(buildSalePayload(cart, saleId, deps.now?.() ?? new Date(), deps.newId));
        uncertain = null;
        return { ok: true, sale };
      } catch (error) {
        // Network failure: the server may have recorded it. Keep the id for the retry.
        uncertain = isNetworkError(error) ? { saleId, cartKey: key } : null;
        return { ok: false, message: saleErrorMessage(error, 'record') };
      }
    } catch (error) {
      return { ok: false, message: saleErrorMessage(error, 'load') };
    } finally {
      busy = false;
    }
  }

  return { submit, isBusy: () => busy };
}
