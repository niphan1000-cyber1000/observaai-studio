import { Info } from 'lucide-react';

export function DemoBanner() {
  return (
    <div
      role="note"
      aria-label="Demo mode notice"
      className="bg-amber-500/8 border-b border-amber-500/25 px-4 lg:px-8 py-2.5 flex items-center gap-2.5 text-xs text-amber-200/95"
    >
      <Info className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
      <p className="leading-relaxed">
        <span className="font-semibold text-amber-200">Demo Mode</span>
        <span aria-hidden="true" className="mx-1.5 text-amber-500/60">·</span>
        All metrics, alerts, Kubernetes workloads, PromQL generations, and AI analyses are simulated locally in your browser. No live Prometheus, Grafana, or Gemini backend is connected, and no credentials are stored.
      </p>
    </div>
  );
}
