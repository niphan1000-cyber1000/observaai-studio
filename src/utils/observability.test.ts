import { findForbiddenSecrets } from './schemas';
import test from 'node:test';
import assert from 'node:assert/strict';
import YAML from 'yaml';
import { generateSimulationSnapshot } from './simulation';
import {
  SUPPORTED_QUERY_CATEGORIES,
  classifyPromQLIntent,
  extractWindow,
  generatePromQLFromPrompt,
  parseLatencyThresholdSeconds,
  parseStructuredThreshold,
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

test('structured threshold parser supports all English and Thai comparison operators', () => {
  const cases: Array<{ prompt: string; op: string; value: number; unit: string }> = [
    { prompt: 'CPU > 80%', op: '>', value: 80, unit: 'percent' },
    { prompt: 'CPU >= 85%', op: '>=', value: 85, unit: 'percent' },
    { prompt: 'CPU < 20%', op: '<', value: 20, unit: 'percent' },
    { prompt: 'CPU <= 50%', op: '<=', value: 50, unit: 'percent' },
    { prompt: 'CPU == 100%', op: '==', value: 100, unit: 'percent' },
    { prompt: 'Show hosts with CPU above 75%', op: '>', value: 75, unit: 'percent' },
    { prompt: 'Show hosts with CPU over 70%', op: '>', value: 70, unit: 'percent' },
    { prompt: 'Alert when CPU greater than 90%', op: '>', value: 90, unit: 'percent' },
    { prompt: 'Alert when CPU below 15%', op: '<', value: 15, unit: 'percent' },
    { prompt: 'Alert when CPU less than 10%', op: '<', value: 10, unit: 'percent' },
    { prompt: 'แสดง CPU สูงกว่า 80%', op: '>', value: 80, unit: 'percent' },
    { prompt: 'แสดง CPU มากกว่า 75%', op: '>', value: 75, unit: 'percent' },
    { prompt: 'แสดง Server ที่ใช้ CPU เกิน 80%', op: '>', value: 80, unit: 'percent' },
    { prompt: 'แสดง CPU ต่ำกว่า 30%', op: '<', value: 30, unit: 'percent' },
    { prompt: 'แสดง CPU น้อยกว่า 25%', op: '<', value: 25, unit: 'percent' },
    { prompt: 'แจ้งเตือนเมื่อ Memory ไม่เกิน 20%', op: '<=', value: 20, unit: 'percent' },
    { prompt: 'แจ้งเตือนเมื่อ CPU ตั้งแต่ 90%', op: '>=', value: 90, unit: 'percent' },
  ];

  for (const c of cases) {
    const parsed = parseStructuredThreshold(c.prompt, ['percent']);
    assert.equal(parsed.status, 'parsed', `Failed to parse "${c.prompt}": ${parsed.reason}`);
    assert.equal(parsed.operator, c.op, `Operator mismatch for "${c.prompt}"`);
    assert.equal(parsed.value, c.value, `Value mismatch for "${c.prompt}"`);
    assert.equal(parsed.unit, c.unit, `Unit mismatch for "${c.prompt}"`);
  }

  // Ensure generated PromQL uses exact operator (never hardcoded ">")
  const thLte = generatePromQLFromPrompt('แจ้งเตือนเมื่อ Memory ไม่เกิน 20%');
  assert.equal(thLte.supported, true);
  if (thLte.supported) {
    assert.match(thLte.query, /<= 20$/);
    assert.equal(thLte.parsedThreshold?.operator, '<=');
  }

  const thGte = generatePromQLFromPrompt('แสดง CPU ตั้งแต่ 90%');
  assert.equal(thGte.supported, true);
  if (thGte.supported) {
    assert.match(thGte.query, />= 90$/);
    assert.equal(thGte.parsedThreshold?.operator, '>=');
  }

  const enLt = generatePromQLFromPrompt('Alert when memory utilization below 15%');
  assert.equal(enLt.supported, true);
  if (enLt.supported) {
    assert.match(enLt.query, /< 15$/);
  }

  const enEq = generatePromQLFromPrompt('Alert when CPU == 100%');
  assert.equal(enEq.supported, true);
  if (enEq.supported) {
    assert.match(enEq.query, /== 100$/);
  }
});

test('explicit threshold parse failures return unsupported instead of visualization fallback', () => {
  const brokenThresholds = [
    'Show CPU above',
    'Show CPU >=',
    'แสดง CPU เกิน',
    'แสดง Memory ต่ำกว่า',
    'Alert when CPU utilization >',
    'Show CPU usage > 150%',
    'Show CPU 80%', // value present without comparison operator
  ];

  for (const prompt of brokenThresholds) {
    const res = generatePromQLFromPrompt(prompt);
    assert.equal(res.supported, false, `Expected "${prompt}" to return unsupported`);
    assert.equal(res.intent, 'unsupported');
  }
});

test('metric unit semantics separate percentages from bytes and normalize MB/MiB/GB/GiB', () => {
  // Memory available bytes (GiB)
  const memAvail = generatePromQLFromPrompt('Alert when memory available < 2GiB');
  assert.equal(memAvail.supported, true);
  if (memAvail.supported) {
    assert.equal(memAvail.recommendedUnit, 'bytes');
    assert.equal(memAvail.query, 'node_memory_MemAvailable_bytes < 2147483648');
    assert.equal(memAvail.parsedThreshold?.value, 2 * 1024 * 1024 * 1024);
  }

  // Memory used bytes (GB decimal)
  const memUsedGb = generatePromQLFromPrompt('Alert when memory used >= 8GB');
  assert.equal(memUsedGb.supported, true);
  if (memUsedGb.supported) {
    assert.equal(memUsedGb.recommendedUnit, 'bytes');
    assert.equal(
      memUsedGb.query,
      '(node_memory_MemTotal_bytes - node_memory_MemAvailable_bytes) >= 8000000000'
    );
  }

  // Memory used bytes (MiB binary)
  const memUsedMib = generatePromQLFromPrompt('Alert when memory used > 512MiB');
  assert.equal(memUsedMib.supported, true);
  if (memUsedMib.supported) {
    assert.match(memUsedMib.query, /> 536870912$/);
  }

  // Disk available bytes (MB decimal)
  const diskAvailMb = generatePromQLFromPrompt('Alert when disk available <= 500MB');
  assert.equal(diskAvailMb.supported, true);
  if (diskAvailMb.supported) {
    assert.equal(diskAvailMb.recommendedUnit, 'bytes');
    assert.equal(
      diskAvailMb.query,
      'node_filesystem_avail_bytes{fstype!~"tmpfs|overlay"} <= 500000000'
    );
  }

  // Network throughput (Mbps) must not be truncated to MB
  const netMbps = generatePromQLFromPrompt('Show network throughput <= 500Mbps');
  assert.equal(netMbps.supported, true);
  if (netMbps.supported) {
    assert.equal(netMbps.recommendedUnit, 'Mbits');
    assert.equal(netMbps.parsedThreshold?.unit, 'mbps');
    assert.equal(netMbps.parsedThreshold?.operator, '<=');
    assert.equal(netMbps.parsedThreshold?.value, 500);
  }

  // Incompatible threshold units MUST be rejected
  const incompatible = [
    'Show CPU usage above 4GB',
    'Alert when CPU utilization > 500ms',
    'Alert when memory utilization >= 8GB',
    'Alert when memory available < 20%',
    'Alert when disk available < 15%',
    'Alert when disk usage > 10GiB',
    'Alert when network throughput > 80%',
  ];
  for (const prompt of incompatible) {
    const res = generatePromQLFromPrompt(prompt);
    assert.equal(res.supported, false, `Expected incompatible unit prompt "${prompt}" to fail`);
    assert.equal(res.intent, 'unsupported');
    if (!res.supported) {
      assert.match(res.reason, /incompatible|unit|expected/i);
    }
  }
});

test('Thai time windows and ambiguous/incomplete/unsupported Thai prompts', () => {
  assert.equal(extractWindow('ดู CPU 15 นาที'), '15m');
  assert.equal(extractWindow('แสดงการใช้งาน RAM 1 ชั่วโมง'), '1h');
  assert.equal(extractWindow('แสดง CPU ย้อนหลัง 30 นาที'), '30m');
  assert.equal(extractWindow('แสดง CPU 30 วินาที'), '30s');
  assert.equal(extractWindow('ดู Disk ย้อนหลัง 2 วัน'), '2d');

  // Thai visualization queries with Thai windows must NOT add thresholds
  const thViz15m = generatePromQLFromPrompt('ดู CPU 15 นาที');
  assert.equal(thViz15m.supported, true);
  if (thViz15m.supported) {
    assert.equal(thViz15m.intent, 'visualization');
    assert.match(thViz15m.query, /\[15m\]/);
    assert.doesNotMatch(thViz15m.query, />|<|==/);
  }

  const thViz30m = generatePromQLFromPrompt('แสดง CPU ย้อนหลัง 30 นาที');
  assert.equal(thViz30m.supported, true);
  if (thViz30m.supported) {
    assert.equal(thViz30m.intent, 'visualization');
    assert.match(thViz30m.query, /\[30m\]/);
    assert.doesNotMatch(thViz30m.query, />|<|==/);
  }

  const thAlert1h = generatePromQLFromPrompt('แสดง CPU ตั้งแต่ 85% 1 ชั่วโมง');
  assert.equal(thAlert1h.supported, true);
  if (thAlert1h.supported) {
    assert.equal(thAlert1h.intent, 'alert_threshold');
    assert.match(thAlert1h.query, /\[1h\]/);
    assert.match(thAlert1h.query, />= 85$/);
  }

  // Ambiguous, incomplete, and unsupported Thai prompts
  const badThai = [
    'เกิดข้อผิดพลาด',
    'มีปัญหาในระบบ',
    'ระบบล่มไหม',
    'แสดง CPU เกิน',
    'แจ้งเตือนเมื่อ RAM น้อยกว่า',
    'วิธีทำต้มยำกุ้ง',
    'พยากรณ์อากาศพรุ่งนี้',
  ];
  for (const prompt of badThai) {
    const res = generatePromQLFromPrompt(prompt);
    assert.equal(res.supported, false, `Expected Thai prompt "${prompt}" to be unsupported`);
    assert.equal(res.intent, 'unsupported');
  }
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

  const gen20 = generatePromQLFromPrompt('API p99 latency above 20ms');
  assert.equal(gen20.supported, true);
  if (gen20.supported) assert.match(gen20.query, /> 0\.02$/);

  const gen2s = generatePromQLFromPrompt('API p99 latency >= 2s');
  assert.equal(gen2s.supported, true);
  if (gen2s.supported) assert.match(gen2s.query, />= 2$/);
});

test('PromQL intent detection separates visualization, alert_threshold, metric_discovery, and unsupported', () => {
  assert.equal(classifyPromQLIntent('Show CPU usage over 5m'), 'visualization');
  const cpuViz = generatePromQLFromPrompt('Show CPU usage over 5m');
  assert.equal(cpuViz.supported, true);
  if (cpuViz.supported) {
    assert.equal(cpuViz.intent, 'visualization');
    assert.doesNotMatch(cpuViz.query, />|<|==/);
  }

  const err4xxViz = generatePromQLFromPrompt('Show HTTP 4xx error rate over 10m');
  assert.equal(err4xxViz.supported, true);
  if (err4xxViz.supported) {
    assert.equal(err4xxViz.intent, 'visualization');
    assert.match(err4xxViz.query, /status=~"4\.\."/);
  }

  const discK8s = generatePromQLFromPrompt('What Kubernetes pod metrics exist?');
  assert.equal(discK8s.supported, true);
  if (discK8s.supported) {
    assert.equal(discK8s.intent, 'metric_discovery');
    assert.match(discK8s.query, /count by \(__name__\)/);
  }

  const generic = generatePromQLFromPrompt('Show errors');
  assert.equal(generic.supported, false);
  if (!generic.supported) {
    assert.equal(generic.supportedCategories.length, SUPPORTED_QUERY_CATEGORIES.length);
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
  }
});

test('Grafana dashboard JSON generator passes structural validation and catches bad configs', () => {
  const jsonText = buildGrafanaDashboardJson({
    ...DEFAULT_DASHBOARD_CONFIG,
    panels: DEFAULT_GRAFANA_PANELS,
  });
  const report = validateGrafanaDashboardJson(jsonText);
  assert.equal(report.valid, true, `Unexpected validation errors: ${report.errors.join('; ')}`);
  assert.equal(report.panelCount, DEFAULT_GRAFANA_PANELS.filter((p) => p.enabled).length);
  assert.equal(validateGrafanaDashboardJson('{not json').valid, false);
});

test('Prometheus alert YAML serializer round-trips multiline annotations, special chars, and Thai text', () => {
  const defaultYaml = buildPrometheusAlertYaml(DEFAULT_ALERT_RULES, 'core_alerts', '15s');
  assert.equal(validatePrometheusAlertYaml(defaultYaml).valid, true);

  const trickyRule = {
    id: 'tricky-1',
    alert: 'SpecialCharsAlert',
    expr: 'rate(http_requests_total{service="api:v1",status=~"5.."}[5m]) > 0.05',
    forDuration: '5m',
    severity: 'critical' as const,
    team: 'platform-sre',
    summary: 'Alert: high "5xx" rate #urgent on {{ $labels.instance }}',
    description: 'Line 1: พบปัญหา latency สูง\nLine 2: value={{ $value }}: #runbook',
    runbookUrl: 'https://runbooks.example.com/alerts?id=500#triage',
  };
  const trickyYaml = buildPrometheusAlertYaml([trickyRule], 'special_rules', '30s');
  const parsed = YAML.parse(trickyYaml) as {
    groups: Array<{ rules: Array<{ annotations: Record<string, string> }> }>;
  };
  assert.equal(parsed.groups[0].rules[0].annotations.description, trickyRule.description);
  assert.equal(validateAlertRule({ ...trickyRule, alert: 'bad_name', expr: '', forDuration: '5min', summary: '' }).length, 4);
});

test('strict Zod schemas persist parsedThreshold, recover partial state, and reject secrets', () => {
  const q = generatePromQLFromPrompt('แสดง CPU ตั้งแต่ 90% ย้อนหลัง 30 นาที');
  assert.equal(q.supported, true);
  if (!q.supported) return;

  const state = { ...getDefaultDemoState(), savedQueries: [q] };
  const exported = buildProjectExportJson(state);
  const imported = validateAndParseProjectImport(exported);
  assert.equal(imported.valid, true);
  assert.equal(imported.state?.savedQueries[0].parsedThreshold?.operator, '>=');

  const partial = parsePersistedDemoState({
    version: 1,
    scenario: 'api_outage',
    timeRange: '24h',
    alertRules: 'broken',
  });
  assert.equal(partial.state.scenario, 'api_outage');
  assert.equal(partial.state.alertRules.length, DEFAULT_ALERT_RULES.length);
  assert.ok(partial.warnings.length >= 1);

  const withSecret = JSON.stringify({ ...JSON.parse(exported), apiKey: 'nope' });
  assert.equal(validateAndParseProjectImport(withSecret).valid, false);
});

test('localStorage persistence, Markdown report, and simulated assistant work end-to-end', () => {
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { localStorage: mockLocalStorage };
  try {
    assert.equal(saveDemoState({ ...getDefaultDemoState(), scenario: 'cpu_spike' }), true);
    assert.equal(loadDemoState().scenario, 'cpu_spike');
    store.set(STORAGE_KEY, '{bad');
    assert.ok(loadDemoStateWithWarnings().warnings.length > 0);
    clearDemoState();
    assert.equal(store.has(STORAGE_KEY), false);
  } finally {
    if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = prevWindow;
  }

  const snap = generateSimulationSnapshot('api_outage', '1h', 0);
  assert.match(buildIncidentMarkdownReport(snap.incidents[0], 'API Outage'), /Simulated Analysis Notice/);
  assert.match(generateAssistantReply('What alerts are firing?', snap).content, /HighHttp5xxErrorRate/);
});

test('regression: negated comparisons keep their direction', () => {
  for (const [prompt, op] of [
    ['CPU not above 80%', '<='],
    ['CPU not more than 80%', '<='],
    ['CPU not below 20%', '>='],
    ['CPU ไม่ต่ำกว่า 20%', '>='],
    ['CPU ไม่มากกว่า 80%', '<='],
  ]) {
    assert.equal(parseStructuredThreshold(prompt, ['percent']).operator, op, prompt);
  }
  assert.equal(parseStructuredThreshold('CPU not equal to 80%', ['percent']).status, 'invalid');
});

test('regression: network units are converted to Mbps', () => {
  assert.equal(parseStructuredThreshold('network over 1 Gbps', ['mbps']).value, 1000);
  assert.equal(parseStructuredThreshold('network over 500 Kbps', ['mbps']).value, 0.5);
});

test('regression: hyphenated words are not treated as API keys', () => {
  assert.deepEqual(findForbiddenSecrets('https://x.example/disk-usage-above-threshold-production'), []);
  assert.equal(findForbiddenSecrets('sk-abcdefghijklmnopqrstuvwx').length, 1);
});

test('regression: a blank dashboard title keeps custom panels', () => {
  const state = structuredClone(getDefaultDemoState());
  state.dashboardConfig.title = '';
  state.dashboardConfig.panels[0].title = 'My panel';
  const restored = parsePersistedDemoState(state).state.dashboardConfig;
  assert.equal(restored.panels[0].title, 'My panel');
  assert.ok(restored.title);
});

test('regression: client PromQL checks match promtool on known cases', () => {
  for (const q of [
    'time() - node_boot_time_seconds > 3600',
    'up{job="a}b"} == 0',
    'rate(http_requests_total[1h30m])',
    'max_over_time(rate(x_total[5m])[30m:])',
    'vector(1) and on() up == 0',
    'up offset 5m > bool 1',
    'sum without (cpu) (rate(node_cpu_seconds_total[5m]))',
  ]) {
    assert.equal(validatePromQL(q).valid, true, q);
  }
  for (const q of ['rate(up)', 'foo bar', 'sum(up) by', 'up{a="b"} up']) {
    assert.equal(validatePromQL(q).valid, false, q);
  }
});

test('regression: Thai down phrases, long windows, and hold durations', () => {
  const run = (p: string) => generatePromQLFromPrompt(p) as any;
  assert.equal(run('แสดงเซิร์ฟเวอร์ล่ม').query, 'up == 0');
  assert.equal(run('target ล่ม').query, 'up == 0');
  assert.match(run('Show CPU usage for the last 2 weeks').query, /\[2w\]/);
  assert.equal(run('Show CPU usage over the last 3 months').supported, false);
  const held = run('แจ้งเตือนเมื่อ CPU สูงเกิน 90% นาน 10 นาที');
  assert.match(held.query, /\[5m\]/);
  assert.match(held.alertSuggestion, /^for: 10m/);
});

test('regression: a threshold of 500 is not read as HTTP 500', () => {
  const net = generatePromQLFromPrompt('network over 500 Mbps') as any;
  assert.match(net.query, /node_network_receive_bytes_total[\s\S]*> 500$/);
  const lat = generatePromQLFromPrompt('API latency above 500 ms') as any;
  assert.match(lat.query, /> 0\.5$/);
  const http = generatePromQLFromPrompt('Show HTTP 500 errors') as any;
  assert.match(http.query, /5\.\./);
});
