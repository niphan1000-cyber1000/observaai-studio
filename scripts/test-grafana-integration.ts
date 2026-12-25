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

const REPRESENTATIVE_QUERIES: Array<{ refId: string; label: string; expr: string }> = [
  {
    refId: 'Q1',
    label: 'Memory Utilization (%)',
    expr: '100 * (1 - (node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes))',
  },
  {
    refId: 'Q2',
    label: 'Memory Available (bytes)',
    expr: 'node_memory_MemAvailable_bytes',
  },
  {
    refId: 'Q3',
    label: 'Disk Available (bytes)',
    expr: 'node_filesystem_avail_bytes{fstype!~"tmpfs|overlay"}',
  },
  {
    refId: 'Q4',
    label: 'Kubernetes Pods by Phase',
    expr: 'sum by (phase) (kube_pod_status_phase == 1)',
  },
  {
    refId: 'Q5',
    label: 'Node CPU Utilization (%)',
    expr: '100 * (1 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[1m])))',
  },
  {
    refId: 'Q6',
    label: 'HTTP 5xx Error Rate (%)',
    expr: '100 * (sum(rate(http_requests_total{status=~"5.."}[1m])) / sum(rate(http_requests_total[1m])))',
  },
];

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

async function waitForQueryData(
  dsUid: string,
  expr: string,
  timeoutMs = 30_000
): Promise<{ frameCount: number; valueCount: number }> {
  const start = Date.now();
  let lastError = 'no frames returned';

  while (Date.now() - start < timeoutMs) {
    const now = Date.now();
    const res = await fetch(`${grafanaUrl}/api/ds/query`, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        queries: [
          {
            refId: 'A',
            datasource: { type: 'prometheus', uid: dsUid },
            expr,
            instant: true,
            range: false,
          },
        ],
        from: String(now - 5 * 60 * 1000),
        to: String(now),
      }),
    });

    if (!res.ok) {
      lastError = `HTTP ${res.status}: ${await res.text()}`;
    } else {
      const body = (await res.json()) as {
        results?: Record<
          string,
          {
            error?: string;
            status?: number;
            frames?: Array<{ data?: { values?: unknown[][] } }>;
          }
        >;
      };
      const result = body.results?.A;
      if (result?.error) {
        lastError = result.error;
      } else {
        const frames = result?.frames || [];
        const valueCount = frames.reduce(
          (acc, f) => acc + (f.data?.values?.[0]?.length || 0),
          0
        );
        if (frames.length > 0 && valueCount > 0) {
          return { frameCount: frames.length, valueCount };
        }
        lastError = `frames=${frames.length}, values=${valueCount} (waiting for Prometheus scrape samples)`;
      }
    }
    await new Promise((r) => setTimeout(r, 2000));
  }

  throw new Error(`Query "${expr}" failed or returned empty data: ${lastError}`);
}

