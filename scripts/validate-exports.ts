import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { DEFAULT_ALERT_RULES, DEFAULT_DASHBOARD_CONFIG } from '../src/utils/defaults';
import {
  buildGrafanaDashboardJson,
  buildPrometheusAlertYaml,
  validateGrafanaDashboardJson,
  validatePrometheusAlertYaml,
} from '../src/utils/generators';

const args = new Set(process.argv.slice(2));
const requirePromtool =
  args.has('--require-promtool') ||
  process.env.REQUIRE_PROMTOOL === 'true' ||
  process.env.CI === 'true';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'observaai-validate-'));
const yamlPath = path.join(tmpDir, 'prometheus-alerts.yml');
const jsonPath = path.join(tmpDir, 'grafana-dashboard.json');
const fixturesDir = path.resolve(process.cwd(), 'tests/fixtures/invalid-promql-rules');

try {
  // 1. Structural YAML validation
  const yamlText = buildPrometheusAlertYaml(DEFAULT_ALERT_RULES, 'observaai_default_rules', '30s');
  const yamlReport = validatePrometheusAlertYaml(yamlText);
  if (!yamlReport.valid) {
    console.error('[Structural YAML Validation] FAILED:', yamlReport.errors);
    process.exit(1);
  }
  fs.writeFileSync(yamlPath, yamlText, 'utf8');
  console.log(
    `[Structural YAML Validation] PASSED (${yamlReport.groupCount} group, ${yamlReport.ruleCount} rules).`
  );

  // 2. Structural Grafana JSON validation (NOT a live Grafana import test)
  const dashboardJson = buildGrafanaDashboardJson(DEFAULT_DASHBOARD_CONFIG);
  const grafanaReport = validateGrafanaDashboardJson(dashboardJson);
  if (!grafanaReport.valid) {
    console.error('[Structural Grafana JSON Validation] FAILED:', grafanaReport.errors);
    process.exit(1);
  }
  fs.writeFileSync(jsonPath, dashboardJson, 'utf8');
  console.log(
    `[Structural Grafana JSON Validation] PASSED (${grafanaReport.panelCount} panels). Note: this is local schema validation, not a live Grafana API import test.`
  );
  if (grafanaReport.warnings.length > 0) {
    console.warn('[Structural Grafana JSON Validation] WARNINGS:', grafanaReport.warnings);
  }

  // 3. Authoritative Prometheus validation via promtool check rules
  const promtoolBin = process.env.PROMTOOL_BIN || 'promtool';
  let promtoolVersion = '';
  try {
    promtoolVersion = execFileSync(promtoolBin, ['--version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
      .split('\n')[0]
      .trim();
  } catch {
    promtoolVersion = '';
  }

  if (!promtoolVersion) {
    if (requirePromtool) {
      console.error(
        '[Authoritative promtool Validation] FAILED: promtool is required in CI (--require-promtool) but was not found on PATH.'
      );
      process.exit(1);
    }
    console.warn(
      '[Authoritative promtool Validation] SKIPPED (local only): promtool not found on PATH. Run scripts/install-promtool.sh or pass --require-promtool in CI.'
    );
    process.exit(0);
  }

  console.log(`[Authoritative promtool Validation] Using ${promtoolVersion}`);

  // 3a. Valid generated alert rules must pass
  execFileSync(promtoolBin, ['check', 'rules', yamlPath], { stdio: 'inherit' });
  console.log('[Authoritative promtool Validation] Default generated alert rules PASSED.');

  // 3b. Negative invalid PromQL fixtures must ALL fail promtool check rules
  if (fs.existsSync(fixturesDir)) {
    const fixtureFiles = fs
      .readdirSync(fixturesDir)
      .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
      .sort();

    for (const file of fixtureFiles) {
      const fullPath = path.join(fixturesDir, file);
      const res = spawnSync(promtoolBin, ['check', 'rules', fullPath], {
        encoding: 'utf8',
      });
      if (res.status === 0) {
        console.error(
          `[Authoritative promtool Validation] FAILED: negative fixture "${file}" unexpectedly passed promtool check rules!`
        );
        process.exit(1);
      }
      console.log(
        `[Authoritative promtool Negative Fixture] CORRECTLY REJECTED: ${file}`
      );
    }
    console.log(
      `[Authoritative promtool Validation] Verified ${fixtureFiles.length}/${fixtureFiles.length} negative invalid PromQL fixtures failed as expected.`
    );
  }
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
