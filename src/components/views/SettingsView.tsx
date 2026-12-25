import { useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Lock,
  RotateCcw,
  Server,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type { PersistedDemoState } from '../../types/observability';
import {
  buildProjectExportJson,
  validateAndParseProjectImport,
} from '../../utils/schemas';
import { downloadTextFile } from '../../utils/download';
import { CodePanel } from '../ui/CodePanel';

const ARCHITECTURE_DIAGRAM = `GitHub Pages (Static Frontend)
├── React + TypeScript + Vite (base: './')
├── ObservaAI Studio UI & Recharts Views
├── Client-Side Simulation Engine (Demo Mode)
└── JSON / YAML / Markdown Export Generator
        │
        ▼  (HTTPS + Auth Token — future v0.6+)
Secure Backend Proxy (Separate Deployment)
├── GEMINI_API_KEY (server-side env only)
├── Prometheus HTTP API Proxy (/api/v1/query_range)
├── Grafana Provisioning API Proxy
└── RBAC & Audit Logging`;

interface SettingsViewProps {
  currentDemoState: PersistedDemoState;
  storageWarnings: string[];
  savedQueriesCount: number;
  alertRulesCount: number;
  panelCount: number;
  onImportDemoState: (state: PersistedDemoState) => void;
  onResetDemoData: () => void;
}

export function SettingsView({
  currentDemoState,
  storageWarnings,
  savedQueriesCount,
  alertRulesCount,
  panelCount,
  onImportDemoState,
  onResetDemoData,
}: SettingsViewProps) {
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [importSuccess, setImportSuccess] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleExportProjectConfig = () => {
    setImportErrors([]);
    try {
      const jsonText = buildProjectExportJson(currentDemoState);
      downloadTextFile(
        'observaai-project-config.json',
        jsonText,
        'application/json;charset=utf-8'
      );
      setImportSuccess('Exported validated non-secret project configuration JSON.');
    } catch (err) {
      setImportErrors([
        `Failed to export configuration: ${err instanceof Error ? err.message : String(err)}`,
      ]);
    }
  };

  const handleImportFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportSuccess('');
    setImportErrors([]);

    try {
      const text = await file.text();
      const result = validateAndParseProjectImport(text);
      if (!result.valid || !result.state) {
        setImportErrors(result.errors);
        return;
      }
      onImportDemoState(result.state);
      setImportSuccess(
        `Imported "${file.name}" (${result.state.savedQueries.length} saved queries, ${result.state.dashboardConfig.panels.length} panels, ${result.state.alertRules.length} alert rules).`
      );
    } catch (err) {
      setImportErrors([
        `Unable to read selected file: ${err instanceof Error ? err.message : String(err)}`,
      ]);
    }
  };

  return (
    <div className="space-y-8">
      <div className="border-b border-slate-800 pb-5 space-y-1">
        <h2 className="text-2xl font-semibold text-slate-100 tracking-tight">
          Data Sources &amp; Security Settings
        </h2>
        <p className="text-sm text-slate-400">
          GitHub Pages compatible static mode · No secrets or API keys are stored or requested in frontend code
        </p>
      </div>

      {storageWarnings.length > 0 && (
        <div
          role="alert"
          className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-4 flex items-start gap-2.5 text-xs text-amber-200"
        >
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold">Local Storage Recovery Notice</p>
            <ul className="list-disc list-inside space-y-0.5 text-amber-200/90">
              {storageWarnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="bg-[#0f172a] border border-slate-800 rounded-lg p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-slate-100 font-semibold text-sm">
            <Server className="w-4 h-4 text-orange-400" aria-hidden="true" />
            Prometheus Connector
          </div>
          <p className="text-xs font-medium text-amber-400">Disconnected — Demo Mode</p>
          <p className="text-xs text-slate-400 leading-relaxed">
            Direct browser connections to internal Prometheus servers are intentionally disabled to avoid CORS exposure and credential leaks on GitHub Pages.
          </p>
        </section>

        <section className="bg-[#0f172a] border border-slate-800 rounded-lg p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-slate-100 font-semibold text-sm">
            <Lock className="w-4 h-4 text-cyan-400" aria-hidden="true" />
            Grafana API Proxy
          </div>
          <p className="text-xs font-medium text-amber-400">Disconnected — Export Only</p>
          <p className="text-xs text-slate-400 leading-relaxed">
            Generate Grafana v39 JSON dashboards locally and import them manually via Dashboards &rarr; Import in your Grafana workspace.
          </p>
        </section>

        <section className="bg-[#0f172a] border border-slate-800 rounded-lg p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-slate-100 font-semibold text-sm">
            <ShieldCheck className="w-4 h-4 text-emerald-400" aria-hidden="true" />
            API Key Protection
          </div>
          <p className="text-xs font-medium text-emerald-400">Enforced</p>
          <p className="text-xs text-slate-400 leading-relaxed">
            No Gemini API keys, Grafana service tokens, or Prometheus passwords are accepted in the browser UI, stored in localStorage, or bundled into static assets.
          </p>
        </section>
      </div>

      {/* Local Storage Persistence, Import/Export & Reset */}
      <section className="bg-[#0f172a] border border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-slate-100">
              Local Browser Storage &amp; Project Config (Non-Secret)
            </h3>
            <p className="text-xs text-slate-400">
              Validated with strict Zod schemas in <code className="font-mono text-slate-300">localStorage</code>: scenario selection, {savedQueriesCount} saved PromQL {savedQueriesCount === 1 ? 'query' : 'queries'}, {panelCount} dashboard panels, and {alertRulesCount} alert rules.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="sr-only"
              aria-label="Import project configuration JSON file"
              onChange={handleImportFileChange}
            />
            <button
              type="button"
              onClick={handleExportProjectConfig}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Export Config (.json)
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-medium text-cyan-300 bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              Import Config (.json)
            </button>

            {!confirmingReset ? (
              <button
                type="button"
                onClick={() => setConfirmingReset(true)}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-medium text-red-300 bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Reset Demo Data
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onResetDemoData();
                    setConfirmingReset(false);
                    setImportErrors([]);
                    setImportSuccess('');
                  }}
                  className="h-9 px-3.5 text-xs font-medium text-white bg-red-600 hover:bg-red-500 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  Confirm Reset
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingReset(false)}
                  className="h-9 px-3 text-xs font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  Cancel
                </button>
              </>
            )}
          </div>
        </div>

        {importSuccess && (
          <div
            role="status"
            className="flex items-start gap-2 text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-md p-3"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{importSuccess}</span>
          </div>
        )}

        {importErrors.length > 0 && (
          <div
            role="alert"
            className="space-y-1 text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-md p-3"
          >
            <p className="font-semibold">Configuration import rejected:</p>
            <ul className="list-disc list-inside space-y-0.5">
              {importErrors.map((err, i) => (
                <li key={i} className="font-mono text-[11px]">
                  {err}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className="space-y-4">
        <CodePanel
          title="Recommended Production Architecture"
          languageLabel="Architecture"
          code={ARCHITECTURE_DIAGRAM}
        />
      </section>

      <section className="bg-[#0f172a] border border-slate-800 rounded-lg p-5 space-y-4">
        <h3 className="text-sm font-semibold text-slate-100">GitHub Pages Deployment Checklist</h3>
        <ol className="space-y-2 text-xs text-slate-300 leading-relaxed list-decimal list-inside">
          <li>
            Vite is configured with <code className="font-mono text-cyan-300">base: process.env.VITE_BASE_PATH || './'</code> so relative assets load properly on repo subpaths.
          </li>
          <li>
            Navigation uses URL hash state (<code className="font-mono text-cyan-300">#overview</code>, <code className="font-mono text-cyan-300">#promql</code>, etc.) so direct links never trigger 404 responses on GitHub Pages.
          </li>
          <li>
            GitHub Actions (<code className="font-mono text-cyan-300">ci.yml</code>, <code className="font-mono text-cyan-300">security.yml</code>, and <code className="font-mono text-cyan-300">deploy-pages.yml</code>) gate Pages deployment behind type-checking, unit tests, authoritative <code className="font-mono text-cyan-300">promtool</code> checks, Grafana Docker import validation, dependency audit, and build.
          </li>
          <li>
            To enable live Gemini analysis and real Prometheus/Grafana queries later, deploy a separate authenticated backend service and route browser requests to it over HTTPS.
          </li>
        </ol>
      </section>
    </div>
  );
}
