import { Braces, CopyPlus, History, Plus, RotateCcw, Star, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  EditorMode,
  OutputFormatPreset,
  PromptCategory,
  PromptDocument,
} from '../types/prompt';
import {
  OUTPUT_FORMAT_LABELS,
  compilePrompt,
  formatRelativeTime,
} from '../utils/promptCompiler';
import { createId } from '../data/starterTemplates';

interface PromptComposerProps {
  prompt: PromptDocument;
  variableValues: Record<string, string>;
  onChangePrompt: (updater: (prev: PromptDocument) => PromptDocument) => void;
  onSaveSnapshot: (note: string) => void;
  onDuplicatePrompt: () => void;
  onResetDraft: () => void;
}

type TextFieldKey = 'role' | 'task' | 'context' | 'constraints' | 'outputInstructions' | 'rawPrompt';

export function PromptComposer({
  prompt,
  variableValues,
  onChangePrompt,
  onSaveSnapshot,
  onDuplicatePrompt,
  onResetDraft,
}: PromptComposerProps) {
  const [snapshotNote, setSnapshotNote] = useState('');
  const [snapshotSavedMsg, setSnapshotSavedMsg] = useState(false);
  const [activeField, setActiveField] = useState<TextFieldKey>('task');
  const [newVarName, setNewVarName] = useState('');
  const [showVarInput, setShowVarInput] = useState(false);

  const fieldRefs = useRef<Partial<Record<TextFieldKey, HTMLTextAreaElement | null>>>({});

  const updateField = <K extends keyof PromptDocument>(key: K, value: PromptDocument[K]) => {
    onChangePrompt((prev) => ({
      ...prev,
      [key]: value,
      updatedAt: new Date().toISOString(),
    }));
  };

  const handleModeSwitch = (nextMode: EditorMode) => {
    if (nextMode === prompt.mode) return;
    if (nextMode === EditorMode.Raw && !prompt.rawPrompt.trim()) {
      const compiled = compilePrompt(prompt, variableValues, false);
      onChangePrompt((prev) => ({
        ...prev,
        mode: nextMode,
        rawPrompt: compiled.fullCombined,
        updatedAt: new Date().toISOString(),
      }));
      return;
    }
    updateField('mode', nextMode);
  };

  const handleInsertVariable = (rawName: string) => {
    const clean = rawName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_.-]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (!clean) return;

    const token = `{{${clean}}}`;
    const targetField: TextFieldKey =
      prompt.mode === EditorMode.Raw ? 'rawPrompt' : activeField;
    const el = fieldRefs.current[targetField];
    const currentValue = prompt[targetField];

    if (el) {
      const start = el.selectionStart ?? currentValue.length;
      const end = el.selectionEnd ?? currentValue.length;
      const nextValue = currentValue.slice(0, start) + token + currentValue.slice(end);
      updateField(targetField, nextValue);
      requestAnimationFrame(() => {
        el.focus();
        const pos = start + token.length;
        el.setSelectionRange(pos, pos);
      });
    } else {
      updateField(targetField, currentValue ? `${currentValue} ${token}` : token);
    }

    setNewVarName('');
    setShowVarInput(false);
  };

  const handleAddExample = () => {
    updateField('examples', [
      ...prompt.examples,
      { id: createId(), input: '', output: '' },
    ]);
  };

  const handleUpdateExample = (id: string, side: 'input' | 'output', value: string) => {
    updateField(
      'examples',
      prompt.examples.map((ex) => (ex.id === id ? { ...ex, [side]: value } : ex))
    );
  };

  const handleRemoveExample = (id: string) => {
    updateField(
      'examples',
      prompt.examples.filter((ex) => ex.id !== id)
    );
  };

  const handleCreateSnapshot = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveSnapshot(snapshotNote.trim());
    setSnapshotNote('');
    setSnapshotSavedMsg(true);
    setTimeout(() => setSnapshotSavedMsg(false), 1800);
  };

  return (
    <div className="flex-1 min-w-0 flex flex-col bg-white border-r border-slate-200 overflow-y-auto">
      <div className="px-6 py-5 border-b border-slate-200 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex-1 min-w-[240px]">
            <label htmlFor="prompt-title-input" className="sr-only">
              Prompt title
            </label>
            <input
              id="prompt-title-input"
              type="text"
              value={prompt.title}
              onChange={(e) => updateField('title', e.target.value)}
              placeholder="Name your prompt..."
              className="w-full text-xl font-bold tracking-tight text-slate-900 placeholder:text-slate-400 bg-transparent border-0 border-b border-transparent focus:border-blue-600 focus:outline-none pb-1 transition-colors"
            />
            <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
              <span>{prompt.category}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Updated {formatRelativeTime(prompt.updatedAt)}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {prompt.snapshots.length} {prompt.snapshots.length === 1 ? 'version' : 'versions'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <label htmlFor="prompt-category-select" className="sr-only">
              Prompt category
            </label>
            <select
              id="prompt-category-select"
              value={prompt.category}
              onChange={(e) => updateField('category', e.target.value as PromptCategory)}
              className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-blue-600"
            >
              {Object.values(PromptCategory).map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => updateField('starred', !prompt.starred)}
              aria-label={prompt.starred ? 'Unstar prompt' : 'Star prompt'}
              className={`w-9 h-9 inline-flex items-center justify-center rounded-lg border transition-colors ${
                prompt.starred
                  ? 'border-amber-200 bg-amber-50 text-amber-600'
                  : 'border-slate-200 bg-white text-slate-500 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Star className={`w-4 h-4 ${prompt.starred ? 'fill-amber-500' : ''}`} />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div
            role="tablist"
            aria-label="Prompt editor mode"
            className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
          >
            <button
              type="button"
              role="tab"
              aria-selected={prompt.mode === EditorMode.Structured}
              onClick={() => handleModeSwitch(EditorMode.Structured)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                prompt.mode === EditorMode.Structured
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Structured Builder
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={prompt.mode === EditorMode.Raw}
              onClick={() => handleModeSwitch(EditorMode.Raw)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                prompt.mode === EditorMode.Raw
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Raw Prompt
            </button>
          </div>

          <div className="flex items-center gap-2">
            {showVarInput ? (
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newVarName}
                  onChange={(e) => setNewVarName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleInsertVariable(newVarName);
                    } else if (e.key === 'Escape') {
                      setShowVarInput(false);
                    }
                  }}
                  placeholder="variable_name"
                  aria-label="New variable name"
                  autoFocus
                  className="w-36 px-2.5 py-1.5 text-xs font-mono border border-blue-600 rounded-md focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => handleInsertVariable(newVarName)}
                  className="px-2.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md whitespace-nowrap shrink-0"
                >
                  Insert
                </button>
                <button
                  type="button"
                  onClick={() => setShowVarInput(false)}
                  className="px-2 py-1.5 text-xs text-slate-500 hover:text-slate-800 whitespace-nowrap shrink-0"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowVarInput(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Braces className="w-3.5 h-3.5 text-blue-600" />
                <span>Insert Variable</span>
              </button>
            )}

            <button
              type="button"
              onClick={onDuplicatePrompt}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <CopyPlus className="w-3.5 h-3.5 text-slate-500" />
              <span>Duplicate</span>
            </button>
          </div>
        </div>
      </div>

      <div className="flex-1 p-6 space-y-6">
        {prompt.mode === EditorMode.Structured ? (
          <>
            <section className="space-y-2">
              <div className="flex items-baseline justify-between gap-4">
                <label htmlFor="field-role" className="text-sm font-semibold text-slate-900">
                  Role & Persona
                </label>
                <span className="text-xs text-slate-500">
                  Used as the system instruction
                </span>
              </div>
              <textarea
                id="field-role"
                ref={(el) => {
                  fieldRefs.current.role = el;
                }}
                onFocus={() => setActiveField('role')}
                rows={2}
                value={prompt.role}
                onChange={(e) => updateField('role', e.target.value)}
                placeholder="e.g. You are a senior technical writer specializing in API documentation for {{audience}}."
                className="w-full px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 bg-slate-50/70 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600 transition-colors resize-y"
              />
            </section>

            <section className="space-y-2">
              <div className="flex items-baseline justify-between gap-4">
                <label htmlFor="field-task" className="text-sm font-semibold text-slate-900">
                  Objective & Core Task
                </label>
                <span className="text-xs text-slate-500">
                  Use {'{{variable}}'} for reusable inputs
                </span>
              </div>
              <textarea
                id="field-task"
                ref={(el) => {
                  fieldRefs.current.task = el;
                }}
                onFocus={() => setActiveField('task')}
                rows={4}
                value={prompt.task}
                onChange={(e) => updateField('task', e.target.value)}
                placeholder="Clearly describe what the model should produce, analyze, or transform..."
                className="w-full px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 bg-slate-50/70 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600 transition-colors resize-y"
              />
            </section>

            <section className="space-y-2">
              <div className="flex items-baseline justify-between gap-4">
                <label htmlFor="field-context" className="text-sm font-semibold text-slate-900">
                  Context & Inputs
                </label>
                <span className="text-xs text-slate-500">
                  Background, audience, or input payload
                </span>
              </div>
              <textarea
                id="field-context"
                ref={(el) => {
                  fieldRefs.current.context = el;
                }}
                onFocus={() => setActiveField('context')}
                rows={3}
                value={prompt.context}
                onChange={(e) => updateField('context', e.target.value)}
                placeholder="Provide domain background or reference inputs such as {{source_text}}..."
                className="w-full px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 bg-slate-50/70 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600 transition-colors resize-y"
              />
            </section>

            <section className="space-y-2">
              <div className="flex items-baseline justify-between gap-4">
                <label
                  htmlFor="field-constraints"
                  className="text-sm font-semibold text-slate-900"
                >
                  Constraints & Guardrails
                </label>
                <span className="text-xs text-slate-500">
                  Rules, limits, and what to avoid
                </span>
              </div>
              <textarea
                id="field-constraints"
                ref={(el) => {
                  fieldRefs.current.constraints = el;
                }}
                onFocus={() => setActiveField('constraints')}
                rows={3}
                value={prompt.constraints}
                onChange={(e) => updateField('constraints', e.target.value)}
                placeholder="- Keep responses under 200 words&#10;- Cite only facts present in the source&#10;- Avoid filler introductions"
                className="w-full px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 bg-slate-50/70 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600 transition-colors resize-y"
              />
            </section>

            <section className="pt-2 border-t border-slate-200 space-y-3">
              <div className="flex items-baseline justify-between gap-4">
                <span className="text-sm font-semibold text-slate-900">Output Format</span>
                <span className="text-xs text-slate-500">
                  Preset structure plus custom schema notes
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {Object.values(OutputFormatPreset).map((preset) => {
                  const selected = prompt.outputFormat === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => updateField('outputFormat', preset)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                        selected
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {OUTPUT_FORMAT_LABELS[preset]}
                    </button>
                  );
                })}
              </div>

              <textarea
                id="field-output-instructions"
                ref={(el) => {
                  fieldRefs.current.outputInstructions = el;
                }}
                onFocus={() => setActiveField('outputInstructions')}
                rows={2}
                value={prompt.outputInstructions}
                onChange={(e) => updateField('outputInstructions', e.target.value)}
                placeholder="Optional schema, column names, or section ordering..."
                aria-label="Additional output format instructions"
                className="w-full px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 bg-slate-50/70 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600 transition-colors resize-y"
              />
            </section>

            <section className="pt-2 border-t border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Few-Shot Examples</h3>
                  <p className="text-xs text-slate-500">
                    Anchor edge cases with concrete input/output pairs
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAddExample}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Example</span>
                </button>
              </div>

              {prompt.examples.length > 0 && (
                <div className="space-y-4">
                  {prompt.examples.map((ex, idx) => (
                    <div
                      key={ex.id}
                      className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-700 font-mono tabular-nums">
                          Example {idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveExample(ex.id)}
                          aria-label={`Remove example ${idx + 1}`}
                          className="text-xs text-slate-500 hover:text-red-600 inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Remove</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-600">
                            Sample Input
                          </label>
                          <textarea
                            rows={3}
                            value={ex.input}
                            onChange={(e) => handleUpdateExample(ex.id, 'input', e.target.value)}
                            placeholder="Input text..."
                            className="w-full px-3 py-2 text-xs font-mono leading-relaxed bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-600">
                            Expected Output
                          </label>
                          <textarea
                            rows={3}
                            value={ex.output}
                            onChange={(e) => handleUpdateExample(ex.id, 'output', e.target.value)}
                            placeholder="Ideal response..."
                            className="w-full px-3 py-2 text-xs font-mono leading-relaxed bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        ) : (
          <section className="space-y-2 h-full flex flex-col">
            <div className="flex items-center justify-between gap-4">
              <label htmlFor="field-raw" className="text-sm font-semibold text-slate-900">
                Raw Prompt Template
              </label>
              <button
                type="button"
                onClick={() => {
                  const compiled = compilePrompt(
                    { ...prompt, mode: EditorMode.Structured },
                    variableValues,
                    false
                  );
                  updateField('rawPrompt', compiled.fullCombined);
                }}
                className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap shrink-0"
              >
                Pull from Structured Fields
              </button>
            </div>
            <textarea
              id="field-raw"
              ref={(el) => {
                fieldRefs.current.rawPrompt = el;
              }}
              onFocus={() => setActiveField('rawPrompt')}
              rows={18}
              value={prompt.rawPrompt}
              onChange={(e) => updateField('rawPrompt', e.target.value)}
              placeholder="Write your complete prompt directly. Any {{variable}} placeholders will appear automatically in the inspector..."
              className="flex-1 min-h-[380px] w-full px-4 py-3 text-sm font-mono leading-relaxed text-slate-900 placeholder:text-slate-400 bg-slate-50/70 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600 transition-colors resize-y"
            />
          </section>
        )}
      </div>

      <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/60 flex flex-wrap items-center justify-between gap-3">
        <form onSubmit={handleCreateSnapshot} className="flex items-center gap-2 flex-1 min-w-[240px]">
          <input
            type="text"
            value={snapshotNote}
            onChange={(e) => setSnapshotNote(e.target.value)}
            placeholder="Version note (optional)..."
            aria-label="Version snapshot note"
            className="flex-1 max-w-xs px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <History className="w-3.5 h-3.5" />
            <span>{snapshotSavedMsg ? 'Snapshot Saved' : 'Save Version'}</span>
          </button>
        </form>

        <button
          type="button"
          onClick={onResetDraft}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-500 hover:text-slate-900 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Clear Fields</span>
        </button>
      </div>
    </div>
  );
}
