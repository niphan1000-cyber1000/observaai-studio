import { z } from 'zod';
import type { PersistedDemoState } from '../types/observability';
import { DEFAULT_ALERT_RULES, DEFAULT_DASHBOARD_CONFIG } from './defaults';

export const MAX_IMPORT_BYTES = 512 * 1024; // 512 KiB safety cap

const FORBIDDEN_SECRET_KEY_RE =
  /(?:api[_-]?key|secret|password|passwd|credential|authorization|bearer|private[_-]?key|access[_-]?key|refresh[_-]?token|auth[_-]?token|session[_-]?token|gemini[_-]?key|grafana[_-]?token|prometheus[_-]?token|cookie)/i;

const SECRET_VALUE_RE =
  /(?:AIza[0-9A-Za-z_-]{20,}|\bsk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,}|glsa_[A-Za-z0-9_]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;

export const SimulationScenarioSchema = z.enum([
  'normal',
  'cpu_spike',
  'memory_leak',
  'api_outage',
]);

export const TimeRangeSchema = z.enum(['15m', '1h', '6h', '24h']);

export const SeverityLevelSchema = z.enum(['critical', 'warning', 'info']);

export const PromQLIntentSchema = z.enum([
  'visualization',
  'alert_threshold',
  'metric_discovery',
]);

export const PromQLDiagnosticSchema = z
  .object({
    level: z.enum(['error', 'warning', 'info']),
    message: z.string().max(1000),
  })
  .strict();

export const PromQLValidationSchema = z
  .object({
    valid: z.boolean(),
    validationScope: z.literal('basic_client_side'),
    authoritative: z.literal(false),
    diagnostics: z.array(PromQLDiagnosticSchema).max(50),
    metricsDetected: z.array(z.string().max(200)).max(100),
    functionsUsed: z.array(z.string().max(100)).max(100),
  })
  .strict();

export const ParsedThresholdSchema = z
  .object({
    status: z.enum(['parsed', 'missing', 'invalid']),
    value: z.number().finite().optional(),
    displayValue: z.string().max(120).optional(),
    unit: z.enum(['percent', 'bytes', 'seconds', 'mbps', 'count', 'none']).optional(),
    rawUnit: z.string().max(40).optional(),
    operator: z.enum(['>', '>=', '<', '<=', '==']).optional(),
    reason: z.string().max(500).optional(),
  })
  .strict();

export const PromQLGenerationResultSchema = z
  .object({
    supported: z.literal(true),
    intent: PromQLIntentSchema.default('alert_threshold'),
    id: z.string().min(1).max(160),
    prompt: z.string().max(1000),
    title: z.string().min(1).max(200),
    category: z.string().max(100),
    query: z.string().min(1).max(4000),
    explanation: z.string().max(2000),
    recommendedUnit: z.string().max(40),
    alertSuggestion: z.string().max(500),
    parsedThreshold: ParsedThresholdSchema.optional(),
    validation: PromQLValidationSchema,
    createdAt: z.string().max(64),
  })
  .strict();

export const GrafanaPanelTypeSchema = z.enum([
  'timeseries',
  'stat',
  'gauge',
  'table',
  'barchart',
]);

export const GrafanaPanelConfigSchema = z
  .object({
    id: z.string().min(1).max(120),
    title: z.string().min(1).max(200),
    type: GrafanaPanelTypeSchema,
    promql: z.string().min(1).max(4000),
    legendFormat: z.string().max(200),
    unit: z.string().min(1).max(40),
    gridW: z.number().int().min(4).max(24),
    gridH: z.number().int().min(4).max(16),
    description: z.string().max(1000),
    thresholdWarning: z.number().finite().optional(),
    thresholdCritical: z.number().finite().optional(),
    enabled: z.boolean(),
  })
  .strict();

export const GrafanaDashboardConfigSchema = z
  .object({
    title: z.string().min(1).max(200),
    uid: z.string().min(1).max(120),
    description: z.string().max(1000),
    datasourceName: z.string().min(1).max(100),
    refreshInterval: z.string().min(1).max(20),
    timeFrom: z.string().min(1).max(40),
    tags: z.array(z.string().min(1).max(60)).max(20),
    panels: z.array(GrafanaPanelConfigSchema).max(50),
  })
  .strict();

