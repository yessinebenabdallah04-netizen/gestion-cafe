import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';

import { useSyncVersion } from '@/lib/offline/OfflineProvider';

/**
 * Calls `refresh` when the screen comes back into view, but not on the first
 * focus (the data was just loaded): no duplicate request when the tab opens.
 * Also when sales made on this device reach the server (Phase 10), so history
 * and statistics include them.
 */
export function useFocusRefresh(refresh: () => void) {
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) refresh();
      seen.current = true;
    }, [refresh]),
  );

  const version = useSyncVersion();
  const lastVersion = useRef(version);
  useEffect(() => {
    if (version !== lastVersion.current) {
      lastVersion.current = version;
      refresh();
    }
  }, [version, refresh]);
}
