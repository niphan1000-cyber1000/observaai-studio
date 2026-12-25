import test from 'node:test';
import assert from 'node:assert/strict';
import YAML from 'yaml';
import { generateSimulationSnapshot } from './simulation';
import {
  SUPPORTED_QUERY_CATEGORIES,
  classifyPromQLIntent,
  generatePromQLFromPrompt,
  parseLatencyThresholdSeconds,
  validatePromQL,
} from './promqlEngine';
import {
  buildGrafanaDashboardJson,
  buildIncidentMarkdownReport,
  buildPrometheusAlertYaml,
  generateAssistantReply,
  validateAlertRule,
  validateGrafanaDashboardJson,
  validatePrometheusAlertYaml,
} from './generators';
import { DEFAULT_ALERT_RULES, DEFAULT_DASHBOARD_CONFIG, DEFAULT_GRAFANA_PANELS } from './defaults';
import {
  clearDemoState,
  getDefaultDemoState,
  loadDemoState,
  loadDemoStateWithWarnings,
  saveDemoState,
  STORAGE_KEY,
} from './storage';
import {
  buildProjectExportJson,
  parsePersistedDemoState,
  validateAndParseProjectImport,
} from './schemas';

test('simulation scenarios reflect realistic metric deltas', () => {
  const normal = generateSimulationSnapshot('normal', '1h', 0);
  const cpuSpike = generateSimulationSnapshot('cpu_spike', '1h', 0);
  const memoryLeak = generateSimulationSnapshot('memory_leak', '1h', 0);
  const apiOutage = generateSimulationSnapshot('api_outage', '1h', 0);

  assert.ok(cpuSpike.summary.avgCpuPercent > normal.summary.avgCpuPercent + 15);
  assert.ok(cpuSpike.summary.criticalAlertsCount >= 1);
  assert.ok(memoryLeak.summary.avgMemoryPercent > normal.summary.avgMemoryPercent + 10);
  assert.ok(memoryLeak.summary.unhealthyPods >= 1);
  assert.ok(apiOutage.summary.errorRatePercent > normal.summary.errorRatePercent + 5);
  assert.ok(apiOutage.summary.p99LatencyMs > normal.summary.p99LatencyMs + 500);
  assert.equal(normal.overviewSeries.length, 24);
  assert.equal(generateSimulationSnapshot('normal', '15m', 0).overviewSeries.length, 16);
});

test('latency threshold parsing distinguishes ms and s explicitly without heuristics', () => {
  const ms20 = parseLatencyThresholdSeconds('API p99 latency above 20ms');
  assert.equal(ms20.seconds, '0.02');
  assert.equal(ms20.display, '20ms (0.02s)');

  const ms500 = parseLatencyThresholdSeconds('API p95 latency above 500ms');
  assert.equal(ms500.seconds, '0.5');
  assert.equal(ms500.display, '500ms (0.5s)');

  const s1 = parseLatencyThresholdSeconds('API p99 latency above 1s');
  assert.equal(s1.seconds, '1');
  assert.equal(s1.display, '1s');

  const s2 = parseLatencyThresholdSeconds('API p99 latency above 2s');
  assert.equal(s2.seconds, '2');
  assert.equal(s2.display, '2s');

  const fallback = parseLatencyThresholdSeconds('API latency is slow');
  assert.equal(fallback.seconds, '0.5');

  const gen20 = generatePromQLFromPrompt('API p99 latency above 20ms');
  assert.equal(gen20.supported, true);
  if (gen20.supported) {
    assert.equal(gen20.intent, 'alert_threshold');
    assert.match(gen20.query, /> 0\.02$/);
  }

  const gen500 = generatePromQLFromPrompt('API p95 latency above 500ms');
  assert.equal(gen500.supported, true);
  if (gen500.supported) assert.match(gen500.query, /> 0\.5$/);

  const gen1s = generatePromQLFromPrompt('API p99 latency above 1s in 10m');
  assert.equal(gen1s.supported, true);
  if (gen1s.supported) {
    assert.match(gen1s.query, /\[10m\]/);
    assert.match(gen1s.query, /> 1$/);
  }

  const gen2s = generatePromQLFromPrompt('API p99 latency above 2s');
  assert.equal(gen2s.supported, true);
  if (gen2s.supported) assert.match(gen2s.query, /> 2$/);
});