async function main() {
  // PHASE 1: Structural Validation (local JSON schema check only)
  const rawDashboardJson = buildGrafanaDashboardJson(DEFAULT_DASHBOARD_CONFIG);
  const structural = validateGrafanaDashboardJson(rawDashboardJson);
  if (!structural.valid) {
    console.error('[1/3 Structural Validation] FAILED:', structural.errors);
    process.exit(1);
  }
  console.log(
    `[1/3 Structural Validation] PASSED (${structural.panelCount} panels, 0 errors, ${structural.warnings.length} warnings).`
  );

  // Check live Grafana instance reachability
  const healthy = await waitForHealth(grafanaUrl, requireGrafana ? 60_000 : 3_000);
  if (!healthy) {
    const msg = `[2/3 Live Grafana API Import Validation] Grafana not reachable at ${grafanaUrl}.`;
    if (requireGrafana) {
      console.error(`${msg} Failing because --require-grafana is set.`);
      console.error('[3/3 Live Grafana Datasource Query Execution] SKIPPED (Grafana unreachable).');
      process.exit(1);
    }
    console.warn(`${msg} UNVERIFIED locally — run docker compose -f docker-compose.grafana-test.yml up -d --wait.`);
    console.warn('[3/3 Live Grafana Datasource Query Execution] UNVERIFIED locally.');
    console.warn('Note: Browser rendering validation is NOT performed by test:grafana (use Playwright E2E).');
    process.exit(0);
  }

  // Ensure Prometheus datasource exists & verify connectivity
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
      throw new Error(
        `Failed to create Prometheus datasource: ${createDsRes.status} ${await createDsRes.text()}`
      );
    }
    const created = (await createDsRes.json()) as { datasource?: { uid: string }; uid?: string };
    dsUid = created.datasource?.uid || created.uid || '';
  }
  if (!dsUid) throw new Error('Prometheus datasource UID could not be resolved.');

  const dsHealthRes = await fetch(`${grafanaUrl}/api/datasources/uid/${dsUid}/health`, {
    headers: { Authorization: authHeader },
  });
  if (!dsHealthRes.ok) {
    throw new Error(
      `Grafana datasource connectivity check failed: HTTP ${dsHealthRes.status} ${await dsHealthRes.text()}`
    );
  }
  console.log(`[2/3 Live Grafana API Import Validation] Datasource uid=${dsUid} connectivity OK.`);

  // PHASE 2: Live Grafana Dashboard API Import Validation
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
    throw new Error(`Grafana dashboard import failed: ${importRes.status} ${await importRes.text()}`);
  }
  const importBody = (await importRes.json()) as { uid?: string };
  const importedUid = importBody.uid || String(parsedDashboard.uid);

  const getRes = await fetch(`${grafanaUrl}/api/dashboards/uid/${importedUid}`, {
    headers: { Authorization: authHeader },
  });
  if (!getRes.ok) {
    throw new Error(`Failed to fetch imported dashboard ${importedUid}: HTTP ${getRes.status}`);
  }
  const stored = (await getRes.json()) as {
    dashboard: {
      templating?: { list?: Array<{ name: string; type: string; datasource?: { uid?: string } }> };
      panels: Array<{
        title: string;
        datasource?: { uid?: string };
        gridPos: { x: number; y: number; w: number; h: number };
        fieldConfig?: { defaults?: { unit?: string; thresholds?: { steps?: Array<{ value: number | null }> } } };
        targets?: Array<{ expr?: string; datasource?: { uid?: string } }>;
      }>;
    };
  };

  const dash = stored.dashboard;
  if (!dash.panels || dash.panels.length === 0) throw new Error('Imported dashboard has 0 panels.');
  const nsVar = dash.templating?.list?.find((v) => v.name === 'namespace');
  if (!nsVar || nsVar.type !== 'query' || nsVar.datasource?.uid !== dsUid) {
    throw new Error('Dashboard variable "namespace" missing or datasource mismatch after import.');
  }
  for (const panel of dash.panels) {
    if (panel.datasource?.uid !== dsUid) throw new Error(`Panel "${panel.title}" datasource UID mismatch.`);
    const { x, y, w, h } = panel.gridPos;
    if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 24) {
      throw new Error(`Panel "${panel.title}" has invalid gridPos.`);
    }
    if (!panel.fieldConfig?.defaults?.unit) throw new Error(`Panel "${panel.title}" missing unit.`);
    const steps = panel.fieldConfig.defaults.thresholds?.steps ?? [];
    if (steps.length > 0 && steps[0].value !== null) {
      throw new Error(`Panel "${panel.title}" base threshold step must be null.`);
    }
    if (!panel.targets || panel.targets.length === 0) throw new Error(`Panel "${panel.title}" has no targets.`);
    for (const t of panel.targets) {
      if (!t.expr?.trim()) throw new Error(`Panel "${panel.title}" has empty target expr.`);
      if (t.datasource?.uid !== dsUid) throw new Error(`Panel "${panel.title}" target datasource UID mismatch.`);
    }
  }
  console.log(
    `[2/3 Live Grafana API Import Validation] PASSED — imported uid="${importedUid}" (${dash.panels.length} panels verified).`
  );

  // PHASE 3: Live Grafana Datasource Query Execution (distinct from import!)
  for (const q of REPRESENTATIVE_QUERIES) {
    const res = await waitForQueryData(dsUid, q.expr);
    console.log(
      `[3/3 Query OK] ${q.refId} (${q.label}): frames=${res.frameCount}, points=${res.valueCount}`
    );
  }
  console.log(
    `[3/3 Live Grafana Datasource Query Execution] PASSED (${REPRESENTATIVE_QUERIES.length}/${REPRESENTATIVE_QUERIES.length} queries returned live data from Prometheus).`
  );
  console.log(
    'Note: Browser UI rendering of Grafana panels is NOT validated by this script (run Playwright E2E separately).'
  );
}

main().catch((err) => {
  console.error('[Grafana Integration] FAILED:', err);
  process.exit(1);
});
