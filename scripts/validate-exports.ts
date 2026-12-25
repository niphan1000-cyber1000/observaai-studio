import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import YAML from 'yaml';
import {
  ALERT_PRESETS,
  DEFAULT_ALERT_RULES,
  DEFAULT_DASHBOARD_CONFIG,
  DEFAULT_GRAFANA_PANELS,
} from '../src/utils/defaults';
import {
  SUPPORTED_QUERY_CATEGORIES,
  generatePromQLFromPrompt,
} from '../src/utils/promqlEngine';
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

const SYNTAX_ERROR_PATTERNS =
  /parse error|unexpected|unknown|bad_data|invalid|cannot parse|error parsing|could not parse|unterminated|mismatched|missing/i;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'observaai-validate-'));
const defaultYamlPath = path.join(tmpDir, 'prometheus-alerts.yml');
const allTemplatesYamlPath = path.join(tmpDir, 'all-builtin-templates.yml');
const jsonPath = path.join(tmpDir, 'grafana-dashboard.json');
const fixturesDir = path.resolve(process.cwd(), 'tests/fixtures/invalid-promql-rules');

function sanitizeRuleName(label: string, idx: number): string {
  const cleaned = label.replace(/[^A-Za-z0-9]/g, '');
  const base = cleaned ? cleaned[0].toUpperCase() + cleaned.slice(1) : 'Template';
  return `TemplateCheck${idx}${base.slice(0, 40)}`;
}

function collectAllBuiltinTemplates(): Array<{ name: string; expr: string; source: string }> {
  const templates: Array<{ name: string; expr: string; source: string }> = [];
  let idx = 1;

  for (const preset of ALERT_PRESETS) {
    templates.push({ name: preset.alert, expr: preset.expr, source: `ALERT_PRESETS:${preset.alert}` });
  }

  for (const panel of DEFAULT_GRAFANA_PANELS) {
    // Grafana expands $namespace at query time; substitute a concrete regex for promtool syntax checking.
    const concreteExpr = panel.promql.replace(/\$namespace/g, '.*');
    templates.push({
      name: sanitizeRuleName(panel.id, idx++),
      expr: concreteExpr,
      source: `DEFAULT_GRAFANA_PANELS:${panel.id}`,
    });
  }

  for (const cat of SUPPORTED_QUERY_CATEGORIES) {
    const res = generatePromQLFromPrompt(cat.example, `cat-${cat.id}`);
    if (!res.supported) {
      throw new Error(
        `Built-in category example "${cat.example}" (${cat.id}) failed to generate PromQL: ${res.reason}`
      );
    }
    templates.push({
      name: sanitizeRuleName(cat.id, idx++),
      expr: res.query,
      source: `SUPPORTED_QUERY_CATEGORIES:${cat.id}`,
    });
  }

  const representativePrompts = [
    'Show CPU usage over 5m',
    'Show CPU usage >= 90% over 15m',
    'แสดง CPU ตั้งแต่ 85% ย้อนหลัง 30 นาที',
    'แจ้งเตือนเมื่อ Memory ไม่เกิน 20%',
    'Alert when memory used > 8GB',
    'Alert when memory available < 2GiB',
    'Alert when disk available < 512MiB',
    'Show network throughput <= 500Mbps',
    'API p99 latency == 500ms',
    'API p95 latency >= 2s',
    'Show HTTP 4xx error rate over 10m',
    'Show HTTP 5xx error rate >= 3% over 1 ชั่วโมง',
  ];

  for (const prompt of representativePrompts) {
    const res = generatePromQLFromPrompt(prompt, `rep-${idx}`);
    if (!res.supported) {
      throw new Error(`Representative prompt "${prompt}" unexpectedly unsupported: ${res.reason}`);
    }
    templates.push({
      name: sanitizeRuleName(`Rep${idx}`, idx++),
      expr: res.query,
      source: `PROMPT:${prompt}`,
    });
  }

  return templates;
}