test('PromQL intent detection separates visualization, alert_threshold, metric_discovery, and unsupported', () => {
  // Visualization queries must NOT inject automatic thresholds
  assert.equal(classifyPromQLIntent('Show CPU usage over 5m'), 'visualization');
  const cpuViz = generatePromQLFromPrompt('Show CPU usage over 5m');
  assert.equal(cpuViz.supported, true);
  if (cpuViz.supported) {
    assert.equal(cpuViz.intent, 'visualization');
    assert.doesNotMatch(cpuViz.query, />/);
  }

  const ramThViz = generatePromQLFromPrompt('แสดงการใช้งาน RAM');
  assert.equal(ramThViz.supported, true);
  if (ramThViz.supported) {
    assert.equal(ramThViz.intent, 'visualization');
    assert.doesNotMatch(ramThViz.query, />/);
  }

  const latViz = generatePromQLFromPrompt('Show API p95 latency over 10m');
  assert.equal(latViz.supported, true);
  if (latViz.supported) {
    assert.equal(latViz.intent, 'visualization');
    assert.doesNotMatch(latViz.query, />/);
  }

  const err5xxViz = generatePromQLFromPrompt('Show HTTP 5xx error rate over 5m');
  assert.equal(err5xxViz.supported, true);
  if (err5xxViz.supported) {
    assert.equal(err5xxViz.intent, 'visualization');
    assert.match(err5xxViz.query, /status=~"5\.\."/);
    assert.doesNotMatch(err5xxViz.query, />/);
  }

  const err4xxViz = generatePromQLFromPrompt('Show HTTP 4xx error rate over 10m');
  assert.equal(err4xxViz.supported, true);
  if (err4xxViz.supported) {
    assert.equal(err4xxViz.intent, 'visualization');
    assert.match(err4xxViz.query, /status=~"4\.\."/);
    assert.doesNotMatch(err4xxViz.query, />/);
  }

  const podRestartViz = generatePromQLFromPrompt('Show Kubernetes pod restarts in 15m');
  assert.equal(podRestartViz.supported, true);
  if (podRestartViz.supported) {
    assert.equal(podRestartViz.intent, 'visualization');
    assert.doesNotMatch(podRestartViz.query, />/);
  }

  // Alert threshold queries DO include thresholds
  const ramThAlert = generatePromQLFromPrompt('แสดง Server ที่ใช้ RAM เกิน 90%');
  assert.equal(ramThAlert.supported, true);
  if (ramThAlert.supported) {
    assert.equal(ramThAlert.intent, 'alert_threshold');
    assert.match(ramThAlert.query, /> 90$/);
  }

  // Metric discovery queries
  const discK8s = generatePromQLFromPrompt('What Kubernetes pod metrics exist?');
  assert.equal(discK8s.supported, true);
  if (discK8s.supported) {
    assert.equal(discK8s.intent, 'metric_discovery');
    assert.match(discK8s.query, /count by \(__name__\)/);
    assert.match(discK8s.query, /kube_pod_/);
  }

  const discCpuTh = generatePromQLFromPrompt('มี metric อะไรสำหรับ CPU บ้าง');
  assert.equal(discCpuTh.supported, true);
  if (discCpuTh.supported) {
    assert.equal(discCpuTh.intent, 'metric_discovery');
    assert.match(discCpuTh.query, /node_cpu_/);
  }
});

test('generic ambiguous error prompts are never mapped to HTTP 5xx or CPU', () => {
  const ambiguousPrompts = [
    'Show errors',
    'Why is there an error?',
    'System failed',
    'เกิดข้อผิดพลาด',
    'มีปัญหาในระบบ',
    'What is the weather tomorrow?',
    'Write a poem about cats',
    'วิธีทำต้มยำกุ้ง',
  ];

  for (const prompt of ambiguousPrompts) {
    const res = generatePromQLFromPrompt(prompt);
    assert.equal(res.supported, false, `Expected "${prompt}" to be unsupported`);
    assert.equal(res.intent, 'unsupported');
    if (!res.supported) {
      assert.ok(res.reason.length > 0);
      assert.equal(res.supportedCategories.length, SUPPORTED_QUERY_CATEGORIES.length);
      assert.ok(res.suggestedPrompts.length > 0);
    }
  }
});

