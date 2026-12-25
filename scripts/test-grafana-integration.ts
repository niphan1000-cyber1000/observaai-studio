import { DEFAULT_DASHBOARD_CONFIG } from '../src/utils/defaults';
import {
  buildGrafanaDashboardJson,
  validateGrafanaDashboardJson,
} from '../src/utils/generators';

const args = new Set(process.argv.slice(2));
const requireGrafana =
  args.has('--require-grafana') || process.env.REQUIRE_GRAFANA === 'true';

const grafanaUrl = (process.env.GRAFANA_URL || 'http://127.0.0.1:3001').replace(/\/$/, '');
const prometheusUrl = process.env.PROMETHEUS_URL || 'http://prometheus:9090';
const grafanaUser = process.env.GRAFANA_ADMIN_USER || 'admin';
const grafanaPass = process.env.GRAFANA_ADMIN_PASSWORD || 'observaai-ci-temp-only';

const authHeader =
  'Basic ' + Buffer.from(`${grafanaUser}:${grafanaPass}`).toString('base64');

async function waitForHealth(url: string, timeoutMs = 60_000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return true;
    } catch {
      // retry until timeout
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}

async function main() {
  // 1. Structural validation first (explicitly distinct from live import)
  const rawDashboardJson = buildGrafanaDashboardJson(DEFAULT_DASHBOARD_CONFIG);
  const structural = validateGrafanaDashboardJson(rawDashboardJson);
  if (!structural.valid) {
    console.error('[Structural Validation] FAILED:', structural.errors);
    process.exit(1);
  }
  console.log(
    `[Structural Validation] PASSED (${structural.panelCount} panels, 0 errors, ${structural.warnings.length} warnings).`
  );

  // 2. Check live Grafana instance reachability
  const healthy = await waitForHealth(grafanaUrl, requireGrafana ? 60_000 : 3_000);
  if (!healthy) {
    const msg = `[Live Grafana API Import Validation] Grafana not reachable at ${grafanaUrl}.`;
    if (requireGrafana) {
      console.error(`${msg} Failing because --require-grafana is set.`);
      process.exit(1);
    }
    console.warn(`${msg} UNVERIFIED locally — run docker compose -f docker-compose.grafana-test.yml up -d.`);
    process.exit(0);
  }

  // 3. Ensure Prometheus datasource exists
  const dsRes = await fetch(`${grafanaUrl}/api/datasources/name/Prometheus`, {
    headers: { Authorization: authHeader },
  });
  let dsUid: string;
  if (dsRes.ok) {
    const existing = (await dsRes.json()) as { uid: string };
    dsUid = existing.uid;
  } else {
    const createDsRes = await fetch(`${grafanaUrl}/api/datasources`, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Prometheus',
        type: 'prometheus',
        url: prometheusUrl,
        access: 'proxy',
        isDefault: true,
      }),
    });
    if (!createDsRes.ok) {
      throw new Error(`Failed to create Prometheus datasource: ${createDsRes.status} ${await createDsRes.text()}`);
    }
    const created = (await createDsRes.json()) as { datasource?: { uid: string }; uid?: string };
    dsUid = created.datasource?.uid || created.uid || '';
  }

  if (!dsUid) {
    throw new Error('Prometheus datasource UID could not be resolved.');
  }
  console.log(`[Live Grafana API Import Validation] Using Prometheus datasource uid=${dsUid}`);

  // 4. Import dashboard via Grafana HTTP API with DS_PROMETHEUS input resolved
  const parsedDashboard = JSON.parse(rawDashboardJson) as Record<string, unknown>;
  const importRes = await fetch(`${grafanaUrl}/api/dashboards/import`, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      dashboard: parsedDashboard,
      overwrite: true,
      inputs: [
        {
          name: 'DS_PROMETHEUS',
          type: 'datasource',
          pluginId: 'prometheus',
          value: dsUid,
        },
      ],
    }),
  });

  if (!importRes.ok) {
    throw new Error(
      `Grafana dashboard import failed: ${importRes.status} ${await importRes.text()}`
    );
  }
  const importBody = (await importRes.json()) as {
    imported?: boolean;
    uid?: string;
    pluginId?: string;
    title?: string;
  };
  const importedUid = importBody.uid || String(parsedDashboard.uid);

  // 5. Fetch imported dashboard back from Grafana API and verify every contract
  const getRes = await fetch(`${grafanaUrl}/api/dashboards/uid/${importedUid}`, {
    headers: { Authorization: authHeader },
  });
  if (!getRes.ok) {
    throw new Error(`Failed to retrieve imported dashboard ${importedUid}: ${getRes.status}`);
  }
  const stored = (await getRes.json()) as {
    dashboard: {
      uid: string;
      schemaVersion: number;
      templating?: { list?: Array<{ name: string; type: string; definition?: string; datasource?: { uid?: string } }> };
      panels: Array<{
        title: string;
        datasource?: { type?: string; uid?: string };
        gridPos: { x: number; y: number; w: number; h: number };
        fieldConfig?: {
          defaults?: {
            unit?: string;
            thresholds?: { steps?: Array<{ value: number | null }> };
          };
        };
        targets?: Array<{ expr?: string; datasource?: { uid?: string } }>;
      }>;
    };
  };

  const dash = stored.dashboard;
  if (!dash.panels || dash.panels.length === 0) {
    throw new Error('Imported dashboard contains 0 panels.');
  }

  // Verify variable
  const nsVar = dash.templating?.list?.find((v) => v.name === 'namespace');
  if (!nsVar || nsVar.type !== 'query' || nsVar.datasource?.uid !== dsUid) {
    throw new Error('Dashboard variable "namespace" missing or datasource UID mismatch after import.');
  }

  // Verify every panel
  for (const panel of dash.panels) {
    if (panel.datasource?.uid !== dsUid) {
      throw new Error(`Panel "${panel.title}" datasource UID mismatch: expected ${dsUid}, got ${panel.datasource?.uid}`);
    }
    const { x, y, w, h } = panel.gridPos;
    if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 24) {
      throw new Error(`Panel "${panel.title}" has invalid gridPos: ${JSON.stringify(panel.gridPos)}`);
    }
    if (!panel.fieldConfig?.defaults?.unit) {
      throw new Error(`Panel "${panel.title}" missing unit after import.`);
    }
    const steps = panel.fieldConfig.defaults.thresholds?.steps ?? [];
    if (steps.length > 0 && steps[0].value !== null) {
      throw new Error(`Panel "${panel.title}" base threshold step is not null.`);
    }
    if (!panel.targets || panel.targets.length === 0) {
      throw new Error(`Panel "${panel.title}" has no targets after import.`);
    }
    for (const t of panel.targets) {
      if (!t.expr || !t.expr.trim()) {
        throw new Error(`Panel "${panel.title}" has empty target expr after import.`);
      }
      if (t.datasource?.uid !== dsUid) {
        throw new Error(`Panel "${panel.title}" target datasource UID mismatch.`);
      }
    }
  }

  console.log(
    `[Live Grafana API Import Validation] PASSED — imported uid="${importedUid}" (${dash.panels.length} panels, namespace variable, datasource refs, units, thresholds, gridPos, targets verified).`
  );
}

main().catch((err) => {
  console.error('[Live Grafana API Import Validation] FAILED:', err);
  process.exit(1);
});
