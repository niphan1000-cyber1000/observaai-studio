import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight } from 'lucide-react';
import type { NavSection, SimulationSnapshot } from '../../types/observability';
import { SCENARIO_META } from '../../utils/simulation';
import { MetricCard } from '../ui/MetricCard';
import { HealthStatusText, SeverityText } from '../ui/StatusText';

interface OverviewViewProps {
  snapshot: SimulationSnapshot;
  onNavigate: (section: NavSection) => void;
}

const tooltipStyle = {
  backgroundColor: '#0f172a',
  border: '1px solid #334155',
  borderRadius: '6px',
  fontSize: '12px',
  fontFamily: 'JetBrains Mono, monospace',
  color: '#f1f5f9',
};

export function OverviewView({ snapshot, onNavigate }: OverviewViewProps) {
  const { summary, overviewSeries, alerts, services, scenario } = snapshot;
  const scenarioInfo = SCENARIO_META[scenario];

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-800 pb-5">
        <div className="space-y-1">
          <h2 className="text-2xl font-semibold text-slate-100 tracking-tight">
            System Health Overview
          </h2>
          <p className="text-sm text-slate-400">
            Simulated Metrics · {scenarioInfo.label} · {scenarioInfo.description}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('incidents')}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-cyan-400 hover:text-cyan-300 whitespace-nowrap shrink-0 cursor-pointer"
        >
          Analyze Active Incidents
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Primary KPI row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricCard
          label="Cluster Availability"
          value={`${summary.clusterAvailability.toFixed(2)}%`}
          subtitle={`${summary.runningPods} / ${summary.totalPods} pods running`}
          tone={
            summary.clusterAvailability < 96
              ? 'critical'
              : summary.clusterAvailability < 99.5
              ? 'warning'
              : 'healthy'
          }
        />
        <MetricCard
          label="Fleet CPU Usage"
          value={`${summary.avgCpuPercent.toFixed(1)}%`}
          subtitle={`Memory avg ${summary.avgMemoryPercent.toFixed(1)}% · Disk ${summary.avgDiskPercent.toFixed(1)}%`}
          tone={
            summary.avgCpuPercent >= 80
              ? 'critical'
              : summary.avgCpuPercent >= 68
              ? 'warning'
              : 'orange'
          }
        />
        <MetricCard
          label="API Latency (p95)"
          value={`${summary.p95LatencyMs} ms`}
          subtitle={`p99 ${summary.p99LatencyMs} ms · ${summary.totalRps} req/s`}
          tone={
            summary.p95LatencyMs >= 600
              ? 'critical'
              : summary.p95LatencyMs >= 250
              ? 'warning'
              : 'cyan'
          }
        />
        <MetricCard
          label="HTTP 5xx Error Rate"
          value={`${summary.errorRatePercent.toFixed(2)}%`}
          subtitle={`${summary.activeAlertsCount} active alert${summary.activeAlertsCount === 1 ? '' : 's'} (${summary.criticalAlertsCount} critical)`}
          tone={
            summary.criticalAlertsCount > 0
              ? 'critical'
              : summary.activeAlertsCount > 1
              ? 'warning'
              : 'healthy'
          }
        />
      </div>

      {/* Time Series Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="bg-[#0f172a] border border-slate-800 rounded-lg p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                Compute Utilization
              </h3>
              <p className="text-xs text-slate-400">
                Average CPU &amp; memory across simulated fleet (%)
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs font-mono text-slate-400 shrink-0">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-orange-500 inline-block" aria-hidden="true" />
                CPU
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-cyan-400 inline-block" aria-hidden="true" />
                Memory
              </span>
            </div>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={overviewSeries} margin={{ top: 8, right: 24, left: -16, bottom: 0 }}>
                <defs>
                  <linearGradient id="cpuGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#f97316" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#f97316" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="memGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#22d3ee" stopOpacity={0.2} />
                    <stop offset="95%" stopColor="#22d3ee" stopOpacity={0} />
                  </linearGradient>
                </defs>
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
                  domain={[0, 100]}
                  stroke="#64748b"
                  tick={{ fill: '#94a3b8', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip contentStyle={tooltipStyle} />
                <Area
                  type="monotone"
                  dataKey="cpu"
                  name="CPU %"
                  stroke="#f97316"
                  strokeWidth={2}
                  fill="url(#cpuGrad)"
                />
                <Area
                  type="monotone"
                  dataKey="memory"
                  name="Memory %"
                  stroke="#22d3ee"
                  strokeWidth={2}
                  fill="url(#memGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="bg-[#0f172a] border border-slate-800 rounded-lg p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                Latency &amp; Error Signals
              </h3>
              <p className="text-xs text-slate-400">
                Simulated HTTP p95 latency (ms) &amp; 5xx error rate (%)
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs font-mono text-slate-400 shrink-0">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-amber-400 inline-block" aria-hidden="true" />
                p95 ms
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-red-500 inline-block" aria-hidden="true" />
                Err %
              </span>
            </div>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={overviewSeries} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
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
                  yAxisId="left"
                  stroke="#64748b"
                  tick={{ fill: '#94a3b8', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  stroke="#64748b"
                  tick={{ fill: '#94a3b8', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip contentStyle={tooltipStyle} />
                <Line
                  yAxisId="left"
                  type="monotone"
                  dataKey="latencyP95Ms"
                  name="p95 Latency (ms)"
                  stroke="#f59e0b"
                  strokeWidth={2}
                  dot={false}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="errorRate"
                  name="Error Rate (%)"
                  stroke="#ef4444"
                  strokeWidth={2}
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Bottom split: Active Alerts & Service Health */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <section className="xl:col-span-5 bg-[#0f172a] border border-slate-800 rounded-lg overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
            <h3 className="text-sm font-semibold text-slate-100">Active Simulated Alerts</h3>
            <button
              type="button"
              onClick={() => onNavigate('alerts')}
              className="text-xs font-medium text-orange-400 hover:text-orange-300 cursor-pointer whitespace-nowrap"
            >
              Manage Rules
            </button>
          </div>
          <div className="divide-y divide-slate-800 flex-1">
            {alerts.length === 0 ? (
              <p className="px-5 py-8 text-xs text-slate-400 text-center">
                No active simulated alerts for this scenario.
              </p>
            ) : alerts.map((alert) => (
              <div key={alert.id} className="px-5 py-4 space-y-1.5 hover:bg-slate-800/30 transition-colors">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-medium text-slate-100 truncate">
                    {alert.name}
                  </span>
                  <SeverityText severity={alert.severity} />
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">{alert.summary}</p>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-mono text-slate-500 tabular">
                  <span>{alert.target}</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-slate-300">{alert.value}</span>
                  <span aria-hidden="true">·</span>
                  <span>threshold {alert.threshold}</span>
                  <span aria-hidden="true">·</span>
                  <span>{alert.duration}</span>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="xl:col-span-7 bg-[#0f172a] border border-slate-800 rounded-lg overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
            <h3 className="text-sm font-semibold text-slate-100">Service Health Matrix</h3>
            <span className="text-xs text-slate-500">Simulated Golden Signals</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th scope="col" className="px-5 py-3 font-medium">Service</th>
                  <th scope="col" className="px-3 py-3 font-medium">Status</th>
                  <th scope="col" className="px-3 py-3 font-medium text-right">Availability</th>
                  <th scope="col" className="px-3 py-3 font-medium text-right">RPS</th>
                  <th scope="col" className="px-3 py-3 font-medium text-right">Err %</th>
                  <th scope="col" className="px-5 py-3 font-medium text-right">p95</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {services.map((svc) => (
                  <tr key={svc.id} className="hover:bg-slate-800/30 transition-colors">
                    <td className="px-5 py-3">
                      <p className="font-medium text-slate-200">{svc.name}</p>
                      <p className="text-[11px] text-slate-500">
                        {svc.tier} · {svc.owner}
                      </p>
                    </td>
                    <td className="px-3 py-3">
                      <HealthStatusText status={svc.status} />
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular text-slate-200">
                      {svc.availabilityPercent.toFixed(2)}%
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular text-slate-300">
                      {svc.rps}
                    </td>
                    <td
                      className={`px-3 py-3 text-right font-mono tabular ${
                        svc.errorRatePercent >= 5
                          ? 'text-red-400'
                          : svc.errorRatePercent >= 1
                          ? 'text-amber-400'
                          : 'text-slate-300'
                      }`}
                    >
                      {svc.errorRatePercent.toFixed(2)}%
                    </td>
                    <td className="px-5 py-3 text-right font-mono tabular text-slate-300">
                      {svc.p95LatencyMs} ms
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
