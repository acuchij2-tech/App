import { Plus, Search, Star, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { PromptCategory, PromptDocument } from '../types/prompt';
import { formatRelativeTime } from '../utils/promptCompiler';

interface SidebarProps {
  prompts: PromptDocument[];
  activePromptId: string;
  onSelectPrompt: (id: string) => void;
  onCreatePrompt: () => void;
  onDeletePrompt: (id: string) => void;
  onToggleStar: (id: string) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

type SidebarFilter = 'All' | 'Starred' | PromptCategory;

const FILTER_OPTIONS: SidebarFilter[] = [
  'All',
  'Starred',
  PromptCategory.Engineering,
  PromptCategory.Writing,
  PromptCategory.Analysis,
  PromptCategory.StructuredData,
  PromptCategory.General,
];

export function Sidebar({
  prompts,
  activePromptId,
  onSelectPrompt,
  onCreatePrompt,
  onDeletePrompt,
  onToggleStar,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<SidebarFilter>('All');

  const filteredPrompts = useMemo(() => {
    const query = search.trim().toLowerCase();
    return prompts
      .filter((p) => {
        if (filter === 'Starred' && !p.starred) return false;
        if (filter !== 'All' && filter !== 'Starred' && p.category !== filter) return false;
        if (!query) return true;
        return (
          p.title.toLowerCase().includes(query) ||
          p.task.toLowerCase().includes(query) ||
          p.role.toLowerCase().includes(query) ||
          p.rawPrompt.toLowerCase().includes(query)
        );
      })
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }, [prompts, search, filter]);

  const content = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200 w-[272px]">
      <div className="p-4 border-b border-slate-200 space-y-3">
        <div className="flex items-center justify-between lg:hidden">
          <span className="text-sm font-semibold text-slate-900">Prompt Library</span>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close library"
            className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            onCreatePrompt();
            onCloseMobile();
          }}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          <Plus className="w-4 h-4" />
          <span>Create New Prompt</span>
        </button>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search prompts..."
            aria-label="Search saved prompts"
            className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 transition-colors"
          />
        </div>

        <div>
          <label htmlFor="library-filter" className="sr-only">
            Filter prompts by category
          </label>
          <select
            id="library-filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value as SidebarFilter)}
            className="w-full px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-blue-600"
          >
            {FILTER_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt === 'All' ? 'All Categories' : opt}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between text-xs text-slate-500">
        <span>Saved Prompts</span>
        <span className="font-mono tabular-nums">{filteredPrompts.length}</span>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
        {filteredPrompts.length === 0 ? (
          <div className="p-6 text-center space-y-2">
            <p className="text-sm font-medium text-slate-700">No matching prompts</p>
            <p className="text-xs text-slate-500">
              Adjust your search filter or start a fresh draft above.
            </p>
          </div>
        ) : (
          filteredPrompts.map((item) => {
            const isActive = item.id === activePromptId;
            return (
              <div
                key={item.id}
                className={`group relative flex items-center justify-between gap-2 px-4 py-3 transition-colors ${
                  isActive ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectPrompt(item.id);
                    onCloseMobile();
                  }}
                  className="flex-1 min-w-0 text-left focus-visible:outline-2 focus-visible:outline-blue-600 rounded"
                >
                  <div
                    className={`text-sm truncate ${
                      isActive ? 'font-semibold text-blue-700' : 'font-medium text-slate-900'
                    }`}
                  >
                    {item.title.trim() || 'Untitled Prompt'}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500 truncate">
                    <span>{item.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {formatRelativeTime(item.updatedAt)}
                    </span>
                  </div>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onToggleStar(item.id)}
                    aria-label={item.starred ? 'Remove from starred' : 'Star prompt'}
                    className={`w-8 h-8 inline-flex items-center justify-center rounded-md transition-colors ${
                      item.starred
                        ? 'text-amber-600 hover:bg-amber-50'
                        : 'text-slate-300 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Star className={`w-3.5 h-3.5 ${item.starred ? 'fill-amber-500' : ''}`} />
                  </button>

                  {prompts.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onDeletePrompt(item.id)}
                      aria-label={`Delete ${item.title || 'prompt'}`}
                      className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-300 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-red-600 hover:bg-red-50 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0">{content}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
}
