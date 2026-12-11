import { randomUUID } from 'expo-crypto';
import { useCallback, useState } from 'react';

import * as api from './api';
import type { Cart } from './cart';
import { createCheckout, type CheckoutResult } from './checkout';

export type { CheckoutResult } from './checkout';

/** React wrapper around createCheckout (see checkout.ts for the no-duplicate rules). */
export function useCheckout() {
  const [checkout] = useState(() =>
    createCheckout({ recordSale: api.recordSale, findSale: api.findSale, newId: randomUUID }),
  );
  const [submitting, setSubmitting] = useState(false);

  const submit = useCallback(
    async (cart: Cart): Promise<CheckoutResult> => {
      if (checkout.isBusy()) return { ok: false, ignored: true };
      setSubmitting(true);
      try {
        return await checkout.submit(cart);
      } finally {
        setSubmitting(false);
      }
    },
    [checkout],
  );

  return { submit, submitting };
}
