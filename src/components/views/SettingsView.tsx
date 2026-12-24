import { Lock, Server, ShieldCheck } from 'lucide-react';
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

export function SettingsView() {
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
            No Gemini API keys, Grafana service tokens, or Prometheus passwords are accepted in the browser UI or bundled into static assets.
          </p>
        </section>
      </div>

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
            A GitHub Actions workflow is included at <code className="font-mono text-cyan-300">.github/workflows/deploy-pages.yml</code> to type-check, build, and publish <code className="font-mono text-cyan-300">dist/</code> automatically on push to <code className="font-mono text-cyan-300">main</code>.
          </li>
          <li>
            To enable live Gemini analysis and real Prometheus/Grafana queries later, deploy a separate authenticated backend service and route browser requests to it over HTTPS.
          </li>
        </ol>
      </section>
    </div>
  );
}