export const AlertRuleConfigSchema = z
  .object({
    id: z.string().min(1).max(120),
    alert: z.string().min(1).max(200),
    expr: z.string().min(1).max(4000),
    forDuration: z.string().min(1).max(40),
    severity: SeverityLevelSchema,
    team: z.string().min(1).max(100),
    summary: z.string().max(500),
    description: z.string().max(2000),
    runbookUrl: z.string().max(500),
  })
  .strict();

export const PersistedDemoStateSchema = z
  .object({
    version: z.literal(1),
    scenario: SimulationScenarioSchema,
    timeRange: TimeRangeSchema,
    savedQueries: z.array(PromQLGenerationResultSchema).max(100),
    dashboardConfig: GrafanaDashboardConfigSchema,
    alertRules: z.array(AlertRuleConfigSchema).max(100),
    completedIncidentActions: z.record(z.string().max(120), z.boolean()),
  })
  .strict();

export const ProjectConfigExportSchema = z
  .object({
    app: z.literal('observaai-studio'),
    schemaVersion: z.literal(1),
    exportedAt: z.string().min(1).max(64),
    containsSecrets: z.literal(false),
    state: PersistedDemoStateSchema,
  })
  .strict();

/**
 * Recursively checks an unknown JSON value for secret-like key names or credential patterns.
 */
export function findForbiddenSecrets(value: unknown, path = '$'): string[] {
  const hits: string[] = [];
  if (typeof value === 'string') {
    if (SECRET_VALUE_RE.test(value)) {
      hits.push(`Potential credential pattern detected at ${path}.`);
    }
    return hits;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => {
      hits.push(...findForbiddenSecrets(item, `${path}[${idx}]`));
    });
    return hits;
  }
  if (value && typeof value === 'object') {
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (path === '$' && key === 'containsSecrets' && val === false) {
        continue;
      }
      if (FORBIDDEN_SECRET_KEY_RE.test(key)) {
        hits.push(`Forbidden secret/credential key "${key}" detected at ${path}.${key}.`);
      }
      hits.push(...findForbiddenSecrets(val, `${path}.${key}`));
    }
  }
  return hits;
}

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

/** Recovers the dashboard field by field so one blank input never discards custom panels. */
function recoverDashboardConfig(raw: unknown, warnings: string[]): PersistedDemoState['dashboardConfig'] {
  if (raw === undefined) return DEFAULT_DASHBOARD_CONFIG;
  const full = GrafanaDashboardConfigSchema.safeParse(raw);
  if (full.success) return full.data;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    warnings.push('Invalid dashboardConfig recovered to defaults.');
    return DEFAULT_DASHBOARD_CONFIG;
  }

  const source = raw as Record<string, unknown>;
  const result: Record<string, unknown> = { ...DEFAULT_DASHBOARD_CONFIG };
  for (const [key, schema] of Object.entries(GrafanaDashboardConfigSchema.shape)) {
    if (key === 'panels') continue;
    const field = schema.safeParse(source[key]);
    if (field.success) result[key] = field.data;
    else warnings.push(`Invalid dashboard ${key} recovered to default.`);
  }
  if (Array.isArray(source.panels)) {
    const panels = source.panels
      .map((p) => GrafanaPanelConfigSchema.safeParse(p))
      .flatMap((r) => (r.success ? [r.data] : []));
    if (panels.length !== source.panels.length) warnings.push('Dropped one or more malformed panels.');
    result.panels = panels.slice(0, 50);
  } else {
    warnings.push('Invalid dashboard panels recovered to defaults.');
  }
  return result as unknown as PersistedDemoState['dashboardConfig'];
}

/**
 * Safely parses localStorage demo state with strict Zod validation.
 * Recovers valid slices from partial/corrupted payloads and returns warnings.
 */
