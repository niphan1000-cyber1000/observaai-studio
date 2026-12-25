import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Plus, Trash2, XCircle } from 'lucide-react';
import type {
  GrafanaDashboardConfig,
  GrafanaPanelConfig,
  GrafanaPanelType,
} from '../../types/observability';
import {
  buildGrafanaDashboardJson,
  validateGrafanaDashboardJson,
} from '../../utils/generators';
import { CodePanel } from '../ui/CodePanel';

interface DashboardBuilderViewProps {
  config: GrafanaDashboardConfig;
  onChange: (next: GrafanaDashboardConfig) => void;
}

export function DashboardBuilderView({ config, onChange }: DashboardBuilderViewProps) {
  const [newTitle, setNewTitle] = useState('');
  const [newType, setNewType] = useState<GrafanaPanelType>('timeseries');
  const [newPromql, setNewPromql] = useState('');
  const [newUnit, setNewUnit] = useState('percent');
  const [formError, setFormError] = useState('');

  const generatedJson = useMemo(() => buildGrafanaDashboardJson(config), [config]);
  const validation = useMemo(
    () => validateGrafanaDashboardJson(generatedJson),
    [generatedJson]
  );
  const enabledCount = config.panels.filter((p) => p.enabled).length;

  const togglePanel = (id: string) => {
    onChange({
      ...config,
      panels: config.panels.map((p) => (p.id === id ? { ...p, enabled: !p.enabled } : p)),
    });
  };

  const removePanel = (id: string) => {
    onChange({
      ...config,
      panels: config.panels.filter((p) => p.id !== id),
    });
  };

  const addPanel = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newPromql.trim()) {
      setFormError('Both panel title and PromQL query are required.');
      return;
    }
    setFormError('');
    const panel: GrafanaPanelConfig = {
      id: `panel-${Date.now().toString(36)}`,
      title: newTitle.trim(),
      type: newType,
      promql: newPromql.trim(),
      legendFormat: '{{instance}}',
      unit: newUnit,
      gridW: newType === 'stat' ? 6 : 12,
      gridH: newType === 'stat' ? 5 : 8,
      description: 'Custom panel created in ObservaAI Studio.',
      enabled: true,
    };
    onChange({ ...config, panels: [...config.panels, panel] });
    setNewTitle('');
    setNewPromql('');
  };

  return (
    <div className="space-y-8">
      <div className="border-b border-slate-800 pb-5 space-y-1">
        <h2 className="text-2xl font-semibold text-slate-100 tracking-tight">
          Grafana Dashboard JSON Builder
        </h2>
        <p className="text-sm text-slate-400">
          Schema v39 importable JSON generator · Local schema checks included (verify final import inside your Grafana instance)
        </p>
      </div>

      {/* Metadata settings */}
      <section className="bg-[#0f172a] border border-slate-800 rounded-lg p-5 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="space-y-1.5">
          <label htmlFor="dash-title" className="block text-xs font-medium text-slate-400">
            Dashboard Title
          </label>
          <input
            id="dash-title"
            type="text"
            value={config.title}
            onChange={(e) => onChange({ ...config, title: e.target.value })}
            className="w-full h-9 px-3 text-sm bg-[#090e1a] border border-slate-700 rounded-md text-slate-100"
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="dash-ds" className="block text-xs font-medium text-slate-400">
            Datasource Label
          </label>
          <input
            id="dash-ds"
            type="text"
            value={config.datasourceName}
            onChange={(e) => onChange({ ...config, datasourceName: e.target.value })}
            className="w-full h-9 px-3 text-sm bg-[#090e1a] border border-slate-700 rounded-md text-slate-100"
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="dash-refresh" className="block text-xs font-medium text-slate-400">
            Auto-Refresh Interval
          </label>
          <select
            id="dash-refresh"
            value={config.refreshInterval}
            onChange={(e) => onChange({ ...config, refreshInterval: e.target.value })}
            className="w-full h-9 px-3 text-sm bg-[#090e1a] border border-slate-700 rounded-md text-slate-100 cursor-pointer"
          >
            <option value="10s">10s</option>
            <option value="30s">30s</option>
            <option value="1m">1m</option>
            <option value="5m">5m</option>
          </select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="dash-time" className="block text-xs font-medium text-slate-400">
            Default Time Window
          </label>
          <select
            id="dash-time"
            value={config.timeFrom}
            onChange={(e) => onChange({ ...config, timeFrom: e.target.value })}
            className="w-full h-9 px-3 text-sm bg-[#090e1a] border border-slate-700 rounded-md text-slate-100 cursor-pointer"
          >
            <option value="now-15m">Last 15 minutes</option>
            <option value="now-1h">Last 1 hour</option>
            <option value="now-6h">Last 6 hours</option>
            <option value="now-24h">Last 24 hours</option>
          </select>
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-6 space-y-6">
          {/* Panel list */}
          <section className="bg-[#0f172a] border border-slate-800 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-100">
                Panels ({enabledCount} enabled / {config.panels.length} total)
              </h3>
              <span className="text-xs text-slate-500">Toggle to include in JSON</span>
            </div>
            {config.panels.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-slate-400">
                No panels configured yet. Use the form below to add your first panel.
              </div>
            ) : (
              <ul className="divide-y divide-slate-800">
                {config.panels.map((panel) => (
                  <li
                    key={panel.id}
                    className="px-5 py-3.5 flex items-start justify-between gap-4 hover:bg-slate-800/30"
                  >
                    <label className="flex items-start gap-3 min-w-0 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={panel.enabled}
                        onChange={() => togglePanel(panel.id)}
                        className="mt-1 accent-orange-500 cursor-pointer"
                      />
                      <div className="min-w-0 space-y-1">
                        <p className="text-sm font-medium text-slate-100">{panel.title}</p>
                        <p className="text-xs text-slate-400">
                          {panel.type} · {panel.gridW}x{panel.gridH} grid · unit {panel.unit}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 truncate max-w-md">
                          {panel.promql}
                        </p>
                      </div>
                    </label>
                    <button
                      type="button"
                      onClick={() => removePanel(panel.id)}
                      aria-label={`Remove panel ${panel.title}`}
                      className="p-1.5 text-slate-500 hover:text-red-400 transition-colors shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Add panel form */}
          <form
            onSubmit={addPanel}
            className="bg-[#0f172a] border border-slate-800 rounded-lg p-5 space-y-4"
          >
            <h3 className="text-sm font-semibold text-slate-100">Add Custom Panel</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label htmlFor="new-panel-title" className="text-xs text-slate-400">
                  Panel Title
                </label>
                <input
                  id="new-panel-title"
                  maxLength={200}
                  type="text"
                  value={newTitle}
                  aria-invalid={Boolean(formError)}
                  onChange={(e) => {
                    setNewTitle(e.target.value);
                    if (formError) setFormError('');
                  }}
                  placeholder="e.g. Redis Cache Hit Ratio"
                  className="w-full h-9 px-3 text-xs bg-[#090e1a] border border-slate-700 rounded-md text-slate-100 placeholder:text-slate-500"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="new-panel-type" className="text-xs text-slate-400">
                  Visualization
                </label>
                <select
                  id="new-panel-type"
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as GrafanaPanelType)}
                  className="w-full h-9 px-2.5 text-xs bg-[#090e1a] border border-slate-700 rounded-md text-slate-100 cursor-pointer"
                >
                  <option value="timeseries">timeseries</option>
                  <option value="stat">stat</option>
                  <option value="gauge">gauge</option>
                  <option value="barchart">barchart</option>
                  <option value="table">table</option>
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="new-panel-unit" className="text-xs text-slate-400">
                  Grafana Unit
                </label>
                <select
                  id="new-panel-unit"
                  value={newUnit}
                  onChange={(e) => setNewUnit(e.target.value)}
                  className="w-full h-9 px-2.5 text-xs font-mono bg-[#090e1a] border border-slate-700 rounded-md text-slate-100 cursor-pointer"
                >
                  <option value="percent">percent</option>
                  <option value="s">s</option>
                  <option value="ms">ms</option>
                  <option value="short">short</option>
                  <option value="Mbits">Mbits</option>
                  <option value="bytes">bytes</option>
                  <option value="reqps">reqps</option>
                </select>
              </div>
            </div>
            <div className="space-y-1">
              <label htmlFor="new-panel-promql" className="text-xs text-slate-400">
                PromQL Expression
              </label>
              <input
                id="new-panel-promql"
                  maxLength={4000}
                type="text"
                value={newPromql}
                aria-invalid={Boolean(formError)}
                onChange={(e) => {
                  setNewPromql(e.target.value);
                  if (formError) setFormError('');
                }}
                placeholder="e.g. rate(redis_keyspace_hits_total[5m])"
                className="w-full h-9 px-3 text-xs font-mono bg-[#090e1a] border border-slate-700 rounded-md text-slate-100 placeholder:text-slate-500"
              />
            </div>
            {formError && (
              <p role="alert" className="text-xs text-red-400">
                {formError}
              </p>
            )}
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-orange-600 hover:bg-orange-500 text-white rounded-md transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Add Panel to Dashboard
            </button>
          </form>
        </div>

        {/* Live JSON Output + Schema Validation */}
        <div className="xl:col-span-6 space-y-4">
          <div className="bg-[#0f172a] border border-slate-800 rounded-lg px-4 py-3 space-y-1.5">
            {validation.valid ? (
              <p className="flex items-center gap-2 text-xs text-emerald-400">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                Local schema check passed ({validation.panelCount} enabled panels, DS_PROMETHEUS refs verified).
              </p>
            ) : (
              validation.errors.map((err) => (
                <p key={err} className="flex items-center gap-2 text-xs text-red-400">
                  <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {err}
                </p>
              ))
            )}
            {validation.warnings.map((w) => (
              <p key={w} className="flex items-center gap-2 text-xs text-amber-400">
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                {w}
              </p>
            ))}
          </div>

          <CodePanel
            title={`${config.title} (schemaVersion 39)`}
            languageLabel="Grafana JSON"
            code={generatedJson}
            filename={`${config.uid || 'observaai-dashboard'}.json`}
            mimeType="application/json;charset=utf-8"
            maxHeightClass="max-h-[600px]"
          />
        </div>
      </div>
    </div>
  );
}
