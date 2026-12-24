import { useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CheckSquare, Download, Square } from 'lucide-react';
import type { SimulationSnapshot } from '../../types/observability';
import { SCENARIO_META } from '../../utils/simulation';
import { buildIncidentMarkdownReport } from '../../utils/generators';
import { downloadTextFile } from '../../utils/download';
import { SeverityText } from '../ui/StatusText';
import { CodePanel } from '../ui/CodePanel';

interface IncidentAnalysisViewProps {
  snapshot: SimulationSnapshot;
}

export function IncidentAnalysisView({ snapshot }: IncidentAnalysisViewProps) {
  const [selectedId, setSelectedId] = useState<string>(snapshot.incidents[0].id);
  const [completedActions, setCompletedActions] = useState<Record<string, boolean>>({});

  const incident =
    snapshot.incidents.find((inc) => inc.id === selectedId) ?? snapshot.incidents[0];

  const markdownReport = buildIncidentMarkdownReport(
    incident,
    SCENARIO_META[snapshot.scenario].label
  );

  const toggleAction = (key: string) => {
    setCompletedActions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-800 pb-5">
        <div className="space-y-1">
          <h2 className="text-2xl font-semibold text-slate-100 tracking-tight">
            AI Incident Analysis
          </h2>
          <p className="text-sm text-slate-400">
            Simulated AI Root Cause Analysis · Correlated signals derived from active {SCENARIO_META[snapshot.scenario].label} metrics
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            downloadTextFile(
              `${incident.id.toLowerCase()}-report.md`,
              markdownReport,
              'text/markdown;charset=utf-8'
            )
          }
          className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-medium bg-orange-600 hover:bg-orange-500 text-white rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          Export Report (.md)
        </button>
      </div>

      {/* Incident selector strip */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {snapshot.incidents.map((item) => {
          const active = item.id === incident.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSelectedId(item.id)}
              className={`text-left p-4 rounded-lg border transition-colors cursor-pointer space-y-2 ${
                active
                  ? 'bg-slate-800/60 border-orange-500/60'
                  : 'bg-[#0f172a] border-slate-800 hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-mono text-slate-400">
                  {item.id} · {item.service} · {item.status}
                </span>
                <SeverityText severity={item.severity} />
              </div>
              <p className="text-sm font-semibold text-slate-100">{item.title}</p>
              <p className="text-xs text-slate-400 line-clamp-2">{item.impactSummary}</p>
            </button>
          );
        })}
      </div>

      {/* Main Analysis View */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-7 space-y-6">
          <section className="bg-[#0f172a] border border-slate-800 rounded-lg p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-100">
                Simulated Root Cause Hypothesis
              </h3>
              <span className="text-xs font-mono text-cyan-400">
                {incident.confidencePercent}% simulated match
              </span>
            </div>
            <p className="text-sm text-slate-300 leading-relaxed">
              {incident.rootCauseHypothesis}
            </p>
            <p className="text-xs text-slate-500 pt-1">
              Note: This correlation is computed deterministically in the browser from mock metrics. Connect a secured Gemini + Prometheus backend before relying on automated RCA in production.
            </p>
          </section>

          <section className="bg-[#0f172a] border border-slate-800 rounded-lg p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-100">
              Correlated Metric Window
            </h3>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={snapshot.overviewSeries} margin={{ top: 8, right: 16, left: -16, bottom: 0 }}>
                  <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="time"
                    minTickGap={42}
                    interval="preserveStartEnd"
                    stroke="#64748b"
                    tick={{ fill: '#94a3b8', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    stroke="#64748b"
                    tick={{ fill: '#94a3b8', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      border: '1px solid #334155',
                      borderRadius: '6px',
                      fontSize: '12px',
                      fontFamily: 'JetBrains Mono, monospace',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey={snapshot.scenario === 'memory_leak' ? 'memory' : snapshot.scenario === 'api_outage' ? 'errorRate' : 'cpu'}
                    name={
                      snapshot.scenario === 'memory_leak'
                        ? 'Memory %'
                        : snapshot.scenario === 'api_outage'
                        ? 'Error Rate %'
                        : 'CPU %'
                    }
                    stroke={snapshot.scenario === 'api_outage' ? '#ef4444' : '#f97316'}
                    fill={snapshot.scenario === 'api_outage' ? '#ef4444' : '#f97316'}
                    fillOpacity={0.16}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2 border-t border-slate-800">
              {incident.correlatedSignals.map((sig) => (
                <div key={sig.label} className="space-y-0.5">
                  <p className="text-[11px] text-slate-500">{sig.label}</p>
                  <p className="text-sm font-mono font-semibold text-slate-100 tabular">
                    {sig.value}
                  </p>
                  <p className="text-[11px] font-mono text-amber-400 tabular">
                    {sig.delta} vs {sig.baseline}
                  </p>
                </div>
              ))}
            </div>
          </section>

          <CodePanel
            title="Verification PromQL Queries"
            languageLabel="PromQL"
            code={incident.promqlChecks.join('\n\n')}
          />
        </div>

        <aside className="xl:col-span-5 space-y-6">
          <section className="bg-[#0f172a] border border-slate-800 rounded-lg p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-100">
              Recommended Remediation Checklist
            </h3>
            <ul className="space-y-2.5">
              {incident.recommendedActions.map((action, idx) => {
                const key = `${incident.id}-${idx}`;
                const done = Boolean(completedActions[key]);
                return (
                  <li key={key}>
                    <button
                      type="button"
                      onClick={() => toggleAction(key)}
                      className="w-full text-left flex items-start gap-2.5 text-xs leading-relaxed cursor-pointer group"
                    >
                      {done ? (
                        <CheckSquare className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                      ) : (
                        <Square className="w-4 h-4 text-slate-500 group-hover:text-slate-300 shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                      <span className={done ? 'text-slate-500 line-through' : 'text-slate-300'}>
                        {action}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="bg-[#0f172a] border border-slate-800 rounded-lg p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-100">Incident Timeline</h3>
            <ol className="space-y-3.5">
              {incident.timeline.map((event, idx) => (
                <li key={`${event.time}-${idx}`} className="flex gap-3 text-xs">
                  <span className="font-mono text-slate-500 tabular shrink-0 pt-0.5">
                    {event.time}
                  </span>
                  <div className="space-y-0.5">
                    <p className="font-medium text-slate-200">{event.actor}</p>
                    <p className="text-slate-400 leading-relaxed">{event.detail}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </aside>
      </div>
    </div>
  );
}
