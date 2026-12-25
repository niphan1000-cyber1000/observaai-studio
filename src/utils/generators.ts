import YAML from 'yaml';
import { validatePromQL } from './promqlEngine';
import type {
  AlertRuleConfig,
  GrafanaDashboardConfig,
  GrafanaValidationReport,
  Incident,
  PromQLGenerationResult,
  SimulationSnapshot,
  YamlValidationReport,
} from '../types/observability';

export const VALID_GRAFANA_UNITS = new Set([
  'percent',
  'percentunit',
  's',
  'ms',
  'short',
  'none',
  'bytes',
  'decbytes',
  'Bps',
  'Mbits',
  'reqps',
]);

export const VALID_GRAFANA_PANEL_TYPES = new Set([
  'timeseries',
  'stat',
  'gauge',
  'table',
  'barchart',
]);

export function buildGrafanaDashboardJson(config: GrafanaDashboardConfig): string {
  const enabledPanels = config.panels.filter((p) => p.enabled);
  let cursorX = 0;
  let cursorY = 0;
  let rowMaxH = 0;

  const panels = enabledPanels.map((panel, index) => {
    const w = Math.min(24, Math.max(4, panel.gridW));
    const h = Math.min(16, Math.max(4, panel.gridH));
    if (cursorX + w > 24) {
      cursorX = 0;
      cursorY += rowMaxH;
      rowMaxH = 0;
    }

    const gridPos = { x: cursorX, y: cursorY, w, h };
    cursorX += w;
    rowMaxH = Math.max(rowMaxH, h);

    const thresholds: Array<{ color: string; value: number | null }> = [
      { color: 'green', value: null },
    ];
    if (
      panel.thresholdWarning !== undefined &&
      panel.thresholdCritical !== undefined &&
      panel.thresholdWarning > panel.thresholdCritical
    ) {
      thresholds.push({ color: 'red', value: panel.thresholdCritical });
      thresholds.push({ color: 'orange', value: panel.thresholdWarning });
    } else {
      if (panel.thresholdWarning !== undefined) {
        thresholds.push({ color: 'orange', value: panel.thresholdWarning });
      }
      if (panel.thresholdCritical !== undefined) {
        thresholds.push({ color: 'red', value: panel.thresholdCritical });
      }
    }

    const normalizedUnit = panel.unit === 'Mbps' ? 'Mbits' : panel.unit;

    return {
      id: index + 1,
      type: panel.type,
      title: panel.title,
      description: panel.description,
      gridPos,
      datasource: {
        type: 'prometheus',
        uid: '${DS_PROMETHEUS}',
      },
      fieldConfig: {
        defaults: {
          unit: normalizedUnit,
          thresholds: {
            mode: 'absolute',
            steps: thresholds,
          },
        },
        overrides: [],
      },
      options:
        panel.type === 'timeseries'
          ? { legend: { displayMode: 'list', placement: 'bottom' }, tooltip: { mode: 'multi' } }
          : panel.type === 'stat'
          ? { reduceOptions: { calcs: ['lastNotNull'] }, colorMode: 'value', graphMode: 'area' }
          : panel.type === 'gauge'
          ? { reduceOptions: { calcs: ['lastNotNull'] }, showThresholdLabels: false, showThresholdMarkers: true }
          : {},
      targets: [
        {
          refId: 'A',
          datasource: {
            type: 'prometheus',
            uid: '${DS_PROMETHEUS}',
          },
          expr: panel.promql,
          legendFormat: panel.legendFormat || '{{instance}}',
          range: true,
        },
      ],
    };
  });

  const dashboard = {
    __inputs: [
      {
        name: 'DS_PROMETHEUS',
        label: config.datasourceName || 'Prometheus',
        description: 'Select your Prometheus datasource before importing',
        type: 'datasource',
        pluginId: 'prometheus',
        pluginName: 'Prometheus',
      },
    ],
    __requires: [
      { type: 'grafana', id: 'grafana', name: 'Grafana', version: '11.0.0' },
      { type: 'datasource', id: 'prometheus', name: 'Prometheus', version: '1.0.0' },
    ],
    annotations: {
      list: [
        {
          builtIn: 1,
          datasource: { type: 'grafana', uid: '-- Grafana --' },
          enable: true,
          hide: true,
          name: 'Annotations & Alerts',
          type: 'dashboard',
        },
      ],
    },
    description: config.description,
    editable: true,
    graphTooltip: 1,
    id: null,
    links: [],
    panels,
    refresh: config.refreshInterval,
    schemaVersion: 39,
    tags: config.tags,
    templating: {
      list: [
        {
          name: 'namespace',
          label: 'Namespace',
          type: 'query',
          datasource: { type: 'prometheus', uid: '${DS_PROMETHEUS}' },
          definition: 'label_values(kube_pod_info, namespace)',
          query: {
            query: 'label_values(kube_pod_info, namespace)',
            refId: 'StandardVariableQuery',
          },
          refresh: 1,
          includeAll: true,
          multi: false,
          current: { text: 'All', value: '$__all' },
        },
      ],
    },
    time: { from: config.timeFrom, to: 'now' },
    title: config.title,
    uid: config.uid || 'observaai-generated',
    version: 1,
  };

  return JSON.stringify(dashboard, null, 2);
}

