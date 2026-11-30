import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import { STARTER_TEMPLATES } from '../data/starterTemplates';
import { PromptCategory, StarterTemplate } from '../types/prompt';

interface TemplatesGalleryProps {
  onUseTemplate: (template: StarterTemplate) => void;
  onStartBlank: () => void;
}

type TemplateFilter = 'All' | PromptCategory;

export function TemplatesGallery({ onUseTemplate, onStartBlank }: TemplatesGalleryProps) {
  const [filter, setFilter] = useState<TemplateFilter>('All');

  const categories: TemplateFilter[] = [
    'All',
    PromptCategory.Engineering,
    PromptCategory.StructuredData,
    PromptCategory.Writing,
    PromptCategory.Analysis,
  ];

  const visibleTemplates = STARTER_TEMPLATES.filter((t) =>
    filter === 'All' ? true : t.category === filter
  );

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50 p-6 lg:p-10">
      <div className="max-w-5xl mx-auto space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-6">
          <div className="space-y-1.5 max-w-2xl">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Starter Templates
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Start from a structured blueprint with pre-configured constraints, output formats,
              and reusable variables, or open a clean blank draft.
            </p>
          </div>

          <button
            type="button"
            onClick={onStartBlank}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Start Blank Prompt
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setFilter(cat)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                filter === cat
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {visibleTemplates.map((tpl) => {
            const varCount = Object.keys(tpl.variableDefaults).length;
            return (
              <article
                key={tpl.id}
                className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5"
              >
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span>{tpl.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {varCount} {varCount === 1 ? 'variable' : 'variables'}
                    </span>
                  </div>

                  <h2 className="text-base font-bold text-slate-900 leading-snug">
                    {tpl.title}
                  </h2>

                  <p className="text-sm text-slate-600 leading-relaxed">{tpl.summary}</p>

                  <div className="pt-2 border-t border-slate-100 text-xs font-mono text-slate-600 line-clamp-3 leading-relaxed">
                    {tpl.task}
                  </div>
                </div>

                <div className="pt-2 flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => onUseTemplate(tpl)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>Use Template</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}
