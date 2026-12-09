// Nuovi account da approvare (solo per l'amministratore).
// Si ricontrolla all'apertura, ogni minuto mentre l'app è aperta e ogni volta che l'app
// torna in primo piano: così la campanella si accende poco dopo che qualcuno si registra.

import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchPendingProfiles } from './adminStore.js';

export const PENDING_POLL_MS = 60_000;

export function usePendingUsers(enabled) {
  const [pending, setPending] = useState([]);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    if (!enabled) { setPending([]); return; }
    try {
      const rows = await fetchPendingProfiles();
      if (alive.current) setPending(rows);
    } catch { /* senza rete: si tiene l'ultimo elenco noto */ }
  }, [enabled]);

  useEffect(() => {
    alive.current = true;
    refresh();
    if (!enabled) return () => { alive.current = false; };
    const timer = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, PENDING_POLL_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', refresh);
    return () => {
      alive.current = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', refresh);
    };
  }, [enabled, refresh]);

  return { pending, refresh };
}

// "2 nuovi account da approvare" / "Nuovo account da approvare"
export function pendingTitle(n) {
  return n === 1 ? 'Nuovo account da approvare' : `${n} nuovi account da approvare`;
}
