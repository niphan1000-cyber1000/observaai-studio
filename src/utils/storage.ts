import type { PersistedDemoState } from '../types/observability';
import {
  findForbiddenSecrets,
  getDefaultDemoState,
  parsePersistedDemoState,
} from './schemas';

export { getDefaultDemoState };

export const STORAGE_KEY = 'observaai_studio_demo_state_v1';

/**
 * Loads non-secret demo preferences and generated artifacts from localStorage
 * using strict Zod validation and safe partial recovery.
 * Never stores credentials, API keys, or tokens.
 */
export function loadDemoStateWithWarnings(): {
  state: PersistedDemoState;
  warnings: string[];
} {
  const defaults = getDefaultDemoState();
  if (typeof window === 'undefined' || !window.localStorage) {
    return { state: defaults, warnings: [] };
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { state: defaults, warnings: [] };
    const parsed: unknown = JSON.parse(raw);
    return parsePersistedDemoState(parsed);
  } catch {
    return {
      state: defaults,
      warnings: ['Stored localStorage payload was corrupted JSON; defaults restored.'],
    };
  }
}

export function loadDemoState(): PersistedDemoState {
  return loadDemoStateWithWarnings().state;
}

export function saveDemoState(state: PersistedDemoState): boolean {
  if (typeof window === 'undefined' || !window.localStorage) {
    return false;
  }
  if (findForbiddenSecrets(state).length > 0) {
    return false;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function clearDemoState(): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore storage errors in private/restricted browsers
  }
}
