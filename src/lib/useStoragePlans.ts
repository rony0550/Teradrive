import { useEffect, useState } from 'react';
import { db, doc, getDoc } from './db';
import { DEFAULT_STORAGE_PLANS, type StoragePlan } from './plans';

const CACHE_KEY = 'teradrive_plans_cache_v1';

let memoryPlans: StoragePlan[] = (() => {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as StoragePlan[];
      }
    }
  } catch {
    /* ignore cache read error */
  }
  return DEFAULT_STORAGE_PLANS;
})();

let didFetchOnce = false;
const listeners = new Set<(plans: StoragePlan[]) => void>();

export function publishStoragePlans(nextPlans: StoragePlan[]): void {
  if (!Array.isArray(nextPlans) || nextPlans.length === 0) return;
  memoryPlans = nextPlans;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(nextPlans));
  } catch {
    /* ignore cache write error */
  }
  for (const fn of listeners) {
    fn(memoryPlans);
  }
}

export async function refreshStoragePlans(): Promise<StoragePlan[]> {
  try {
    const resp = await fetch('/api/plans');
    if (resp.ok) {
      const data = (await resp.json()) as { plans?: StoragePlan[] };
      if (Array.isArray(data.plans) && data.plans.length > 0) {
        publishStoragePlans(data.plans);
        return memoryPlans;
      }
    }
  } catch {
    /* fall through to Firestore backup */
  }
  try {
    const snap = await getDoc(doc(db, 'publicConfig', 'pricing'));
    if (snap.exists()) {
      const rawJson = snap.data()?.plansJson;
      if (typeof rawJson === 'string') {
        const parsed = JSON.parse(rawJson) as unknown;
        if (Array.isArray(parsed) && parsed.length > 0) {
          publishStoragePlans(parsed as StoragePlan[]);
        }
      }
    }
  } catch {
    /* keep existing cached/default plans */
  }
  return memoryPlans;
}

export function useStoragePlans(): {
  plans: StoragePlan[];
  refreshPlans: () => Promise<StoragePlan[]>;
} {
  const [plans, setPlans] = useState<StoragePlan[]>(memoryPlans);

  useEffect(() => {
    listeners.add(setPlans);
    setPlans(memoryPlans);
    if (!didFetchOnce) {
      didFetchOnce = true;
      void refreshStoragePlans();
    }
    return () => {
      listeners.delete(setPlans);
    };
  }, []);

  return {
    plans,
    refreshPlans: refreshStoragePlans,
  };
}
