import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  Info,
  Plus,
  Send,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  PromQLAssistantResponse,
  PromQLGenerationResult,
} from '../../types/observability';
import {
  SAMPLE_PROMPTS,
  generatePromQLFromPrompt,
  validatePromQL,
} from '../../utils/promqlEngine';
import { CodePanel } from '../ui/CodePanel';

interface PromQLAssistantViewProps {
  savedQueries: PromQLGenerationResult[];
  onSaveQuery: (item: PromQLGenerationResult) => void;
  onDeleteSavedQuery: (id: string) => void;
}

const INTENT_LABELS: Record<PromQLGenerationResult['intent'], string> = {
  visualization: 'Visualization (no threshold)',
  alert_threshold: 'Alert Threshold',
  metric_discovery: 'Metric Discovery',
};

export function PromQLAssistantView({
  savedQueries,
  onSaveQuery,
  onDeleteSavedQuery,
}: PromQLAssistantViewProps) {
  const [prompt, setPrompt] = useState('แสดง Server ที่ใช้ CPU เกิน 80%');
  const [promptError, setPromptError] = useState('');
  const [response, setResponse] = useState<PromQLAssistantResponse>(() =>
    generatePromQLFromPrompt('แสดง Server ที่ใช้ CPU เกิน 80%', 'seed')
  );
  const [sandboxQuery, setSandboxQuery] = useState(() =>
    response.supported ? response.query : ''
  );

  const validation = validatePromQL(sandboxQuery);

  const handleGenerate = (textToUse?: string) => {
    const target = (textToUse ?? prompt).trim();
    if (!target) {
      setPromptError('Enter a monitoring question in English or Thai to generate PromQL.');
      return;
    }
    setPromptError('');
    const result = generatePromQLFromPrompt(target, `q${savedQueries.length + 1}`);
    setResponse(result);
    if (result.supported) {
      setSandboxQuery(result.query);
    }
  };

  return (
    <div className="space-y-8">
      <div className="border-b border-slate-800 pb-5 space-y-1">
        <h2 className="text-2xl font-semibold text-slate-100 tracking-tight">
          AI PromQL Query Assistant
        </h2>
        <p className="text-sm text-slate-400">
          Simulated Client-Side Generator · Supports English &amp; Thai prompts · Basic local checks only (not a live Prometheus parser)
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
              aria-invalid={Boolean(promptError)}
              aria-describedby={promptError ? 'promql-prompt-error' : undefined}
              onChange={(e) => {
                setPrompt(e.target.value);
                if (promptError) setPromptError('');
              }}
              placeholder="e.g. แสดง Server ที่ใช้ CPU เกิน 80% or API p99 latency > 500ms"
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
            <p id="promql-prompt-error" role="alert" className="text-xs text-red-400">
              {promptError}
            </p>
          )}
        </form>

        <div className="space-y-2">
          <p className="text-xs text-slate-500">Try a supported sample prompt:</p>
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

      {/* Explicit Unsupported Prompt State */}
      {!response.supported ? (
        <section
          role="status"
          className="bg-[#0f172a] border border-amber-500/40 rounded-lg p-6 space-y-5"
        >
          <div className="flex items-start gap-3">
            <HelpCircle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <h3 className="text-base font-semibold text-slate-100">
                Unsupported Prompt
              </h3>
              <p className="text-sm text-slate-300 leading-relaxed">
                Could not map <span className="font-mono text-amber-300">&ldquo;{response.prompt}&rdquo;</span> to a supported PromQL template. {response.reason}
              </p>
            </div>
          </div>

          <div className="space-y-2.5">
            <p className="text-xs font-medium text-slate-400">
              Supported Query Categories (click any example to try)
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {response.supportedCategories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setPrompt(cat.example);
                    setPromptError('');
                    handleGenerate(cat.example);
                  }}
                  className="text-left p-3.5 rounded-md bg-[#090e1a] border border-slate-800 hover:border-orange-500/50 transition-colors cursor-pointer space-y-1"
                >
                  <p className="text-xs font-semibold text-slate-100">{cat.label}</p>
                  <p className="text-[11px] text-slate-400">{cat.description}</p>
                  <p className="text-[11px] font-mono text-cyan-400 truncate pt-1">
                    {cat.example}
                  </p>
                </button>
              ))}
            </div>
          </div>
        </section>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <div className="xl:col-span-7 space-y-4">
            <CodePanel
              title={response.title}
              languageLabel="PromQL"
              code={sandboxQuery}
              filename={`${response.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.promql`}
            />

            <div className="bg-[#0f172a] border border-slate-800 rounded-lg p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    Basic Client-Side Check Sandbox
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Structural check only — verify authoritative grammar on Prometheus.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!validation.valid}
                  onClick={() =>
                    onSaveQuery({
                      ...response,
                      id: `${response.id}-${Date.now().toString(36)}`,
                      query: sandboxQuery,
                      validation,
                    })
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    validation.valid
                      ? 'text-cyan-300 hover:text-cyan-200 bg-cyan-500/10 hover:bg-cyan-500/20 cursor-pointer'
                      : 'text-slate-500 bg-slate-800/60 cursor-not-allowed'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Save to Export Pack
                </button>
              </div>
              <label htmlFor="promql-sandbox" className="sr-only">
                Edit PromQL query for basic client-side checks
              </label>
              <textarea
                id="promql-sandbox"
                rows={5}
                value={sandboxQuery}
                aria-invalid={!validation.valid}
                onChange={(e) => setSandboxQuery(e.target.value)}
                className="w-full p-3 text-xs font-mono leading-relaxed bg-[#090e1a] border border-slate-700 rounded-md text-slate-100"
              />
              <div className="space-y-2" role="status" aria-live="polite">
                {validation.diagnostics.map((diag, idx) => (
                  <div
                    key={`${diag.level}-${idx}`}
                    className={`flex items-start gap-2 text-xs ${
                      diag.level === 'error'
                        ? 'text-red-400'
                        : diag.level === 'warning'
                        ? 'text-amber-400'
                        : 'text-cyan-400'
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
              <p className="text-sm text-slate-300 leading-relaxed">{response.explanation}</p>

              <dl className="divide-y divide-slate-800 text-xs pt-2">
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Detected Intent</dt>
                  <dd className="text-cyan-400 font-medium">{INTENT_LABELS[response.intent]}</dd>
                </div>
                {response.parsedThreshold?.status === 'parsed' && (
                  <div className="py-2.5 flex items-center justify-between gap-4">
                    <dt className="text-slate-500">Parsed Threshold</dt>
                    <dd className="font-mono text-orange-300 text-right">
                      {response.parsedThreshold.operator} {response.parsedThreshold.displayValue}
                    </dd>
                  </div>
                )}
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Category</dt>
                  <dd className="text-slate-200 font-medium">{response.category}</dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Validation Scope</dt>
                  <dd className="font-mono text-amber-400">Basic client-side (non-authoritative)</dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Recommended Unit</dt>
                  <dd className="font-mono text-cyan-400">{response.recommendedUnit}</dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Alert Guidance</dt>
                  <dd className="text-slate-300 text-right">{response.alertSuggestion}</dd>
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
                  Stored locally
                </span>
              </div>
              {savedQueries.length === 0 ? (
                <p className="text-xs text-slate-400">
                  No queries saved yet. Click &ldquo;Save to Export Pack&rdquo; to persist queries locally and include them in Markdown exports.
                </p>
              ) : (
                <ul className="divide-y divide-slate-800">
                  {savedQueries.map((item) => (
                    <li key={item.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-200 truncate">{item.title}</p>
                        <p className="text-[11px] text-slate-500 truncate">{item.prompt}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setResponse(item);
                            setSandboxQuery(item.query);
                          }}
                          className="text-xs text-orange-400 hover:text-orange-300 cursor-pointer"
                        >
                          Load
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove saved query ${item.title}`}
                          onClick={() => onDeleteSavedQuery(item.id)}
                          className="p-1 text-slate-500 hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