export function parsePersistedDemoState(raw: unknown): {
  state: PersistedDemoState;
  warnings: string[];
} {
  const defaults = getDefaultDemoState();
  const warnings: string[] = [];

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    warnings.push('Stored demo state is not an object; defaults restored.');
    return { state: defaults, warnings };
  }

  const secretHits = findForbiddenSecrets(raw);
  if (secretHits.length > 0) {
    warnings.push('Stored demo state contained forbidden secret-like fields and was reset to defaults.');
    return { state: defaults, warnings };
  }

  const strictFull = PersistedDemoStateSchema.safeParse(raw);
  if (strictFull.success) {
    return { state: strictFull.data, warnings: [] };
  }

  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1) {
    warnings.push(`Unsupported demo state version "${String(obj.version)}"; defaults restored.`);
    return { state: defaults, warnings };
  }

  const scenario = SimulationScenarioSchema.safeParse(obj.scenario);
  if (!scenario.success) warnings.push('Invalid scenario recovered to default.');

  const timeRange = TimeRangeSchema.safeParse(obj.timeRange);
  if (!timeRange.success) warnings.push('Invalid timeRange recovered to default.');

  let savedQueries = defaults.savedQueries;
  if (Array.isArray(obj.savedQueries)) {
    const validQueries = obj.savedQueries
      .map((item) => PromQLGenerationResultSchema.safeParse(item))
      .filter((r): r is { success: true; data: z.infer<typeof PromQLGenerationResultSchema> } => r.success)
      .map((r) => r.data);
    if (validQueries.length !== obj.savedQueries.length) {
      warnings.push('Dropped one or more malformed saved queries.');
    }
    savedQueries = validQueries;
  } else if (obj.savedQueries !== undefined) {
    warnings.push('Invalid savedQueries recovered to empty list.');
  }

  const dashboardConfig = recoverDashboardConfig(obj.dashboardConfig, warnings);

  let alertRules = defaults.alertRules;
  if (Array.isArray(obj.alertRules)) {
    const validRules = obj.alertRules
      .map((item) => AlertRuleConfigSchema.safeParse(item))
      .filter((r): r is { success: true; data: z.infer<typeof AlertRuleConfigSchema> } => r.success)
      .map((r) => r.data);
    if (validRules.length !== obj.alertRules.length) {
      warnings.push('Dropped one or more malformed alert rules.');
    }
    alertRules = validRules;
  } else if (obj.alertRules !== undefined) {
    warnings.push('Invalid alertRules recovered to defaults.');
  }

  const actionsParsed = z
    .record(z.string().max(120), z.boolean())
    .safeParse(obj.completedIncidentActions);
  if (!actionsParsed.success && obj.completedIncidentActions !== undefined) {
    warnings.push('Invalid completedIncidentActions recovered to empty map.');
  }

  return {
    state: {
      version: 1,
      scenario: scenario.success ? scenario.data : defaults.scenario,
      timeRange: timeRange.success ? timeRange.data : defaults.timeRange,
      savedQueries,
      dashboardConfig,
      alertRules,
      completedIncidentActions: actionsParsed.success ? actionsParsed.data : {},
    },
    warnings,
  };
}

export function buildProjectExportJson(state: PersistedDemoState): string {
  const payload = {
    app: 'observaai-studio' as const,
    schemaVersion: 1 as const,
    exportedAt: new Date().toISOString(),
    containsSecrets: false as const,
    state: PersistedDemoStateSchema.parse(state),
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Strictly validates an imported project configuration JSON string before applying it.
 * Rejects malformed JSON, oversized payloads, secret-like keys/values, and schema violations.
 */
export function validateAndParseProjectImport(jsonText: string): {
  valid: boolean;
  state?: PersistedDemoState;
  errors: string[];
} {
  if (typeof jsonText !== 'string' || !jsonText.trim()) {
    return { valid: false, errors: ['Import file is empty.'] };
  }

  if (jsonText.length > MAX_IMPORT_BYTES) {
    return {
      valid: false,
      errors: [`Import file exceeds maximum allowed size (${MAX_IMPORT_BYTES / 1024} KiB).`],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    return {
      valid: false,
      errors: [`Invalid JSON syntax: ${err instanceof Error ? err.message : String(err)}`],
    };
  }

  const secretHits = findForbiddenSecrets(parsed);
  if (secretHits.length > 0) {
    return { valid: false, errors: secretHits };
  }

  const envelope = ProjectConfigExportSchema.safeParse(parsed);
  if (!envelope.success) {
    const errors = envelope.error.issues.map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join('.') : 'root';
      return `${path}: ${issue.message}`;
    });
    return { valid: false, errors };
  }

  return {
    valid: true,
    state: envelope.data.state,
    errors: [],
  };
}
