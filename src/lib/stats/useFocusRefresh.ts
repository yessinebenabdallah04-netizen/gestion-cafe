import { useFocusEffect } from 'expo-router';
import { useCallback, useRef } from 'react';

/**
 * Calls `refresh` when the screen comes back into view, but not on the first
 * focus (the data was just loaded): no duplicate request when the tab opens.
 */
export function useFocusRefresh(refresh: () => void) {
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) refresh();
      seen.current = true;
    }, [refresh]),
  );
}
