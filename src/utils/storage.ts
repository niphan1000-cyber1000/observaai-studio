import type {
  AlertRuleConfig,
  GrafanaDashboardConfig,
  PersistedDemoState,
  PromQLGenerationResult,
  SimulationScenario,
  TimeRange,
} from '../types/observability';
import { DEFAULT_ALERT_RULES, DEFAULT_DASHBOARD_CONFIG } from './defaults';

export const STORAGE_KEY = 'observaai_studio_demo_state_v1';

const VALID_SCENARIOS = new Set<SimulationScenario>([
  'normal',
  'cpu_spike',
  'memory_leak',
  'api_outage',
]);

const VALID_TIME_RANGES = new Set<TimeRange>(['15m', '1h', '6h', '24h']);

export function getDefaultDemoState(): PersistedDemoState {
  return {
    version: 1,
    scenario: 'normal',
    timeRange: '1h',
    savedQueries: [],
    dashboardConfig: DEFAULT_DASHBOARD_CONFIG,
    alertRules: DEFAULT_ALERT_RULES,
    completedIncidentActions: {},
  };
}

/**
 * Loads non-secret demo preferences and generated artifacts from localStorage.
 * Never stores credentials, API keys, or tokens.
 */
export function loadDemoState(): PersistedDemoState {
  const defaults = getDefaultDemoState();
  if (typeof window === 'undefined' || !window.localStorage) {
    return defaults;
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PersistedDemoState>;
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) {
      return defaults;
    }

    const scenario =
      parsed.scenario && VALID_SCENARIOS.has(parsed.scenario)
        ? parsed.scenario
        : defaults.scenario;

    const timeRange =
      parsed.timeRange && VALID_TIME_RANGES.has(parsed.timeRange)
        ? parsed.timeRange
        : defaults.timeRange;

    const savedQueries = Array.isArray(parsed.savedQueries)
      ? (parsed.savedQueries.filter(
          (q): q is PromQLGenerationResult =>
            Boolean(q && typeof q === 'object' && typeof q.query === 'string' && typeof q.title === 'string')
        ))
      : defaults.savedQueries;

    const dashboardConfig: GrafanaDashboardConfig =
      parsed.dashboardConfig &&
      typeof parsed.dashboardConfig === 'object' &&
      Array.isArray(parsed.dashboardConfig.panels)
        ? {
            ...DEFAULT_DASHBOARD_CONFIG,
            ...parsed.dashboardConfig,
            panels: parsed.dashboardConfig.panels,
          }
        : defaults.dashboardConfig;

    const alertRules: AlertRuleConfig[] = Array.isArray(parsed.alertRules)
      ? parsed.alertRules.filter(
          (r): r is AlertRuleConfig =>
            Boolean(r && typeof r === 'object' && typeof r.alert === 'string' && typeof r.expr === 'string')
        )
      : defaults.alertRules;

    const completedIncidentActions =
      parsed.completedIncidentActions &&
      typeof parsed.completedIncidentActions === 'object' &&
      !Array.isArray(parsed.completedIncidentActions)
        ? parsed.completedIncidentActions
        : {};

    return {
      version: 1,
      scenario,
      timeRange,
      savedQueries,
      dashboardConfig,
      alertRules,
      completedIncidentActions,
    };
  } catch {
    return defaults;
  }
}

export function saveDemoState(state: PersistedDemoState): boolean {
  if (typeof window === 'undefined' || !window.localStorage) {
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
