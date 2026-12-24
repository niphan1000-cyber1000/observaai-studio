import { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { copyToClipboard, downloadTextFile } from '../../utils/download';

interface CodePanelProps {
  title: string;
  languageLabel: string;
  code: string;
  filename?: string;
  mimeType?: string;
  maxHeightClass?: string;
}

export function CodePanel({
  title,
  languageLabel,
  code,
  filename,
  mimeType = 'text/plain;charset=utf-8',
  maxHeightClass = 'max-h-[420px]',
}: CodePanelProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await copyToClipboard(code);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleDownload = () => {
    if (!filename) return;
    downloadTextFile(filename, code, mimeType);
  };

  return (
    <div className="bg-[#0f172a] border border-slate-800 rounded-lg overflow-hidden">
      <div className="flex items-center justify-between gap-4 px-4 py-3 border-b border-slate-800 bg-[#0c1324]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm font-medium text-slate-200 truncate">{title}</span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className="text-xs font-mono text-slate-400 shrink-0">{languageLabel}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800/80 hover:bg-slate-700/80 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                Copied
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                Copy
              </>
            )}
          </button>
          {filename && (
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-orange-100 bg-orange-600 hover:bg-orange-500 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Download
            </button>
          )}
        </div>
      </div>
      <pre
        className={`p-4 text-xs leading-relaxed font-mono text-slate-200 overflow-auto ${maxHeightClass} tabular`}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}
