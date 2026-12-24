import test from 'node:test';
import assert from 'node:assert/strict';
import { generateSimulationSnapshot } from './simulation';
import { generatePromQLFromPrompt, validatePromQL } from './promqlEngine';
import {
  buildGrafanaDashboardJson,
  buildIncidentMarkdownReport,
  buildPrometheusAlertYaml,
  escapeYamlString,
  generateAssistantReply,
  validateAlertRule,
} from './generators';
import { DEFAULT_ALERT_RULES, DEFAULT_GRAFANA_PANELS } from './defaults';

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

test('PromQL generator handles Thai and English prompts', () => {
  const thCpu = generatePromQLFromPrompt('แสดง Server ที่ใช้ CPU เกิน 80%');
  assert.match(thCpu.query, /node_cpu_seconds_total/);
  assert.match(thCpu.query, /> 80/);
  assert.equal(thCpu.validation.valid, true);
  assert.ok(thCpu.validation.functionsUsed.includes('avg'));
  assert.ok(thCpu.validation.functionsUsed.includes('rate'));

  const enErr = generatePromQLFromPrompt('HTTP 5xx error rate > 3% in 10m');
  assert.match(enErr.query, /status=~"5\.\."/);
  assert.match(enErr.query, /\[10m\]/);
  assert.match(enErr.query, /> 3/);
  assert.equal(enErr.validation.valid, true);

  const k8sRestart = generatePromQLFromPrompt('Kubernetes pods restarting more than 5 times');
  assert.match(k8sRestart.query, /kube_pod_container_status_restarts_total/);
  assert.match(k8sRestart.query, /> 5/);
  assert.equal(k8sRestart.validation.valid, true);
});

test('PromQL validator catches syntax errors and warns on best practices', () => {
  assert.equal(validatePromQL('').valid, false);
  assert.equal(validatePromQL('sum(rate(http_requests_total[5m])').valid, false);
  assert.equal(validatePromQL('node_cpu_seconds_total[bad]').valid, false);
  assert.equal(validatePromQL('http_requests_total{status="500}').valid, false);

  const warningCheck = validatePromQL('http_requests_total');
  assert.equal(warningCheck.valid, true);
  assert.ok(warningCheck.diagnostics.some((d) => d.level === 'warning'));
});

test('Grafana dashboard JSON generator produces valid schemaVersion 39 output', () => {
  const jsonText = buildGrafanaDashboardJson({
    title: 'ObservaAI Cluster Overview',
    uid: 'obs-cluster',
    description: 'Generated dashboard',
    datasourceName: 'Prometheus',
    refreshInterval: '30s',
    timeFrom: 'now-1h',
    tags: ['observaai', 'kubernetes'],
    panels: DEFAULT_GRAFANA_PANELS,
  });

  const parsed = JSON.parse(jsonText);
  assert.equal(parsed.schemaVersion, 39);
  assert.equal(parsed.title, 'ObservaAI Cluster Overview');
  assert.equal(parsed.panels.length, DEFAULT_GRAFANA_PANELS.filter((p) => p.enabled).length);
  assert.equal(parsed.panels[0].gridPos.x, 0);
  assert.equal(parsed.panels[0].gridPos.y, 0);
  assert.equal(parsed.panels[1].gridPos.x, 12);
});

test('Prometheus alert YAML serializer escapes quotes safely and validates fields', () => {
  assert.equal(escapeYamlString('CPU "high"'), '"CPU \\"high\\""');

  const yaml = buildPrometheusAlertYaml(DEFAULT_ALERT_RULES, 'core_alerts', '15s');
  assert.match(yaml, /groups:/);
  assert.match(yaml, /name: core_alerts/);
  assert.match(yaml, /alert: HostHighCpuUsage/);
  assert.match(yaml, /for: 5m/);
  assert.match(yaml, /severity: critical/);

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
