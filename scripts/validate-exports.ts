import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DEFAULT_ALERT_RULES, DEFAULT_DASHBOARD_CONFIG } from '../src/utils/defaults';
import {
  buildGrafanaDashboardJson,
  buildPrometheusAlertYaml,
  validateGrafanaDashboardJson,
  validatePrometheusAlertYaml,
} from '../src/utils/generators';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'observaai-validate-'));
const yamlPath = path.join(tmpDir, 'prometheus-alerts.yml');
const jsonPath = path.join(tmpDir, 'grafana-dashboard.json');

try {
  const yamlText = buildPrometheusAlertYaml(DEFAULT_ALERT_RULES, 'observaai_default_rules', '30s');
  const yamlReport = validatePrometheusAlertYaml(yamlText);
  if (!yamlReport.valid) {
    console.error('Alert YAML validation failed:', yamlReport.errors);
    process.exit(1);
  }
  fs.writeFileSync(yamlPath, yamlText, 'utf8');
  console.log(`YAML validation passed (${yamlReport.groupCount} group, ${yamlReport.ruleCount} rules).`);

  const dashboardJson = buildGrafanaDashboardJson(DEFAULT_DASHBOARD_CONFIG);
  const grafanaReport = validateGrafanaDashboardJson(dashboardJson);
  if (!grafanaReport.valid) {
    console.error('Grafana dashboard JSON validation failed:', grafanaReport.errors);
    process.exit(1);
  }
  fs.writeFileSync(jsonPath, dashboardJson, 'utf8');
  console.log(`Grafana JSON schema validation passed (${grafanaReport.panelCount} panels).`);
  if (grafanaReport.warnings.length > 0) {
    console.warn('Grafana warnings:', grafanaReport.warnings);
  }

  // Optional authoritative check with promtool when available on PATH
  let promtoolAvailable = false;
  try {
    execFileSync('promtool', ['--version'], { stdio: 'ignore' });
    promtoolAvailable = true;
  } catch {
    promtoolAvailable = false;
  }

  if (promtoolAvailable) {
    execFileSync('promtool', ['check', 'rules', yamlPath], { stdio: 'inherit' });
    console.log('promtool check rules passed.');
  } else {
    console.log('promtool not found on PATH — skipping authoritative Prometheus rule check.');
  }
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
