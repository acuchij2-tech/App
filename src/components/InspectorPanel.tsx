import { Check, Copy, Play, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import {
  CompilerFormat,
  OutputFormatPreset,
  PromptDocument,
  PromptRunResult,
  ThinkingPreset,
} from '../types/prompt';
import {
  compilePrompt,
  countWords,
  estimateTokens,
  extractVariables,
} from '../utils/promptCompiler';

interface InspectorPanelProps {
  prompt: PromptDocument;
  variableValues: Record<string, string>;
  onChangeVariableValue: (name: string, value: string) => void;
  onChangeCompilerFormat: (format: CompilerFormat) => void;
  interpolatePreview: boolean;
  onToggleInterpolate: (val: boolean) => void;
  onRunPrompt: (thinkingLevel: ThinkingPreset, jsonMode: boolean) => void;
  isRunning: boolean;
  runResult: PromptRunResult | null;
  runError: string | null;
}

type InspectorTab = 'preview' | 'runner';

export function InspectorPanel({
  prompt,
  variableValues,
  onChangeVariableValue,
  onChangeCompilerFormat,
  interpolatePreview,
  onToggleInterpolate,
  onRunPrompt,
  isRunning,
  runResult,
  runError,
}: InspectorPanelProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>('preview');
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingPreset>(ThinkingPreset.High);
  const [copiedOutput, setCopiedOutput] = useState(false);

  const variables = extractVariables(prompt);
  const compiled = compilePrompt(prompt, variableValues, interpolatePreview);
  const runCompiled = compilePrompt(prompt, variableValues, true);
  const isJsonPreset = prompt.outputFormat === OutputFormatPreset.JsonObject;
  const [forceJson, setForceJson] = useState(false);

  const charCount = compiled.fullCombined.length;
  const wordCount = countWords(compiled.fullCombined);
  const tokenEstimate = estimateTokens(compiled.fullCombined);

  const handleCopyOutput = async () => {
    if (!runResult?.output) return;
    await navigator.clipboard.writeText(runResult.output);
    setCopiedOutput(true);
    setTimeout(() => setCopiedOutput(false), 1600);
  };

  return (
    <aside className="w-full xl:w-[450px] shrink-0 bg-slate-50 flex flex-col overflow-y-auto">
      <div className="px-5 py-3.5 bg-white border-b border-slate-200 flex items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Inspector views"
          className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'preview'}
            onClick={() => setActiveTab('preview')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'preview'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Variables & Preview
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'runner'}
            onClick={() => setActiveTab('runner')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'runner'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Test Runner
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            setActiveTab('runner');
            onRunPrompt(thinkingLevel, isJsonPreset || forceJson);
          }}
          disabled={isRunning || !runCompiled.userPrompt.trim()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          {isRunning ? (
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Play className="w-3.5 h-3.5" />
          )}
          <span>{isRunning ? 'Running...' : 'Run Prompt'}</span>
        </button>
      </div>

      {activeTab === 'preview' ? (
        <div className="p-5 space-y-6">
          <section className="space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">Template Variables</h2>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                {variables.length} detected
              </span>
            </div>

            {variables.length === 0 ? (
              <div className="p-4 bg-white border border-slate-200 rounded-lg text-xs text-slate-500 leading-relaxed">
                Wrap any placeholder in double braces such as{' '}
                <code className="font-mono text-slate-800 bg-slate-100 px-1 py-0.5 rounded">
                  {'{{topic}}'}
                </code>{' '}
                inside your prompt to create live test inputs here.
              </div>
            ) : (
              <div className="space-y-3 bg-white border border-slate-200 rounded-lg p-4">
                {variables.map((varName) => (
                  <div key={varName} className="space-y-1">
                    <label
                      htmlFor={`var-${varName}`}
                      className="block text-xs font-mono font-medium text-slate-700"
                    >
                      {`{{${varName}}}`}
                    </label>
                    <textarea
                      id={`var-${varName}`}
                      rows={
                        (variableValues[varName] ?? '').includes('\n') ||
                        (variableValues[varName] ?? '').length > 60
                          ? 2
                          : 1
                      }
                      value={variableValues[varName] ?? ''}
                      onChange={(e) => onChangeVariableValue(varName, e.target.value)}
                      placeholder={`Value for ${varName}...`}
                      className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 transition-colors resize-y"
                    />
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">Compiled Prompt</h2>

              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={interpolatePreview}
                    onChange={(e) => onToggleInterpolate(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span>Fill variables</span>
                </label>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                {(
                  [
                    { id: CompilerFormat.Markdown, label: 'Markdown' },
                    { id: CompilerFormat.Xml, label: 'XML Tags' },
                    { id: CompilerFormat.Plain, label: 'Plain' },
                  ] as const
                ).map((fmt) => (
                  <button
                    key={fmt.id}
                    type="button"
                    onClick={() => onChangeCompilerFormat(fmt.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      prompt.compilerFormat === fmt.id
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {fmt.label}
                  </button>
                ))}
              </div>

              <div className="text-xs text-slate-500 font-mono tabular-nums">
                {charCount} chars · {wordCount} words · ~{tokenEstimate} tok
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
              {compiled.systemInstruction && (
                <div className="p-4 space-y-1.5">
                  <div className="text-xs font-semibold text-slate-500">System Instruction</div>
                  <pre className="text-xs font-mono text-slate-800 whitespace-pre-wrap break-words leading-relaxed">
                    {compiled.systemInstruction}
                  </pre>
                </div>
              )}

              <div className="p-4 space-y-1.5">
                <div className="text-xs font-semibold text-slate-500">Prompt Body</div>
                {compiled.userPrompt ? (
                  <pre className="text-xs font-mono text-slate-900 whitespace-pre-wrap break-words leading-relaxed">
                    {compiled.userPrompt}
                  </pre>
                ) : (
                  <p className="text-xs text-slate-400 italic">
                    Start typing in the composer to see your compiled prompt here.
                  </p>
                )}
              </div>
            </div>
          </section>
        </div>
      ) : (
        <div className="p-5 space-y-5 flex-1 flex flex-col">
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="thinking-level-select"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Reasoning Depth
                </label>
                <select
                  id="thinking-level-select"
                  value={thinkingLevel}
                  onChange={(e) => setThinkingLevel(e.target.value as ThinkingPreset)}
                  className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:border-blue-600"
                >
                  <option value={ThinkingPreset.High}>High (Balanced Default)</option>
                  <option value={ThinkingPreset.Medium}>Medium (Faster)</option>
                  <option value={ThinkingPreset.Low}>Low (Lowest Latency)</option>
                </select>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none pt-4">
                <input
                  type="checkbox"
                  checked={isJsonPreset || forceJson}
                  disabled={isJsonPreset}
                  onChange={(e) => setForceJson(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                <span>Enforce JSON Response</span>
              </label>
            </div>

            {variables.length > 0 && (
              <p className="text-xs text-slate-500">
                Testing with {variables.length} interpolated{' '}
                {variables.length === 1 ? 'variable' : 'variables'}. Switch to Variables & Preview
                to adjust values.
              </p>
            )}
          </div>

          {runError && (
            <div
              role="alert"
              className="p-4 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 leading-relaxed"
            >
              <div className="font-semibold text-red-900 mb-1">Execution Error</div>
              <p>{runError}</p>
            </div>
          )}

          <div className="flex-1 bg-white border border-slate-200 rounded-lg flex flex-col min-h-[280px]">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">Model Output</span>
              {runResult && (
                <div className="flex items-center gap-3">
                  <span className="text-xs text-slate-500 font-mono tabular-nums">
                    {runResult.model} · {runResult.latencyMs}ms · {runResult.output.length} chars
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyOutput}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                  >
                    {copiedOutput ? (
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
                </div>
              )}
            </div>

            <div className="p-4 flex-1 overflow-y-auto">
              {isRunning ? (
                <div className="space-y-2.5 animate-pulse" aria-busy="true">
                  <div className="h-3.5 bg-slate-200 rounded w-3/4" />
                  <div className="h-3.5 bg-slate-200 rounded w-full" />
                  <div className="h-3.5 bg-slate-200 rounded w-5/6" />
                  <div className="h-3.5 bg-slate-200 rounded w-2/3" />
                </div>
              ) : runResult ? (
                <pre className="text-xs font-mono text-slate-900 whitespace-pre-wrap break-words leading-relaxed">
                  {runResult.output || '(Model returned an empty string)'}
                </pre>
              ) : (
                <div className="h-full flex flex-col items-center justify-center text-center py-10 space-y-2">
                  <p className="text-sm font-medium text-slate-700">Ready to test your prompt</p>
                  <p className="text-xs text-slate-500 max-w-xs leading-relaxed">
                    Click Run Prompt above to execute your compiled prompt and inspect the live
                    response.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
