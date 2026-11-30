import { Check, Copy, Download } from 'lucide-react';
import { useState } from 'react';
import { PromptDocument } from '../types/prompt';
import { buildJsonExport, buildMarkdownExport } from '../utils/promptCompiler';

interface ExportViewProps {
  prompt: PromptDocument;
  variableValues: Record<string, string>;
}

export function ExportView({ prompt, variableValues }: ExportViewProps) {
  const [interpolate, setInterpolate] = useState(false);
  const [copiedFormat, setCopiedFormat] = useState<'md' | 'json' | null>(null);

  const mdContent = buildMarkdownExport(prompt, variableValues, interpolate);
  const jsonContent = buildJsonExport(prompt, variableValues, interpolate);

  const slug = (prompt.title || 'untitled-prompt')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const handleCopy = async (kind: 'md' | 'json', text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedFormat(kind);
    setTimeout(() => setCopiedFormat(null), 1600);
  };

  const handleDownload = (filename: string, text: string, mime: string) => {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50 p-6 lg:p-10">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-6">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Export Prompt</h1>
            <p className="text-sm text-slate-600">
              Download or copy{' '}
              <span className="font-semibold text-slate-900">
                {prompt.title.trim() || 'Untitled Prompt'}
              </span>{' '}
              as portable Markdown documentation or structured JSON.
            </p>
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={interpolate}
              onChange={(e) => setInterpolate(e.target.checked)}
              className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
            />
            <span>Substitute active variable values</span>
          </label>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-white border border-slate-200 rounded-xl flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-slate-900">Markdown (.md)</h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopy('md', mdContent)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {copiedFormat === 'md' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-green-600" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload(`${slug || 'prompt'}.md`, mdContent, 'text/markdown')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </button>
              </div>
            </div>
            <pre className="p-5 text-xs font-mono text-slate-800 whitespace-pre-wrap break-words leading-relaxed overflow-x-auto max-h-[460px]">
              {mdContent}
            </pre>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-slate-900">JSON Payload (.json)</h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopy('json', jsonContent)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {copiedFormat === 'json' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-green-600" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleDownload(`${slug || 'prompt'}.json`, jsonContent, 'application/json')
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </button>
              </div>
            </div>
            <pre className="p-5 text-xs font-mono text-slate-800 whitespace-pre-wrap break-words leading-relaxed overflow-x-auto max-h-[460px]">
              {jsonContent}
            </pre>
          </section>
        </div>
      </div>
    </div>
  );
}
