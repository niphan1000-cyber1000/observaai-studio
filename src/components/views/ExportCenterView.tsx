import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import type {
  AlertRuleConfig,
  GrafanaDashboardConfig,
  PromQLGenerationResult,
  SimulationSnapshot,
} from '../../types/observability';
import {
  buildGrafanaDashboardJson,
  buildIncidentMarkdownReport,
  buildPrometheusAlertYaml,
  buildPromqlPackMarkdown,
} from '../../utils/generators';
import { SCENARIO_META } from '../../utils/simulation';
import { downloadTextFile } from '../../utils/download';
import { CodePanel } from '../ui/CodePanel';

type ExportTab = 'json' | 'yaml' | 'markdown';

interface ExportCenterViewProps {
  snapshot: SimulationSnapshot;
  dashboardConfig: GrafanaDashboardConfig;
  alertRules: AlertRuleConfig[];
  savedQueries: PromQLGenerationResult[];
}

export function ExportCenterView({
  snapshot,
  dashboardConfig,
  alertRules,
  savedQueries,
}: ExportCenterViewProps) {
  const [activeTab, setActiveTab] = useState<ExportTab>('json');

  const grafanaJson = useMemo(
    () => buildGrafanaDashboardJson(dashboardConfig),
    [dashboardConfig]
  );

  const alertYaml = useMemo(
    () => buildPrometheusAlertYaml(alertRules),
    [alertRules]
  );

  const combinedMarkdown = useMemo(() => {
    const incidentMd = buildIncidentMarkdownReport(
      snapshot.incidents[0],
      SCENARIO_META[snapshot.scenario].label
    );
    const queryPackMd = buildPromqlPackMarkdown(savedQueries);
    return savedQueries.length > 0 ? `${incidentMd}\n---\n\n${queryPackMd}` : incidentMd;
  }, [snapshot, savedQueries]);

  const handleDownloadAll = () => {
    downloadTextFile(
      `${dashboardConfig.uid || 'observaai-dashboard'}.json`,
      grafanaJson,
      'application/json;charset=utf-8'
    );
    downloadTextFile(
      'prometheus-alerts.yml',
      alertYaml,
      'text/yaml;charset=utf-8'
    );
    downloadTextFile(
      'observaai-incident-and-queries.md',
      combinedMarkdown,
      'text/markdown;charset=utf-8'
    );
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-800 pb-5">
        <div className="space-y-1">
          <h2 className="text-2xl font-semibold text-slate-100 tracking-tight">
            Export Center
          </h2>
          <p className="text-sm text-slate-400">
            Download generated Grafana JSON, Prometheus YAML alert rules, and Markdown reports directly in your browser
          </p>
        </div>
        <button
          type="button"
          onClick={handleDownloadAll}
          className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-medium bg-orange-600 hover:bg-orange-500 text-white rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          Download All Files
        </button>
      </div>

      {/* Artifact summary grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => setActiveTab('json')}
          className={`text-left p-5 rounded-lg border transition-colors cursor-pointer space-y-1 ${
            activeTab === 'json'
              ? 'bg-slate-800/60 border-orange-500/60'
              : 'bg-[#0f172a] border-slate-800 hover:border-slate-700'
          }`}
        >
          <p className="text-xs font-mono text-orange-400">JSON</p>
          <p className="text-sm font-semibold text-slate-100">Grafana Dashboard</p>
          <p className="text-xs text-slate-400">
            {dashboardConfig.panels.filter((p) => p.enabled).length} enabled panels · schemaVersion 39
          </p>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('yaml')}
          className={`text-left p-5 rounded-lg border transition-colors cursor-pointer space-y-1 ${
            activeTab === 'yaml'
              ? 'bg-slate-800/60 border-orange-500/60'
              : 'bg-[#0f172a] border-slate-800 hover:border-slate-700'
          }`}
        >
          <p className="text-xs font-mono text-cyan-400">YAML</p>
          <p className="text-sm font-semibold text-slate-100">Prometheus Alert Rules</p>
          <p className="text-xs text-slate-400">
            {alertRules.length} rules ready for promtool check
          </p>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('markdown')}
          className={`text-left p-5 rounded-lg border transition-colors cursor-pointer space-y-1 ${
            activeTab === 'markdown'
              ? 'bg-slate-800/60 border-orange-500/60'
              : 'bg-[#0f172a] border-slate-800 hover:border-slate-700'
          }`}
        >
          <p className="text-xs font-mono text-emerald-400">Markdown</p>
          <p className="text-sm font-semibold text-slate-100">Incident Report &amp; Queries</p>
          <p className="text-xs text-slate-400">
            {snapshot.incidents[0].id} + {savedQueries.length} saved PromQL queries
          </p>
        </button>
      </div>

      {/* Code Preview */}
      {activeTab === 'json' && (
        <CodePanel
          title={`${dashboardConfig.uid || 'observaai-dashboard'}.json`}
          languageLabel="Grafana JSON"
          code={grafanaJson}
          filename={`${dashboardConfig.uid || 'observaai-dashboard'}.json`}
          mimeType="application/json;charset=utf-8"
          maxHeightClass="max-h-[560px]"
        />
      )}

      {activeTab === 'yaml' && (
        <CodePanel
          title="prometheus-alerts.yml"
          languageLabel="Prometheus YAML"
          code={alertYaml}
          filename="prometheus-alerts.yml"
          mimeType="text/yaml;charset=utf-8"
          maxHeightClass="max-h-[560px]"
        />
      )}

      {activeTab === 'markdown' && (
        <CodePanel
          title="observaai-report.md"
          languageLabel="Markdown"
          code={combinedMarkdown}
          filename="observaai-incident-and-queries.md"
          mimeType="text/markdown;charset=utf-8"
          maxHeightClass="max-h-[560px]"
        />
      )}
    </div>
  );
}