test('PromQL generator handles Thai and English prompts and Kubernetes alert expressions', () => {
  const thCpu = generatePromQLFromPrompt('แสดง Server ที่ใช้ CPU เกิน 80%');
  assert.equal(thCpu.supported, true);
  if (thCpu.supported) {
    assert.equal(thCpu.intent, 'alert_threshold');
    assert.match(thCpu.query, /node_cpu_seconds_total/);
    assert.match(thCpu.query, /> 80/);
    assert.equal(thCpu.validation.valid, true);
    assert.equal(thCpu.validation.validationScope, 'basic_client_side');
    assert.equal(thCpu.validation.authoritative, false);
    assert.ok(thCpu.validation.functionsUsed.includes('avg'));
    assert.ok(thCpu.validation.functionsUsed.includes('rate'));
  }

  const enErr = generatePromQLFromPrompt('HTTP 5xx error rate > 3% in 10m');
  assert.equal(enErr.supported, true);
  if (enErr.supported) {
    assert.equal(enErr.intent, 'alert_threshold');
    assert.match(enErr.query, /status=~"5\.\."/);
    assert.match(enErr.query, /\[10m\]/);
    assert.match(enErr.query, /> 3/);
    assert.equal(enErr.validation.valid, true);
  }

  const k8sRestart = generatePromQLFromPrompt('Kubernetes pods restarting more than 5 times');
  assert.equal(k8sRestart.supported, true);
  if (k8sRestart.supported) {
    assert.equal(k8sRestart.intent, 'alert_threshold');
    assert.match(k8sRestart.query, /sum by \(namespace, pod, container\)/);
    assert.match(k8sRestart.query, /kube_pod_container_status_restarts_total/);
    assert.match(k8sRestart.query, /> 5/);
    assert.equal(k8sRestart.validation.valid, true);
  }

  const k8sCrashLoop = generatePromQLFromPrompt('Show pods in CrashLoopBackOff');
  assert.equal(k8sCrashLoop.supported, true);
  if (k8sCrashLoop.supported) {
    assert.equal(k8sCrashLoop.intent, 'alert_threshold');
    assert.match(
      k8sCrashLoop.query,
      /kube_pod_container_status_waiting_reason\{reason="CrashLoopBackOff"\}/
    );
    assert.match(k8sCrashLoop.query, /== 1/);
  }

  const k8sReady = generatePromQLFromPrompt('Show unready Kubernetes pods');
  assert.equal(k8sReady.supported, true);
  if (k8sReady.supported) {
    assert.equal(k8sReady.intent, 'alert_threshold');
    assert.match(k8sReady.query, /kube_pod_status_ready\{condition="true"\}/);
    assert.match(k8sReady.query, /== 0/);
  }

  const k8sPhase = generatePromQLFromPrompt('Show pending Kubernetes pods');
  assert.equal(k8sPhase.supported, true);
  if (k8sPhase.supported) {
    assert.equal(k8sPhase.intent, 'alert_threshold');
    assert.match(k8sPhase.query, /kube_pod_status_phase\{phase=~"Pending\|Unknown\|Failed"\} == 1/);
  }
});

test('PromQL basic client-side validator catches negative syntax cases and marks non-authoritative', () => {
  const invalidCases = [
    '',
    'sum(rate(http_requests_total[5m])',
    'sum()',
    'http_requests_total[]',
    'node_cpu_seconds_total[bad]',
    'rate(http_requests_total[0m])',
    'http_requests_total{status="500}',
    'http_requests_total{env}',
    'http_requests_total{env="prod",}',
    '* up',
    'up +',
    'up == == 1',
  ];

  for (const expr of invalidCases) {
    const result = validatePromQL(expr);
    assert.equal(result.valid, false, `Expected "${expr}" to fail basic client-side validation`);
    assert.equal(result.validationScope, 'basic_client_side');
    assert.equal(result.authoritative, false);
    assert.ok(result.diagnostics.some((d) => d.level === 'error'));
  }

  const warningCheck = validatePromQL('http_requests_total');
  assert.equal(warningCheck.valid, true);
  assert.equal(warningCheck.validationScope, 'basic_client_side');
  assert.equal(warningCheck.authoritative, false);
  assert.ok(warningCheck.diagnostics.some((d) => d.level === 'warning'));
});

