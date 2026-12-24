interface MetricCardProps {
  label: string;
  value: string;
  subtitle: string;
  tone?: 'default' | 'orange' | 'cyan' | 'warning' | 'critical' | 'healthy';
}

export function MetricCard({
  label,
  value,
  subtitle,
  tone = 'default',
}: MetricCardProps) {
  const valueColor =
    tone === 'critical'
      ? 'text-red-400'
      : tone === 'warning'
      ? 'text-amber-400'
      : tone === 'healthy'
      ? 'text-emerald-400'
      : tone === 'orange'
      ? 'text-orange-400'
      : tone === 'cyan'
      ? 'text-cyan-400'
      : 'text-slate-100';

  return (
    <div className="bg-[#0f172a] border border-slate-800 rounded-lg p-5 flex flex-col gap-2">
      <p className="text-xs font-medium text-slate-400 tracking-wide">{label}</p>
      <p className={`text-2xl lg:text-3xl font-semibold font-mono tabular tracking-tight ${valueColor}`}>
        {value}
      </p>
      <p className="text-xs text-slate-400">{subtitle}</p>
    </div>
  );
}
