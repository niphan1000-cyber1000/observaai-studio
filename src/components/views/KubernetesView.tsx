import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Search } from 'lucide-react';
import type { PodPhase, SimulationSnapshot } from '../../types/observability';
import { MetricCard } from '../ui/MetricCard';
import { PodPhaseText } from '../ui/StatusText';

interface KubernetesViewProps {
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

export function KubernetesView({ snapshot }: KubernetesViewProps) {
  const [namespaceFilter, setNamespaceFilter] = useState<string>('all');
  const [phaseFilter, setPhaseFilter] = useState<'all' | PodPhase>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const namespaces = useMemo(
    () => Array.from(new Set(snapshot.pods.map((p) => p.namespace))).sort(),
    [snapshot.pods]
  );

  const filteredPods = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return snapshot.pods.filter((pod) => {
      if (namespaceFilter !== 'all' && pod.namespace !== namespaceFilter) return false;
      if (phaseFilter !== 'all' && pod.phase !== phaseFilter) return false;
      if (q && !pod.name.toLowerCase().includes(q) && !pod.node.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [snapshot.pods, namespaceFilter, phaseFilter, searchQuery]);

  const phaseChartData = useMemo(() => {
    const counts = { Running: 0, Pending: 0, CrashLoopBackOff: 0, Terminating: 0 };
    for (const p of snapshot.pods) counts[p.phase] += 1;
    return [
      { phase: 'Running', count: counts.Running, color: '#10b981' },
      { phase: 'Pending', count: counts.Pending, color: '#f59e0b' },
      { phase: 'CrashLoop', count: counts.CrashLoopBackOff, color: '#ef4444' },
    ];
  }, [snapshot.pods]);

  const totalRestarts = snapshot.pods.reduce((acc, p) => acc + p.restarts, 0);
  const readyNodes = snapshot.nodes.filter((n) => n.status === 'Ready').length;

  return (
    <div className="space-y-8">
      <div className="border-b border-slate-800 pb-5 space-y-1">
        <h2 className="text-2xl font-semibold text-slate-100 tracking-tight">
          Kubernetes Cluster Monitoring
        </h2>
        <p className="text-sm text-slate-400">
          Simulated kube-state-metrics &amp; cAdvisor telemetry · 4 node pools · {snapshot.pods.length} tracked pods
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricCard
          label="Cluster Nodes Ready"
          value={`${readyNodes} / ${snapshot.nodes.length}`}
          subtitle="Kubernetes v1.30 control plane"
          tone={readyNodes < snapshot.nodes.length ? 'warning' : 'healthy'}
        />
        <MetricCard
          label="Running Pods"
          value={`${snapshot.summary.runningPods} / ${snapshot.summary.totalPods}`}
          subtitle={`${snapshot.summary.unhealthyPods} non-running pods`}
          tone={snapshot.summary.unhealthyPods > 0 ? 'critical' : 'healthy'}
        />
        <MetricCard
          label="Total Pod Restarts"
          value={`${totalRestarts}`}
          subtitle="Rolling restart counter (simulated)"
          tone={totalRestarts > 10 ? 'critical' : totalRestarts > 3 ? 'warning' : 'default'}
        />
        <MetricCard
          label="Peak Node Allocation"
          value={`${Math.max(...snapshot.nodes.map((n) => n.memoryAllocatedPercent))}%`}
          subtitle="Memory reservation high-water mark"
          tone="cyan"
        />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <section className="xl:col-span-5 bg-[#0f172a] border border-slate-800 rounded-lg p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-slate-100">Pod Status Breakdown</h3>
            <p className="text-xs text-slate-400">Count by lifecycle phase across all namespaces</p>
          </div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={phaseChartData} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
                <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="phase"
                  stroke="#64748b"
                  tick={{ fill: '#94a3b8', fontSize: 12 }}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  stroke="#64748b"
                  tick={{ fill: '#94a3b8', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip contentStyle={tooltipStyle} />
                <Bar dataKey="count" name="Pods" radius={[3, 3, 0, 0]} maxBarSize={56}>
                  {phaseChartData.map((entry) => (
                    <Cell key={entry.phase} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="xl:col-span-7 bg-[#0f172a] border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-800">
            <h3 className="text-sm font-semibold text-slate-100">Node Pool Capacity</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th scope="col" className="px-5 py-3 font-medium">Node</th>
                  <th scope="col" className="px-3 py-3 font-medium">Zone</th>
                  <th scope="col" className="px-3 py-3 font-medium">Condition</th>
                  <th scope="col" className="px-3 py-3 font-medium text-right">CPU Alloc</th>
                  <th scope="col" className="px-3 py-3 font-medium text-right">Mem Alloc</th>
                  <th scope="col" className="px-5 py-3 font-medium text-right">Pods</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {snapshot.nodes.map((node) => (
                  <tr key={node.name} className="hover:bg-slate-800/30">
                    <td className="px-5 py-3">
                      <p className="font-mono font-medium text-slate-200">{node.name}</p>
                      <p className="text-[11px] text-slate-500">{node.instanceType}</p>
                    </td>
                    <td className="px-3 py-3 font-mono text-slate-400">{node.zone}</td>
                    <td className="px-3 py-3">
                      <span
                        className={`text-xs font-medium ${
                          node.status === 'Ready'
                            ? 'text-emerald-400'
                            : node.status === 'MemoryPressure'
                            ? 'text-amber-400'
                            : 'text-red-400'
                        }`}
                      >
                        {node.status}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular text-slate-200">
                      {node.cpuAllocatedPercent}%
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular text-slate-200">
                      {node.memoryAllocatedPercent}%
                    </td>
                    <td className="px-5 py-3 text-right font-mono tabular text-slate-300">
                      {node.podsRunning}/{node.podsCapacity}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Pods table with live filters */}
      <section className="bg-[#0f172a] border border-slate-800 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-100">
            Workload Pods ({filteredPods.length})
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search pod or node..."
                aria-label="Search pods"
                className="h-8 pl-8 pr-3 text-xs bg-[#090e1a] border border-slate-700 rounded-md text-slate-200 placeholder:text-slate-500 w-48"
              />
            </div>

            <select
              aria-label="Filter by namespace"
              value={namespaceFilter}
              onChange={(e) => setNamespaceFilter(e.target.value)}
              className="h-8 px-2.5 text-xs bg-[#090e1a] border border-slate-700 rounded-md text-slate-200 cursor-pointer"
            >
              <option value="all">All namespaces</option>
              {namespaces.map((ns) => (
                <option key={ns} value={ns}>
                  {ns}
                </option>
              ))}
            </select>

            <div role="group" aria-label="Filter pods by status" className="flex items-center bg-[#090e1a] border border-slate-800 rounded-md p-0.5">
              {(['all', 'Running', 'CrashLoopBackOff', 'Pending'] as const).map((phase) => (
                <button
                  key={phase}
                  type="button"
                  aria-pressed={phaseFilter === phase}
                  onClick={() => setPhaseFilter(phase)}
                  className={`px-2.5 py-1 text-xs rounded-sm transition-colors whitespace-nowrap cursor-pointer ${
                    phaseFilter === phase
                      ? 'bg-slate-800 text-slate-100 font-medium'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {phase === 'all' ? 'All' : phase === 'CrashLoopBackOff' ? 'CrashLoop' : phase}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          {filteredPods.length === 0 ? (
            <div className="px-5 py-10 text-center space-y-2">
              <p className="text-sm text-slate-300">No pods match the current filter.</p>
              <button
                type="button"
                onClick={() => {
                  setNamespaceFilter('all');
                  setPhaseFilter('all');
                  setSearchQuery('');
                }}
                className="text-xs font-medium text-orange-400 hover:text-orange-300 cursor-pointer"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th scope="col" className="px-5 py-3 font-medium">Pod Name</th>
                  <th scope="col" className="px-3 py-3 font-medium">Namespace</th>
                  <th scope="col" className="px-3 py-3 font-medium">Status</th>
                  <th scope="col" className="px-3 py-3 font-medium text-right">Ready</th>
                  <th scope="col" className="px-3 py-3 font-medium text-right">Restarts</th>
                  <th scope="col" className="px-3 py-3 font-medium text-right">CPU</th>
                  <th scope="col" className="px-3 py-3 font-medium text-right">Memory</th>
                  <th scope="col" className="px-5 py-3 font-medium text-right">Age</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {filteredPods.map((pod) => (
                  <tr key={pod.name} className="hover:bg-slate-800/30">
                    <td className="px-5 py-3">
                      <p className="font-mono text-slate-200">{pod.name}</p>
                      <p className="text-[11px] text-slate-500">{pod.node}</p>
                    </td>
                    <td className="px-3 py-3 font-mono text-slate-400">{pod.namespace}</td>
                    <td className="px-3 py-3">
                      <PodPhaseText phase={pod.phase} />
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular text-slate-300">
                      {pod.ready}
                    </td>
                    <td
                      className={`px-3 py-3 text-right font-mono tabular ${
                        pod.restarts >= 5
                          ? 'text-red-400'
                          : pod.restarts > 0
                          ? 'text-amber-400'
                          : 'text-slate-300'
                      }`}
                    >
                      {pod.restarts}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular text-slate-200">
                      {pod.cpuMillicores}m
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular text-slate-200">
                      {pod.memoryMiB} MiB
                    </td>
                    <td className="px-5 py-3 text-right font-mono tabular text-slate-400">
                      {pod.age}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
