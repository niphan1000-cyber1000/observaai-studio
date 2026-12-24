import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, Plus, Send, XCircle } from 'lucide-react';
import type { PromQLGenerationResult } from '../../types/observability';
import {
  SAMPLE_PROMPTS,
  generatePromQLFromPrompt,
  validatePromQL,
} from '../../utils/promqlEngine';
import { CodePanel } from '../ui/CodePanel';

interface PromQLAssistantViewProps {
  savedQueries: PromQLGenerationResult[];
  onSaveQuery: (item: PromQLGenerationResult) => void;
}

export function PromQLAssistantView({
  savedQueries,
  onSaveQuery,
}: PromQLAssistantViewProps) {
  const [prompt, setPrompt] = useState('แสดง Server ที่ใช้ CPU เกิน 80%');
  const [promptError, setPromptError] = useState('');
  const [current, setCurrent] = useState<PromQLGenerationResult>(() =>
    generatePromQLFromPrompt('แสดง Server ที่ใช้ CPU เกิน 80%', 'seed')
  );
  const [sandboxQuery, setSandboxQuery] = useState(current.query);
  const validation = validatePromQL(sandboxQuery);

  const handleGenerate = (textToUse?: string) => {
    const target = (textToUse ?? prompt).trim();
    if (!target) {
      setPromptError('Enter a monitoring question in English or Thai to generate PromQL.');
      return;
    }
    setPromptError('');
    const result = generatePromQLFromPrompt(target, `q${savedQueries.length + 1}`);
    setCurrent(result);
    setSandboxQuery(result.query);
  };

  return (
    <div className="space-y-8">
      <div className="border-b border-slate-800 pb-5 space-y-1">
        <h2 className="text-2xl font-semibold text-slate-100 tracking-tight">
          AI PromQL Query Assistant
        </h2>
        <p className="text-sm text-slate-400">
          Simulated AI Generator · Supports English &amp; Thai prompts with live client-side syntax checking
        </p>
      </div>

      {/* Prompt Composer */}
      <section className="bg-[#0f172a] border border-slate-800 rounded-lg p-5 space-y-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleGenerate();
          }}
          className="space-y-3"
        >
          <label htmlFor="promql-prompt" className="block text-sm font-medium text-slate-200">
            Describe the metric or alert condition
          </label>
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              id="promql-prompt"
              type="text"
              value={prompt}
              onChange={(e) => {
                setPrompt(e.target.value);
                if (promptError) setPromptError('');
              }}
              placeholder="e.g. แสดง Server ที่ใช้ CPU เกิน 80% or HTTP 5xx error rate > 5%"
              className="flex-1 h-10 px-3.5 text-sm bg-[#090e1a] border border-slate-700 rounded-md text-slate-100 placeholder:text-slate-500"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-2 h-10 px-5 text-sm font-medium bg-orange-600 hover:bg-orange-500 text-white rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
              Generate PromQL
            </button>
          </div>
          {promptError && (
            <p role="alert" className="text-xs text-red-400">
              {promptError}
            </p>
          )}
        </form>

        <div className="space-y-2">
          <p className="text-xs text-slate-500">Try a sample prompt:</p>
          <div className="flex flex-wrap gap-2">
            {SAMPLE_PROMPTS.map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => {
                  setPrompt(sample);
                  setPromptError('');
                  handleGenerate(sample);
                }}
                className="px-3 py-1.5 text-xs text-slate-300 bg-slate-800/70 hover:bg-slate-700/80 border border-slate-700/60 rounded-md transition-colors cursor-pointer"
              >
                {sample}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Output & Explanation */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-7 space-y-4">
          <CodePanel
            title={current.title}
            languageLabel="PromQL"
            code={sandboxQuery}
            filename={`${current.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.promql`}
          />

          <div className="bg-[#0f172a] border border-slate-800 rounded-lg p-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-slate-100">
                Syntax Validator Sandbox
              </h3>
              <button
                type="button"
                onClick={() =>
                  onSaveQuery({
                    ...current,
                    id: `${current.id}-${Date.now().toString(36)}`,
                    query: sandboxQuery,
                    validation,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:text-cyan-200 bg-cyan-500/10 hover:bg-cyan-500/20 rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Save to Export Pack
              </button>
            </div>
            <label htmlFor="promql-sandbox" className="sr-only">
              Edit PromQL query to validate syntax
            </label>
            <textarea
              id="promql-sandbox"
              rows={5}
              value={sandboxQuery}
              onChange={(e) => setSandboxQuery(e.target.value)}
              className="w-full p-3 text-xs font-mono leading-relaxed bg-[#090e1a] border border-slate-700 rounded-md text-slate-100"
            />
            <div className="space-y-2">
              {validation.diagnostics.map((diag, idx) => (
                <div
                  key={`${diag.level}-${idx}`}
                  className={`flex items-start gap-2 text-xs ${
                    diag.level === 'error'
                      ? 'text-red-400'
                      : diag.level === 'warning'
                      ? 'text-amber-400'
                      : 'text-emerald-400'
                  }`}
                >
                  {diag.level === 'error' ? (
                    <XCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  ) : diag.level === 'warning' ? (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                  <span>{diag.message}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <aside className="xl:col-span-5 space-y-6">
          <div className="bg-[#0f172a] border border-slate-800 rounded-lg p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-100">Query Explanation</h3>
            <p className="text-sm text-slate-300 leading-relaxed">{current.explanation}</p>

            <dl className="divide-y divide-slate-800 text-xs pt-2">
              <div className="py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-500">Category</dt>
                <dd className="text-slate-200 font-medium">{current.category}</dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-500">Recommended Unit</dt>
                <dd className="font-mono text-cyan-400">{current.recommendedUnit}</dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-500">Alert Guidance</dt>
                <dd className="text-slate-300 text-right">{current.alertSuggestion}</dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-500">Functions Detected</dt>
                <dd className="font-mono text-slate-200 text-right">
                  {validation.functionsUsed.length > 0
                    ? validation.functionsUsed.join(', ')
                    : 'None'}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-500">Metrics Detected</dt>
                <dd className="font-mono text-slate-200 text-right break-all">
                  {validation.metricsDetected.length > 0
                    ? validation.metricsDetected.join(', ')
                    : 'None'}
                </dd>
              </div>
            </dl>
          </div>

          <div className="bg-[#0f172a] border border-slate-800 rounded-lg p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-100">
                Saved Query Pack ({savedQueries.length})
              </h3>
              <span className="text-xs text-slate-500 flex items-center gap-1">
                <Info className="w-3.5 h-3.5" aria-hidden="true" />
                Included in Export
              </span>
            </div>
            {savedQueries.length === 0 ? (
              <p className="text-xs text-slate-400">
                No queries saved yet. Click &ldquo;Save to Export Pack&rdquo; to bundle queries for Markdown export.
              </p>
            ) : (
              <ul className="divide-y divide-slate-800">
                {savedQueries.map((item) => (
                  <li key={item.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-200 truncate">{item.title}</p>
                      <p className="text-[11px] text-slate-500 truncate">{item.prompt}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCurrent(item);
                        setSandboxQuery(item.query);
                      }}
                      className="text-xs text-orange-400 hover:text-orange-300 shrink-0 cursor-pointer"
                    >
                      Load
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