try {
  // 1. Structural YAML validation for default alert rules
  const yamlText = buildPrometheusAlertYaml(DEFAULT_ALERT_RULES, 'observaai_default_rules', '30s');
  const yamlReport = validatePrometheusAlertYaml(yamlText);
  if (!yamlReport.valid) {
    console.error('[Structural YAML Validation] FAILED:', yamlReport.errors);
    process.exit(1);
  }
  fs.writeFileSync(defaultYamlPath, yamlText, 'utf8');
  console.log(
    `[Structural YAML Validation] PASSED (${yamlReport.groupCount} group, ${yamlReport.ruleCount} rules).`
  );

  // 2. Collect all built-in templates into a synthetic YAML file for authoritative checking
  const allTemplates = collectAllBuiltinTemplates();
  const syntheticYaml = YAML.stringify({
    groups: [
      {
        name: 'observaai_all_builtin_templates',
        interval: '30s',
        rules: allTemplates.map((t) => ({
          alert: t.name,
          expr: t.expr,
          for: '5m',
          labels: { severity: 'warning' },
          annotations: { summary: `Template syntax check for ${t.source}` },
        })),
      },
    ],
  });
  fs.writeFileSync(allTemplatesYamlPath, syntheticYaml, 'utf8');
  console.log(`[Built-in Template Collection] Prepared ${allTemplates.length} PromQL expressions.`);

  // 3. Structural Grafana JSON validation (NOT a live Grafana import test)
  const dashboardJson = buildGrafanaDashboardJson(DEFAULT_DASHBOARD_CONFIG);
  const grafanaReport = validateGrafanaDashboardJson(dashboardJson);
  if (!grafanaReport.valid) {
    console.error('[Structural Grafana JSON Validation] FAILED:', grafanaReport.errors);
    process.exit(1);
  }
  fs.writeFileSync(jsonPath, dashboardJson, 'utf8');
  console.log(
    `[Structural Grafana JSON Validation] PASSED (${grafanaReport.panelCount} panels). Note: local schema check only, not live Grafana API import.`
  );

  // 4. Authoritative Prometheus validation via promtool check rules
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
        '[Authoritative promtool Validation] FAILED: promtool is required (--require-promtool) but was not found on PATH.'
      );
      process.exit(1);
    }
    console.warn(
      '[Authoritative promtool Validation] SKIPPED (local only): promtool not found on PATH. Run scripts/install-promtool.sh or pass --require-promtool.'
    );
    process.exit(0);
  }

  console.log(`[Authoritative promtool Validation] Using ${promtoolVersion}`);

  // 4a. Default generated alert rules
  execFileSync(promtoolBin, ['check', 'rules', defaultYamlPath], { stdio: 'inherit' });
  console.log('[Authoritative promtool Validation] Default alert rules PASSED.');

  // 4b. ALL built-in PromQL templates (presets, Grafana panels, categories, operator/unit/Thai prompts)
  execFileSync(promtoolBin, ['check', 'rules', allTemplatesYamlPath], { stdio: 'inherit' });
  console.log(
    `[Authoritative promtool Validation] All ${allTemplates.length} built-in PromQL templates PASSED.`
  );

  // 4c. Negative invalid PromQL fixtures — MUST fail due to PromQL syntax errors (never error/null crash)
  if (!fs.existsSync(fixturesDir)) {
    console.error(`[Authoritative promtool Validation] FAILED: fixtures dir missing at ${fixturesDir}`);
    process.exit(1);
  }
  const fixtureFiles = fs
    .readdirSync(fixturesDir)
    .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
    .sort();

  if (fixtureFiles.length === 0) {
    console.error('[Authoritative promtool Validation] FAILED: no negative fixtures found.');
    process.exit(1);
  }

  for (const file of fixtureFiles) {
    const fullPath = path.join(fixturesDir, file);
    const res = spawnSync(promtoolBin, ['check', 'rules', fullPath], {
      encoding: 'utf8',
    });

    if (res.error) {
      console.error(
        `[Authoritative promtool Negative Fixture] EXECUTION ERROR on "${file}": ${res.error.message}`
      );
      process.exit(1);
    }

    if (res.status === null) {
      console.error(
        `[Authoritative promtool Negative Fixture] KILLED/NULL STATUS on "${file}" (signal=${String(res.signal)})`
      );
      process.exit(1);
    }

    if (res.status === 0) {
      console.error(
        `[Authoritative promtool Negative Fixture] FAILED: "${file}" unexpectedly passed promtool check rules!`
      );
      process.exit(1);
    }

    const combinedOutput = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
    if (!SYNTAX_ERROR_PATTERNS.test(combinedOutput)) {
      console.error(
        `[Authoritative promtool Negative Fixture] FAILED: "${file}" exited ${res.status} without a recognized PromQL syntax error message. Output:\n${combinedOutput}`
      );
      process.exit(1);
    }

    const firstLine = combinedOutput.split('\n').find((l) => SYNTAX_ERROR_PATTERNS.test(l))?.trim() || 'syntax error';
    console.log(
      `[Authoritative promtool Negative Fixture] CORRECTLY REJECTED (exit ${res.status}): ${file} — ${firstLine}`
    );
  }

  console.log(
    `[Authoritative promtool Validation] Verified ${fixtureFiles.length}/${fixtureFiles.length} negative fixtures rejected specifically for PromQL syntax errors.`
  );
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