/**
 * Validates Grafana schemaVersion 39 export structure, datasource references,
 * grid bounds, threshold ordering, units, and template variables.
 * Note: This is a local schema check — not a live Grafana API import test.
 */
export function validateGrafanaDashboardJson(jsonText: string): GrafanaValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  let parsed: Record<string, unknown>;

  try {
    parsed = JSON.parse(jsonText) as Record<string, unknown>;
  } catch (err) {
    return {
      valid: false,
      errors: [`Invalid JSON: ${err instanceof Error ? err.message : String(err)}`],
      warnings: [],
      panelCount: 0,
    };
  }

  if (parsed.schemaVersion !== 39) {
    errors.push(`Expected schemaVersion 39, received ${String(parsed.schemaVersion)}.`);
  }
  if (typeof parsed.title !== 'string' || !parsed.title.trim()) {
    errors.push('Dashboard title must be a non-empty string.');
  }
  if (typeof parsed.uid !== 'string' || !parsed.uid.trim()) {
    errors.push('Dashboard uid must be a non-empty string.');
  }

  const inputs = Array.isArray(parsed.__inputs) ? (parsed.__inputs as Array<Record<string, unknown>>) : [];
  const declaredDs = new Set(inputs.map((i) => `\${${String(i.name)}}`));
  if (!declaredDs.has('${DS_PROMETHEUS}')) {
    errors.push('Missing __inputs entry for DS_PROMETHEUS.');
  }

  const timeObj = parsed.time as Record<string, unknown> | undefined;
  if (!timeObj || typeof timeObj.from !== 'string' || typeof timeObj.to !== 'string') {
    errors.push('Dashboard time range must specify string from/to fields.');
  }

  const templating = parsed.templating as { list?: Array<Record<string, unknown>> } | undefined;
  const vars = Array.isArray(templating?.list) ? templating!.list : [];
  for (const v of vars) {
    const ds = v.datasource as Record<string, unknown> | undefined;
    if (!ds || !declaredDs.has(String(ds.uid))) {
      errors.push(`Template variable "${String(v.name)}" references an undeclared datasource.`);
    }
    if (v.type === 'query' && !v.query) {
      errors.push(`Query variable "${String(v.name)}" is missing query definition.`);
    }
  }

  const panels = Array.isArray(parsed.panels) ? (parsed.panels as Array<Record<string, unknown>>) : [];
  if (panels.length === 0) {
    warnings.push('Dashboard has 0 enabled panels.');
  }

  const seenIds = new Set<number>();
  for (const panel of panels) {
    const pid = panel.id;
    if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) {
      errors.push(`Panel "${String(panel.title)}" has invalid id "${String(pid)}".`);
    } else if (seenIds.has(pid)) {
      errors.push(`Duplicate panel id ${pid}.`);
    } else {
      seenIds.add(pid);
    }

    if (!VALID_GRAFANA_PANEL_TYPES.has(String(panel.type))) {
      errors.push(`Panel "${String(panel.title)}" uses unsupported type "${String(panel.type)}".`);
    }
    if (typeof panel.title !== 'string' || !panel.title.trim()) {
      errors.push(`Panel id ${String(pid)} is missing a title.`);
    }

    const ds = panel.datasource as Record<string, unknown> | undefined;
    if (!ds || ds.type !== 'prometheus' || !declaredDs.has(String(ds.uid))) {
      errors.push(`Panel "${String(panel.title)}" references an invalid or undeclared datasource.`);
    }

    const gp = panel.gridPos as Record<string, number> | undefined;
    if (!gp || gp.x < 0 || gp.y < 0 || gp.w <= 0 || gp.h <= 0 || gp.x + gp.w > 24) {
      errors.push(`Panel "${String(panel.title)}" has invalid gridPos bounds.`);
    }

    const fc = panel.fieldConfig as { defaults?: { unit?: string; thresholds?: { steps?: Array<{ value: number | null }> } } } | undefined;
    const unit = fc?.defaults?.unit;
    if (unit && !VALID_GRAFANA_UNITS.has(unit)) {
      warnings.push(`Panel "${String(panel.title)}" uses non-standard Grafana unit "${unit}".`);
    }
    const steps = fc?.defaults?.thresholds?.steps;
    if (Array.isArray(steps) && steps.length > 0) {
      if (steps[0].value !== null) {
        errors.push(`Panel "${String(panel.title)}" threshold base step must have value: null.`);
      }
      for (let i = 2; i < steps.length; i++) {
        const prev = steps[i - 1].value;
        const curr = steps[i].value;
        if (prev !== null && curr !== null && curr < prev) {
          errors.push(`Panel "${String(panel.title)}" threshold steps are not sorted ascending.`);
        }
      }
    }

    const targets = Array.isArray(panel.targets) ? (panel.targets as Array<Record<string, unknown>>) : [];
    if (targets.length === 0) {
      errors.push(`Panel "${String(panel.title)}" has no query targets.`);
    }
    for (const target of targets) {
      if (typeof target.expr !== 'string' || !target.expr.trim()) {
        errors.push(`Panel "${String(panel.title)}" target "${String(target.refId)}" has an empty PromQL expression.`);
      }
      const tds = target.datasource as Record<string, unknown> | undefined;
      if (!tds || !declaredDs.has(String(tds.uid))) {
        errors.push(`Panel "${String(panel.title)}" target "${String(target.refId)}" references an undeclared datasource.`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    panelCount: panels.length,
  };
}

export function validateAlertRule(rule: AlertRuleConfig): string[] {
  const errors: string[] = [];
  if (!rule.alert.trim()) {
    errors.push('Alert name is required.');
  } else if (!/^[A-Z][A-Za-z0-9_]*$/.test(rule.alert.trim())) {
    errors.push('Alert name should use PascalCase alphanumeric characters (e.g. HighCpuUsage).');
  }
  if (!rule.expr.trim()) {
    errors.push('PromQL expression is required.');
  } else {
    for (const d of validatePromQL(rule.expr).diagnostics) {
      if (d.level === 'error') errors.push(`PromQL: ${d.message}`);
    }
  }
  if (!/^\d+(s|m|h|d)$/.test(rule.forDuration.trim())) {
    errors.push('Duration "for" must look like 30s, 5m, or 1h.');
  }
  if (!rule.summary.trim()) {
    errors.push('Summary annotation is required.');
  }
  return errors;
}

/**
 * Serializes Prometheus alert rules using the `yaml` library so quotes, colons,
 * braces, Unicode text, and multiline annotations are preserved safely.
 */
export function buildPrometheusAlertYaml(
  rules: AlertRuleConfig[],
  groupName = 'observaai_generated_rules',
  interval = '30s'
): string {
  const doc = {
    groups: [
      {
        name: groupName.trim() || 'observaai_generated_rules',
        interval,
        rules: rules.map((rule) => {
          const annotations: Record<string, string> = {
            summary: rule.summary.replace(/\r\n/g, '\n').replace(/\r/g, '\n'),
          };
          if (rule.description.trim()) {
            annotations.description = rule.description.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
          }
          if (rule.runbookUrl.trim()) {
            annotations.runbook_url = rule.runbookUrl.trim();
          }

          return {
            alert: rule.alert.trim(),
            expr: rule.expr.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim(),
            for: rule.forDuration.trim(),
            labels: {
              severity: rule.severity,
              team: rule.team.trim() || 'sre',
            },
            annotations,
          };
        }),
      },
    ],
  };

  const body = YAML.stringify(doc, {
    lineWidth: 0,
    blockQuote: 'literal',
    defaultKeyType: 'PLAIN',
    indent: 2,
  });

  return [
    '# Generated by ObservaAI Studio (Client-side Demo Mode)',
    '# Validate with: promtool check rules prometheus-alerts.yml',
    body.trimEnd(),
    '',
  ].join('\n');
}

export function validatePrometheusAlertYaml(yamlText: string): YamlValidationReport {
  const errors: string[] = [];
  let parsed: unknown;
  try {
    parsed = YAML.parse(yamlText);
  } catch (err) {
    return {
      valid: false,
      errors: [`YAML parse error: ${err instanceof Error ? err.message : String(err)}`],
      groupCount: 0,
      ruleCount: 0,
    };
  }

  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as { groups?: unknown }).groups)) {
    return {
      valid: false,
      errors: ['YAML root must contain a "groups" array.'],
      groupCount: 0,
      ruleCount: 0,
    };
  }

  const groups = (parsed as { groups: Array<Record<string, unknown>> }).groups;
  let ruleCount = 0;

  for (const group of groups) {
    if (typeof group.name !== 'string' || !group.name.trim()) {
      errors.push('Every group must define a non-empty name.');
    }
    const rules = Array.isArray(group.rules) ? (group.rules as Array<Record<string, unknown>>) : null;
    if (!rules) {
      errors.push(`Group "${String(group.name)}" must contain a "rules" array.`);
      continue;
    }
    ruleCount += rules.length;
    for (const rule of rules) {
      if (typeof rule.alert !== 'string' || !rule.alert.trim()) {
        errors.push('Alert rule is missing "alert" name.');
      }
      if (typeof rule.expr !== 'string' || !rule.expr.trim()) {
        errors.push(`Alert rule "${String(rule.alert)}" is missing "expr".`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    groupCount: groups.length,
    ruleCount,
  };
}

export function buildIncidentMarkdownReport(
  incident: Incident,
  scenarioLabel: string
): string {
  const lines: string[] = [
    `# Incident Report: ${incident.id} — ${incident.title}`,
    '',
    '> **Simulated Analysis Notice**: Metrics, correlations, and hypotheses in this report were generated locally by ObservaAI Studio Demo Mode using mock telemetry.',
    '',
    `- **Severity**: ${incident.severity.toUpperCase()}`,
    `- **Status**: ${incident.status}`,
    `- **Service**: \`${incident.service}\``,
    `- **Simulation Scenario**: ${scenarioLabel}`,
    `- **Started**: ${incident.startedAt}`,
    `- **Duration**: ${incident.duration}`,
    '',
    '## Impact Summary',
    '',
    incident.impactSummary,
    '',
    '## Correlated Signals',
    '',
    '| Signal | Observed | Baseline | Delta |',
    '| --- | --- | --- | --- |',
    ...incident.correlatedSignals.map(
      (s) => `| ${s.label} | ${s.value} | ${s.baseline} | ${s.delta} |`
    ),
    '',
    '## Simulated Root Cause Hypothesis',
    '',
    incident.rootCauseHypothesis,
    '',
    '## Recommended Remediation Actions',
    '',
    ...incident.recommendedActions.map((a, i) => `${i + 1}. ${a}`),
    '',
    '## Verification PromQL Queries',
    '',
    ...incident.promqlChecks.map((q) => `\`\`\`promql\n${q}\n\`\`\``),
    '',
    '## Timeline',
    '',
    ...incident.timeline.map((t) => `- **${t.time} UTC** — *${t.actor}*: ${t.detail}`),
    '',
  ];

  return lines.join('\n');
}

export function buildPromqlPackMarkdown(queries: PromQLGenerationResult[]): string {
  const lines: string[] = [
    '# ObservaAI Studio — PromQL Query Pack',
    '',
    '> Generated client-side in Demo Mode. Verify metric and label names against your Prometheus schema before deploying.',
    '',
  ];

  for (const item of queries) {
    lines.push(`## ${item.title}`);
    lines.push(`- **Prompt**: ${item.prompt}`);
    lines.push(`- **Category**: ${item.category}`);
    lines.push(`- **Suggested Alert**: ${item.alertSuggestion}`);
    lines.push('');
    lines.push('```promql');
    lines.push(item.query);
    lines.push('```');
    lines.push('');
    lines.push(item.explanation);
    lines.push('');
  }

  return lines.join('\n');
}

export function generateAssistantReply(
  prompt: string,
  snapshot: SimulationSnapshot
): { content: string; promql?: string; references: string[] } {
  const lower = prompt.toLowerCase();
  const topCpuHost = [...snapshot.hosts].sort((a, b) => b.cpuPercent - a.cpuPercent)[0];
  const topMemHost = [...snapshot.hosts].sort((a, b) => b.memoryPercent - a.memoryPercent)[0];
  const unhealthyPods = snapshot.pods.filter((p) => p.phase !== 'Running');
  const criticalAlerts = snapshot.alerts.filter((a) => a.severity === 'critical');

  if (/(cpu|ซีพียู|load|overload|ช้า)/i.test(lower)) {
    return {
      content: `[Simulated AI Analysis — ${snapshot.scenario.toUpperCase()} mode]\n\nHighest CPU host right now is ${topCpuHost.hostname} at ${topCpuHost.cpuPercent.toFixed(1)}% (load avg ${topCpuHost.loadAvg1m} across ${topCpuHost.cpuCores} cores). Average cluster CPU is ${snapshot.summary.avgCpuPercent.toFixed(1)}%.\n\nRecommended check: isolate noisy batch pods or increase HPA minimum replicas before CPU crosses 85%.`,
      promql: '100 * (1 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m]))) > 80',
      references: [topCpuHost.hostname, 'Prometheus node_exporter'],
    };
  }

  if (/(mem|memory|ram|oom|leak|แรม|หน่วยความจำ)/i.test(lower)) {
    return {
      content: `[Simulated AI Analysis — ${snapshot.scenario.toUpperCase()} mode]\n\nHighest memory host is ${topMemHost.hostname} at ${topMemHost.memoryPercent.toFixed(1)}% of ${topMemHost.memoryTotalGb} GiB. Average fleet memory is ${snapshot.summary.avgMemoryPercent.toFixed(1)}%.\n\n${
        unhealthyPods.length > 0
          ? `Unhealthy pods observed: ${unhealthyPods.map((p) => `${p.name} (${p.phase}, ${p.restarts} restarts)`).join(', ')}.`
          : 'No pods are currently in CrashLoopBackOff.'
      }`,
      promql: 'sum by (namespace, pod) (container_memory_working_set_bytes) / 1024 / 1024',
      references: [topMemHost.hostname, ...unhealthyPods.map((p) => p.name)],
    };
  }

  if (/(alert|error|5xx|outage|latency|แจ้งเตือน|ล่ม|ปัญหา)/i.test(lower)) {
    return {
      content: `[Simulated AI Analysis — ${snapshot.scenario.toUpperCase()} mode]\n\nThere are ${snapshot.alerts.length} active simulated alerts (${criticalAlerts.length} critical). Current API error rate is ${snapshot.summary.errorRatePercent.toFixed(2)}% with p95 latency at ${snapshot.summary.p95LatencyMs}ms and p99 at ${snapshot.summary.p99LatencyMs}ms.\n\n${
        snapshot.alerts.length > 0
          ? snapshot.alerts.map((a) => `• ${a.name} (${a.severity}): ${a.target} = ${a.value}`).join('\n')
          : 'All alert rules are currently clear.'
      }`,
      promql: 'sum(rate(http_requests_total{status=~"5.."}[5m])) / sum(rate(http_requests_total[5m])) * 100',
      references: snapshot.alerts.map((a) => a.name),
    };
  }

  if (/(pod|k8s|kubernetes|node|คลัสเตอร์)/i.test(lower)) {
    return {
      content: `[Simulated AI Analysis — ${snapshot.scenario.toUpperCase()} mode]\n\nCluster reports ${snapshot.summary.runningPods}/${snapshot.summary.totalPods} Running pods across ${snapshot.nodes.length} nodes (${snapshot.summary.unhealthyPods} unhealthy).\n\n${
        unhealthyPods.length > 0
          ? `Attention needed on: ${unhealthyPods.map((p) => `${p.namespace}/${p.name} [${p.phase}]`).join(', ')}.`
          : 'All monitored pods are Running and passing readiness checks.'
      }`,
      promql: 'sum by (namespace, phase) (kube_pod_status_phase{phase=~"Running|Pending|Failed|Unknown"} == 1)',
      references: snapshot.nodes.map((n) => n.name),
    };
  }

  return {
    content: `[Simulated AI Analysis — Demo Mode]\n\nCurrent snapshot (${snapshot.scenario.replace('_', ' ')}): availability ${snapshot.summary.clusterAvailability}%, CPU ${snapshot.summary.avgCpuPercent.toFixed(1)}%, Memory ${snapshot.summary.avgMemoryPercent.toFixed(1)}%, Error rate ${snapshot.summary.errorRatePercent.toFixed(2)}%, and ${snapshot.summary.activeAlertsCount} active alerts.\n\nAsk about CPU spikes, memory leaks, Kubernetes pod health, HTTP 5xx alerts, or PromQL queries. (No live Gemini backend is configured on this static GitHub Pages demo.)`,
    references: ['Simulated Fleet Summary'],
  };
}
