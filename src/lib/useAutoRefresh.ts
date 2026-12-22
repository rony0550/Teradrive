import { useEffect, useRef } from 'react';

// Re-runs `callback` on a fixed interval so admin panels keep showing fresh
// server data without a manual Refresh click. Pauses while the browser tab is
// hidden to avoid pointless network traffic and server load.
export function useAutoRefresh(callback: () => void, intervalMs = 30_000): void {
  const cbRef = useRef(callback);
  cbRef.current = callback;

  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') cbRef.current();
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
}
