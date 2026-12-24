import { useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { SimulationSnapshot } from '../../types/observability';
import { HealthStatusText } from '../ui/StatusText';
import { MetricCard } from '../ui/MetricCard';

interface InfrastructureViewProps {
  snapshot: SimulationSnapshot;
}

const tooltipStyle = {
  backgroundColor: '#0f172a',
  border: '1px solid #334155',
  borderRadius: '6px',
  fontSize: '12px',
  fontFamily: 'JetBrains Mono, monospace',
  color: '#f1f5f9',
};

export function InfrastructureView({ snapshot }: InfrastructureViewProps) {
  const [selectedHostId, setSelectedHostId] = useState<string>(snapshot.hosts[0].id);
  const selectedHost =
    snapshot.hosts.find((h) => h.id === selectedHostId) ?? snapshot.hosts[0];

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-800 pb-5">
        <div className="space-y-1">
          <h2 className="text-2xl font-semibold text-slate-100 tracking-tight">
            Infrastructure Monitoring
          </h2>
          <p className="text-sm text-slate-400">
            Simulated node_exporter metrics · Inspect CPU, Memory, Disk, and Network per host
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="host-selector" className="text-xs text-slate-400 whitespace-nowrap">
            Active Host
          </label>
          <select
            id="host-selector"
            value={selectedHost.id}
            onChange={(e) => setSelectedHostId(e.target.value)}
            className="h-9 px-3 text-xs font-mono bg-[#0f172a] border border-slate-700 rounded-md text-slate-200 cursor-pointer"
          >
            {snapshot.hosts.map((host) => (
              <option key={host.id} value={host.id}>
                {host.hostname} ({host.region})
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricCard
          label="CPU Usage"
          value={`${selectedHost.cpuPercent.toFixed(1)}%`}
          subtitle={`${selectedHost.cpuCores} vCPU · Load ${selectedHost.loadAvg1m}`}
          tone={selectedHost.cpuPercent >= 85 ? 'critical' : selectedHost.cpuPercent >= 72 ? 'warning' : 'orange'}
        />
        <MetricCard
          label="Memory Usage"
          value={`${selectedHost.memoryPercent.toFixed(1)}%`}
          subtitle={`${Math.round((selectedHost.memoryTotalGb * selectedHost.memoryPercent) / 100)} / ${selectedHost.memoryTotalGb} GiB`}
          tone={selectedHost.memoryPercent >= 90 ? 'critical' : selectedHost.memoryPercent >= 78 ? 'warning' : 'cyan'}
        />
        <MetricCard
          label="Disk Utilization"
          value={`${selectedHost.diskPercent.toFixed(1)}%`}
          subtitle={`${selectedHost.diskTotalGb} GiB NVMe · ${selectedHost.uptimeDays}d uptime`}
          tone={selectedHost.diskPercent >= 90 ? 'critical' : selectedHost.diskPercent >= 78 ? 'warning' : 'default'}
        />
        <MetricCard
          label="Network Throughput"
          value={`${selectedHost.networkInMbps.toFixed(0)} Mbps`}
          subtitle={`Inbound · Outbound ${selectedHost.networkOutMbps.toFixed(0)} Mbps`}
          tone="healthy"
        />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="bg-[#0f172a] border border-slate-800 rounded-lg p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-slate-100">
              Host CPU &amp; Memory — {selectedHost.hostname}
            </h3>
            <p className="text-xs text-slate-400">
              {selectedHost.role} · {selectedHost.os} · {selectedHost.ip}
            </p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={selectedHost.series} margin={{ top: 8, right: 24, left: -16, bottom: 0 }}>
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
                  fill="#f97316"
                  fillOpacity={0.14}
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="memory"
                  name="Memory %"
                  stroke="#22d3ee"
                  fill="#22d3ee"
                  fillOpacity={0.12}
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="bg-[#0f172a] border border-slate-800 rounded-lg p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-slate-100">
              Network Traffic &amp; Disk I/O
            </h3>
            <p className="text-xs text-slate-400">
              Inbound vs Outbound bandwidth (Mbps)
            </p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={selectedHost.series.slice(-12)} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="time"
                  minTickGap={30}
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
                <Tooltip contentStyle={tooltipStyle} />
                <Bar dataKey="networkInMbps" name="Inbound (Mbps)" fill="#22d3ee" radius={[2, 2, 0, 0]} />
                <Bar dataKey="networkOutMbps" name="Outbound (Mbps)" fill="#f97316" radius={[2, 2, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Host inventory table */}
      <section className="bg-[#0f172a] border border-slate-800 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-100">Fleet Inventory</h3>
          <span className="text-xs text-slate-500">Click any row to inspect host telemetry</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th scope="col" className="px-5 py-3 font-medium">Hostname</th>
                <th scope="col" className="px-3 py-3 font-medium">Region</th>
                <th scope="col" className="px-3 py-3 font-medium">Status</th>
                <th scope="col" className="px-3 py-3 font-medium text-right">CPU</th>
                <th scope="col" className="px-3 py-3 font-medium text-right">Memory</th>
                <th scope="col" className="px-3 py-3 font-medium text-right">Disk</th>
                <th scope="col" className="px-3 py-3 font-medium text-right">Load (1m)</th>
                <th scope="col" className="px-5 py-3 font-medium text-right">Net In/Out</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {snapshot.hosts.map((host) => {
                const isSelected = host.id === selectedHost.id;
                return (
                  <tr
                    key={host.id}
                    onClick={() => setSelectedHostId(host.id)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-orange-500/8' : 'hover:bg-slate-800/35'
                    }`}
                  >
                    <td className="px-5 py-3">
                      <button
                        type="button"
                        onClick={() => setSelectedHostId(host.id)}
                        className="text-left font-mono font-medium text-slate-100 hover:text-orange-300 cursor-pointer"
                      >
                        {host.hostname}
                      </button>
                      <p className="text-[11px] text-slate-500">{host.role}</p>
                    </td>
                    <td className="px-3 py-3 text-slate-300 font-mono">{host.region}</td>
                    <td className="px-3 py-3">
                      <HealthStatusText status={host.status} />
                    </td>
                    <td className={`px-3 py-3 text-right font-mono tabular ${host.cpuPercent >= 85 ? 'text-red-400' : 'text-slate-200'}`}>
                      {host.cpuPercent.toFixed(1)}%
                    </td>
                    <td className={`px-3 py-3 text-right font-mono tabular ${host.memoryPercent >= 90 ? 'text-red-400' : 'text-slate-200'}`}>
                      {host.memoryPercent.toFixed(1)}%
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular text-slate-300">
                      {host.diskPercent.toFixed(1)}%
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular text-slate-300">
                      {host.loadAvg1m.toFixed(2)}
                    </td>
                    <td className="px-5 py-3 text-right font-mono tabular text-slate-300 whitespace-nowrap">
                      {host.networkInMbps.toFixed(0)} / {host.networkOutMbps.toFixed(0)} Mbps
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
