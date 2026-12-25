import { useMemo, useState } from 'react';
import { CheckCircle2, Plus, Trash2, XCircle } from 'lucide-react';
import type { AlertRuleConfig, SeverityLevel } from '../../types/observability';
import { ALERT_PRESETS } from '../../utils/defaults';
import {
  buildPrometheusAlertYaml,
  validateAlertRule,
  validatePrometheusAlertYaml,
} from '../../utils/generators';
import { CodePanel } from '../ui/CodePanel';
import { SeverityText } from '../ui/StatusText';

interface AlertIntelligenceViewProps {
  rules: AlertRuleConfig[];
  onChangeRules: (next: AlertRuleConfig[]) => void;
}

export function AlertIntelligenceView({
  rules,
  onChangeRules,
}: AlertIntelligenceViewProps) {
  const [groupName, setGroupName] = useState('observaai_generated_rules');
  const [alertName, setAlertName] = useState('');
  const [expr, setExpr] = useState('');
  const [forDuration, setForDuration] = useState('5m');
  const [severity, setSeverity] = useState<SeverityLevel>('warning');
  const [team, setTeam] = useState('platform-sre');
  const [summary, setSummary] = useState('');
  const [description, setDescription] = useState('');
  const [errors, setErrors] = useState<string[]>([]);

  const yamlOutput = useMemo(
    () => buildPrometheusAlertYaml(rules, groupName.trim() || 'observaai_generated_rules'),
    [rules, groupName]
  );

  const yamlCheck = useMemo(() => validatePrometheusAlertYaml(yamlOutput), [yamlOutput]);

  const handleAddRule = (e: React.FormEvent) => {
    e.preventDefault();
    const candidate: AlertRuleConfig = {
      id: `rule-${Date.now().toString(36)}`,
      alert: alertName.trim(),
      expr: expr.trim(),
      forDuration: forDuration.trim(),
      severity,
      team: team.trim() || 'sre',
      summary: summary.trim(),
      description: description.trim(),
      runbookUrl: `https://runbooks.example.internal/alerts/${alertName.trim().toLowerCase()}`,
    };
    const foundErrors = validateAlertRule(candidate);
    if (foundErrors.length > 0) {
      setErrors(foundErrors);
      return;
    }
    setErrors([]);
    onChangeRules([candidate, ...rules]);
    setAlertName('');
    setExpr('');
    setSummary('');
    setDescription('');
  };

  const applyPreset = (preset: Omit<AlertRuleConfig, 'id'>) => {
    const exists = rules.some((r) => r.alert === preset.alert);
    if (exists) return;
    onChangeRules([{ ...preset, id: `rule-${Date.now().toString(36)}` }, ...rules]);
  };

  const removeRule = (id: string) => {
    onChangeRules(rules.filter((r) => r.id !== id));
  };

  return (
    <div className="space-y-8">
      <div className="border-b border-slate-800 pb-5 space-y-1">
        <h2 className="text-2xl font-semibold text-slate-100 tracking-tight">
          Prometheus Alert Rule Intelligence
        </h2>
        <p className="text-sm text-slate-400">
          YAML-serialized alerting rules with multiline preservation · Verify final file with <code className="font-mono text-slate-300">promtool check rules</code>
        </p>
      </div>

      {/* Presets */}
      <section className="space-y-2.5">
        <p className="text-xs font-medium text-slate-400">Quick SRE Rule Templates</p>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {ALERT_PRESETS.map((preset) => {
            const added = rules.some((r) => r.alert === preset.alert);
            return (
              <div
                key={preset.alert}
                className="bg-[#0f172a] border border-slate-800 rounded-lg p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium text-slate-100 truncate">{preset.alert}</p>
                    <SeverityText severity={preset.severity} />
                  </div>
                  <p className="text-xs text-slate-400 line-clamp-2">{preset.description}</p>
                </div>
                <button
                  type="button"
                  disabled={added}
                  onClick={() => applyPreset(preset)}
                  className={`w-full py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    added
                      ? 'bg-slate-800/50 text-slate-500 cursor-not-allowed'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                  }`}
                >
                  {added ? 'Added to Rule Group' : 'Add Template'}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-6 space-y-6">
          {/* Custom Rule Form */}
          <form
            onSubmit={handleAddRule}
            className="bg-[#0f172a] border border-slate-800 rounded-lg p-5 space-y-4"
          >
            <h3 className="text-sm font-semibold text-slate-100">Create Custom Alert Rule</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="alert-name" className="text-xs text-slate-400">
                  Alert Name (PascalCase)
                </label>
                <input
                  id="alert-name"
                  type="text"
                  value={alertName}
                  aria-invalid={errors.some((e) => e.toLowerCase().includes('name'))}
                  onChange={(e) => setAlertName(e.target.value)}
                  placeholder="e.g. HighDiskIOWait"
                  className="w-full h-9 px-3 text-xs font-mono bg-[#090e1a] border border-slate-700 rounded-md text-slate-100 placeholder:text-slate-500"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="alert-for" className="text-xs text-slate-400">
                  Duration (for)
                </label>
                <input
                  id="alert-for"
                  type="text"
                  value={forDuration}
                  aria-invalid={errors.some((e) => e.toLowerCase().includes('duration'))}
                  onChange={(e) => setForDuration(e.target.value)}
                  placeholder="5m"
                  className="w-full h-9 px-3 text-xs font-mono bg-[#090e1a] border border-slate-700 rounded-md text-slate-100"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="alert-severity" className="text-xs text-slate-400">
                  Severity
                </label>
                <select
                  id="alert-severity"
                  value={severity}
                  onChange={(e) => setSeverity(e.target.value as SeverityLevel)}
                  className="w-full h-9 px-3 text-xs bg-[#090e1a] border border-slate-700 rounded-md text-slate-100 cursor-pointer"
                >
                  <option value="critical">critical</option>
                  <option value="warning">warning</option>
                  <option value="info">info</option>
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="alert-team" className="text-xs text-slate-400">
                  Owner Team
                </label>
                <input
                  id="alert-team"
                  type="text"
                  value={team}
                  onChange={(e) => setTeam(e.target.value)}
                  className="w-full h-9 px-3 text-xs bg-[#090e1a] border border-slate-700 rounded-md text-slate-100"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="alert-expr" className="text-xs text-slate-400">
                PromQL Expression
              </label>
              <input
                id="alert-expr"
                type="text"
                value={expr}
                aria-invalid={errors.some((e) => e.toLowerCase().includes('expression'))}
                onChange={(e) => setExpr(e.target.value)}
                placeholder='avg by (instance) (rate(node_cpu_seconds_total{mode="iowait"}[5m])) > 0.2'
                className="w-full h-9 px-3 text-xs font-mono bg-[#090e1a] border border-slate-700 rounded-md text-slate-100 placeholder:text-slate-500"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="alert-summary" className="text-xs text-slate-400">
                Summary Annotation
              </label>
              <input
                id="alert-summary"
                type="text"
                value={summary}
                aria-invalid={errors.some((e) => e.toLowerCase().includes('summary'))}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="Elevated disk I/O wait detected on {{ $labels.instance }}"
                className="w-full h-9 px-3 text-xs bg-[#090e1a] border border-slate-700 rounded-md text-slate-100 placeholder:text-slate-500"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="alert-desc" className="text-xs text-slate-400">
                Description (Optional, multiline supported)
              </label>
              <textarea
                id="alert-desc"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Check storage saturation and noisy queries."
                className="w-full px-3 py-2 text-xs bg-[#090e1a] border border-slate-700 rounded-md text-slate-100 placeholder:text-slate-500"
              />
            </div>

            {errors.length > 0 && (
              <ul role="alert" className="space-y-1 text-xs text-red-400">
                {errors.map((err) => (
                  <li key={err}>• {err}</li>
                ))}
              </ul>
            )}

            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-orange-600 hover:bg-orange-500 text-white rounded-md transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Add Alert Rule
            </button>
          </form>

          {/* Active Rules List */}
          <section className="bg-[#0f172a] border border-slate-800 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-100">
                Configured Rules ({rules.length})
              </h3>
              <label className="flex items-center gap-2 text-xs text-slate-400">
                Group
                <input
                  type="text"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  className="h-7 px-2 text-xs font-mono bg-[#090e1a] border border-slate-700 rounded text-slate-200 w-44"
                />
              </label>
            </div>
            {rules.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-slate-400">
                No alert rules configured. Add a template above or create a custom rule.
              </div>
            ) : (
              <ul className="divide-y divide-slate-800">
                {rules.map((rule) => (
                  <li key={rule.id} className="px-5 py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <span className="text-sm font-medium text-slate-100">{rule.alert}</span>
                        <SeverityText severity={rule.severity} />
                        <span className="text-xs font-mono text-slate-500">for {rule.forDuration}</span>
                      </div>
                      <p className="text-xs text-slate-400">{rule.summary}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeRule(rule.id)}
                      aria-label={`Delete alert rule ${rule.alert}`}
                      className="p-1.5 text-slate-500 hover:text-red-400 shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <div className="xl:col-span-6 space-y-4">
          <div className="bg-[#0f172a] border border-slate-800 rounded-lg px-4 py-3">
            {yamlCheck.valid ? (
              <p className="flex items-center gap-2 text-xs text-emerald-400">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                YAML round-trip parse passed ({yamlCheck.ruleCount} rules). Run promtool check rules before production use.
              </p>
            ) : (
              <p className="flex items-center gap-2 text-xs text-red-400">
                <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                {yamlCheck.errors[0]}
              </p>
            )}
          </div>
          <CodePanel
            title="prometheus-alerts.yml"
            languageLabel="Prometheus YAML"
            code={yamlOutput}
            filename="prometheus-alerts.yml"
            mimeType="text/yaml;charset=utf-8"
            maxHeightClass="max-h-[640px]"
          />
        </div>
      </div>
    </div>
  );
}
