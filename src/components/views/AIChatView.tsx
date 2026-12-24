import { useState } from 'react';
import { Send } from 'lucide-react';
import type { ChatMessage, SimulationSnapshot } from '../../types/observability';
import { generateAssistantReply } from '../../utils/generators';

interface AIChatViewProps {
  snapshot: SimulationSnapshot;
}

const SUGGESTIONS = [
  'Which server has the highest CPU usage right now?',
  'What alerts are currently firing?',
  'Summarize Kubernetes pod health',
  'วิเคราะห์ปัญหา Memory และ OOM ตอนนี้',
];

export function AIChatView({ snapshot }: AIChatViewProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'Welcome to ObservaAI Copilot (Simulated Demo Mode). I can summarize the active simulated fleet metrics, firing alerts, Kubernetes pods, and suggest PromQL queries in English or Thai. No external LLM API key is exposed in this frontend.',
      timestamp: '14:30 UTC',
      references: ['Simulated Fleet State'],
    },
  ]);
  const [input, setInput] = useState('');
  const [inputError, setInputError] = useState('');

  const sendMessage = (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text) {
      setInputError('Enter a question to query the simulated SRE copilot.');
      return;
    }
    setInputError('');
    const now = new Date().toISOString().slice(11, 16) + ' UTC';
    const userMsg: ChatMessage = {
      id: `u-${Date.now().toString(36)}`,
      role: 'user',
      content: text,
      timestamp: now,
    };
    const reply = generateAssistantReply(text, snapshot);
    const assistantMsg: ChatMessage = {
      id: `a-${Date.now().toString(36) + 'r'}`,
      role: 'assistant',
      content: reply.content,
      promql: reply.promql,
      references: reply.references,
      timestamp: now,
    };
    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    setInput('');
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-800 pb-5 space-y-1">
        <h2 className="text-2xl font-semibold text-slate-100 tracking-tight">
          AI Observability Chat
        </h2>
        <p className="text-sm text-slate-400">
          Simulated AI Assistant · Answers reflect current local simulation ({snapshot.scenario.replace('_', ' ')}) without live backend connectivity
        </p>
      </div>

      <section className="bg-[#0f172a] border border-slate-800 rounded-lg overflow-hidden flex flex-col min-h-[520px]">
        <div className="flex-1 overflow-y-auto p-5 space-y-5 max-h-[520px]">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col gap-1.5 ${
                msg.role === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              <span className="text-[11px] font-mono text-slate-500">
                {msg.role === 'user' ? 'You' : 'ObservaAI Simulator'} · {msg.timestamp}
              </span>
              <div
                className={`max-w-2xl rounded-lg px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                  msg.role === 'user'
                    ? 'bg-orange-600/20 border border-orange-500/30 text-slate-100'
                    : 'bg-[#0b1120] border border-slate-800 text-slate-200'
                }`}
              >
                {msg.content}
                {msg.promql && (
                  <pre className="mt-3 p-3 text-xs font-mono bg-[#090e1a] border border-slate-800 rounded-md text-cyan-300 overflow-x-auto">
                    <code>{msg.promql}</code>
                  </pre>
                )}
                {msg.references && msg.references.length > 0 && (
                  <p className="mt-2 text-[11px] text-slate-500">
                    Sources: {msg.references.join(' · ')}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="border-t border-slate-800 p-4 bg-[#0b1120] space-y-3">
          <div className="flex flex-wrap gap-2">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => sendMessage(s)}
                className="px-2.5 py-1 text-xs text-slate-300 bg-slate-800/70 hover:bg-slate-700 rounded-md transition-colors cursor-pointer"
              >
                {s}
              </button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            className="flex gap-2"
          >
            <label htmlFor="chat-input" className="sr-only">
              Ask ObservaAI simulated copilot
            </label>
            <input
              id="chat-input"
              type="text"
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                if (inputError) setInputError('');
              }}
              placeholder="Ask about CPU spikes, active alerts, pods, or PromQL..."
              className="flex-1 h-10 px-3.5 text-sm bg-[#090e1a] border border-slate-700 rounded-md text-slate-100 placeholder:text-slate-500"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 h-10 px-4 text-sm font-medium bg-orange-600 hover:bg-orange-500 text-white rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
              Send
            </button>
          </form>
          {inputError && (
            <p role="alert" className="text-xs text-red-400">
              {inputError}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