test('Grafana dashboard JSON generator passes structural validation and catches bad configs', () => {
  const jsonText = buildGrafanaDashboardJson({
    ...DEFAULT_DASHBOARD_CONFIG,
    title: 'ObservaAI Cluster Overview',
    uid: 'obs-cluster',
    panels: DEFAULT_GRAFANA_PANELS,
  });

  const report = validateGrafanaDashboardJson(jsonText);
  assert.equal(report.valid, true, `Unexpected validation errors: ${report.errors.join('; ')}`);
  assert.equal(report.errors.length, 0);
  assert.equal(report.panelCount, DEFAULT_GRAFANA_PANELS.filter((p) => p.enabled).length);

  const parsed = JSON.parse(jsonText);
  assert.equal(parsed.schemaVersion, 39);
  assert.equal(parsed.title, 'ObservaAI Cluster Overview');
  assert.equal(parsed.panels[0].gridPos.x, 0);
  assert.equal(parsed.panels[0].gridPos.y, 0);
  assert.equal(parsed.panels[1].gridPos.x, 12);
  assert.ok(Array.isArray(parsed.__requires));
  assert.equal(typeof parsed.templating.list[0].definition, 'string');
  assert.equal(parsed.templating.list[0].query.refId, 'StandardVariableQuery');

  const withNetJson = buildGrafanaDashboardJson({
    ...DEFAULT_DASHBOARD_CONFIG,
    panels: DEFAULT_GRAFANA_PANELS.map((p) =>
      p.id === 'panel-net' ? { ...p, enabled: true, unit: 'Mbps' } : p
    ),
  });
  const withNetParsed = JSON.parse(withNetJson);
  const netPanel = withNetParsed.panels.find(
    (p: { title: string }) => p.title === 'Network Throughput (Mbps)'
  );
  assert.ok(netPanel);
  assert.equal(netPanel.fieldConfig.defaults.unit, 'Mbits');

  // Negative validation cases
  assert.equal(validateGrafanaDashboardJson('{not json').valid, false);
  assert.equal(validateGrafanaDashboardJson(JSON.stringify({ ...parsed, schemaVersion: 12 })).valid, false);
  assert.equal(
    validateGrafanaDashboardJson(
      JSON.stringify({
        ...parsed,
        panels: [{ ...parsed.panels[0], datasource: { type: 'prometheus', uid: '${UNDECLARED}' } }],
      })
    ).valid,
    false
  );
  assert.equal(
    validateGrafanaDashboardJson(
      JSON.stringify({
        ...parsed,
        panels: [{ ...parsed.panels[0], gridPos: { x: 20, y: 0, w: 12, h: 8 } }],
      })
    ).valid,
    false
  );
  assert.equal(
    validateGrafanaDashboardJson(
      JSON.stringify({
        ...parsed,
        panels: [
          {
            ...parsed.panels[0],
            fieldConfig: {
              defaults: {
                unit: 'percent',
                thresholds: {
                  mode: 'absolute',
                  steps: [
                    { color: 'green', value: null },
                    { color: 'orange', value: 90 },
                    { color: 'red', value: 70 },
                  ],
                },
              },
              overrides: [],
            },
          },
        ],
      })
    ).valid,
    false
  );
  assert.equal(
    validateGrafanaDashboardJson(
      JSON.stringify({
        ...parsed,
        panels: [{ ...parsed.panels[0], targets: [{ ...parsed.panels[0].targets[0], expr: '   ' }] }],
      })
    ).valid,
    false
  );
});

test('Prometheus alert YAML serializer round-trips multiline annotations, special chars, and Thai text', () => {
  const defaultYaml = buildPrometheusAlertYaml(DEFAULT_ALERT_RULES, 'core_alerts', '15s');
  const defaultReport = validatePrometheusAlertYaml(defaultYaml);
  assert.equal(defaultReport.valid, true);
  assert.equal(defaultReport.groupCount, 1);
  assert.equal(defaultReport.ruleCount, DEFAULT_ALERT_RULES.length);

  const trickyRule = {
    id: 'tricky-1',
    alert: 'SpecialCharsAlert',
    expr: 'rate(http_requests_total{service="api:v1",status=~"5.."}[5m]) > 0.05',
    forDuration: '5m',
    severity: 'critical' as const,
    team: 'platform-sre',
    summary: 'Alert: high "5xx" rate #urgent on {{ $labels.instance }}',
    description:
      'Line 1: พบปัญหา latency สูง\nLine 2: value={{ $value }}: check "upstream" & logs\nLine 3: #runbook follow-up',
    runbookUrl: 'https://runbooks.example.com/alerts?id=500#triage',
  };

  const trickyYaml = buildPrometheusAlertYaml([trickyRule], 'special_rules', '30s');
  assert.equal(validatePrometheusAlertYaml(trickyYaml).valid, true);

  const parsed = YAML.parse(trickyYaml) as {
    groups: Array<{
      name: string;
      interval: string;
      rules: Array<{ alert: string; expr: string; annotations: Record<string, string> }>;
    }>;
  };
  assert.equal(parsed.groups[0].name, 'special_rules');
  assert.equal(parsed.groups[0].rules[0].alert, 'SpecialCharsAlert');
  assert.equal(parsed.groups[0].rules[0].expr, trickyRule.expr);
  assert.equal(parsed.groups[0].rules[0].annotations.summary, trickyRule.summary);
  assert.equal(parsed.groups[0].rules[0].annotations.description, trickyRule.description);
  assert.equal(parsed.groups[0].rules[0].annotations.runbook_url, trickyRule.runbookUrl);

  assert.equal(validatePrometheusAlertYaml('groups: [unclosed').valid, false);
  assert.equal(validatePrometheusAlertYaml('foo: bar').valid, false);

  const invalid = validateAlertRule({
    id: 'x',
    alert: 'lowercase_name',
    expr: '',
    forDuration: '5minutes',
    severity: 'warning',
    team: 'sre',
    summary: '',
    description: '',
    runbookUrl: '',
  });
  assert.equal(invalid.length, 4);
});

test('strict Zod schemas recover partial/corrupted state and reject secrets on import', () => {
  // Partial corruption recovery keeps valid scenario/timeRange while resetting broken alertRules
  const partial = parsePersistedDemoState({
    version: 1,
    scenario: 'api_outage',
    timeRange: '24h',
    savedQueries: [{ bad: true }],
    dashboardConfig: 'not-an-object',
    alertRules: 'broken',
    completedIncidentActions: { 'INC-1': true },
  });
  assert.equal(partial.state.scenario, 'api_outage');
  assert.equal(partial.state.timeRange, '24h');
  assert.equal(partial.state.savedQueries.length, 0);
  assert.equal(partial.state.alertRules.length, DEFAULT_ALERT_RULES.length);
  assert.equal(partial.state.completedIncidentActions['INC-1'], true);
  assert.ok(partial.warnings.length >= 3);

  // Project export/import round-trip
  const state = {
    ...getDefaultDemoState(),
    scenario: 'cpu_spike' as const,
    timeRange: '6h' as const,
  };
  const exported = buildProjectExportJson(state);
  const imported = validateAndParseProjectImport(exported);
  assert.equal(imported.valid, true);
  assert.equal(imported.state?.scenario, 'cpu_spike');
  assert.equal(imported.state?.timeRange, '6h');

  // Reject secret keys in import
  const withSecretKey = JSON.stringify({
    ...JSON.parse(exported),
    apiKey: 'should-be-rejected',
  });
  const rejectedSecret = validateAndParseProjectImport(withSecretKey);
  assert.equal(rejectedSecret.valid, false);
  assert.ok(rejectedSecret.errors.some((e) => /secret|apiKey/i.test(e)));

  // Reject credential pattern in import values
  const withTokenPattern = exported.replace('observaai-prod-overview', 'AIzaSyDummySecretPattern1234567890');
  const rejectedPattern = validateAndParseProjectImport(withTokenPattern);
  assert.equal(rejectedPattern.valid, false);

  // Reject malformed JSON and wrong schemaVersion
  assert.equal(validateAndParseProjectImport('{not json').valid, false);
  assert.equal(
    validateAndParseProjectImport(JSON.stringify({ ...JSON.parse(exported), schemaVersion: 99 })).valid,
    false
  );
});

test('localStorage demo persistence handles save, load, corrupt payloads, and clear', () => {
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };

  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { localStorage: mockLocalStorage };

  try {
    clearDemoState();
    assert.deepEqual(loadDemoState().scenario, getDefaultDemoState().scenario);

    const custom = {
      ...getDefaultDemoState(),
      scenario: 'api_outage' as const,
      timeRange: '6h' as const,
      completedIncidentActions: { 'INC-1-0': true },
    };
    assert.equal(saveDemoState(custom), true);
    const loaded = loadDemoState();
    assert.equal(loaded.scenario, 'api_outage');
    assert.equal(loaded.timeRange, '6h');
    assert.equal(loaded.completedIncidentActions['INC-1-0'], true);

    store.set(STORAGE_KEY, '{corrupted json');
    const recovered = loadDemoStateWithWarnings();
    assert.equal(recovered.state.scenario, 'normal');
    assert.ok(recovered.warnings.length > 0);

    clearDemoState();
    assert.equal(store.has(STORAGE_KEY), false);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
});

test('Markdown report and simulated AI assistant reflect active snapshot', () => {
  const snap = generateSimulationSnapshot('api_outage', '1h', 0);
  const report = buildIncidentMarkdownReport(snap.incidents[0], 'API Outage');
  assert.match(report, /# Incident Report:/);
  assert.match(report, /Simulated Analysis Notice/);
  assert.match(report, /payment-adapter/);

  const reply = generateAssistantReply('What alerts are firing?', snap);
  assert.match(reply.content, /Simulated AI Analysis/);
  assert.match(reply.content, /HighHttp5xxErrorRate/);
  assert.ok(reply.promql);
});
