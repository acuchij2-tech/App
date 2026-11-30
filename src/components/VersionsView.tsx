import { History, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { PromptDocument, PromptSnapshot } from '../types/prompt';

interface VersionsViewProps {
  prompt: PromptDocument;
  onSaveSnapshot: (note: string) => void;
  onRestoreSnapshot: (snapshot: PromptSnapshot) => void;
  onDeleteSnapshot: (snapshotId: string) => void;
}

export function VersionsView({
  prompt,
  onSaveSnapshot,
  onRestoreSnapshot,
  onDeleteSnapshot,
}: VersionsViewProps) {
  const [note, setNote] = useState('');
  const [restoredId, setRestoredId] = useState<string | null>(null);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveSnapshot(note.trim());
    setNote('');
  };

  const handleRestore = (snap: PromptSnapshot) => {
    onRestoreSnapshot(snap);
    setRestoredId(snap.id);
    setTimeout(() => setRestoredId(null), 1800);
  };

  const ordered = [...prompt.snapshots].sort((a, b) => b.version - a.version);

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50 p-6 lg:p-10">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-6">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Version History
            </h1>
            <p className="text-sm text-slate-600">
              Snapshots for{' '}
              <span className="font-semibold text-slate-900">
                {prompt.title.trim() || 'Untitled Prompt'}
              </span>
            </p>
          </div>

          <form onSubmit={handleCreate} className="flex items-center gap-2">
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Snapshot note..."
              aria-label="Snapshot note"
              className="w-56 px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <History className="w-3.5 h-3.5" />
              <span>Save Snapshot</span>
            </button>
          </form>
        </div>

        {ordered.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-800">No saved snapshots yet</p>
            <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
              Save a version snapshot before experimenting with major rewrites so you can compare
              or restore previous prompt structures anytime.
            </p>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
            {ordered.map((snap) => (
              <div key={snap.id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2.5 text-sm font-semibold text-slate-900">
                      <span className="font-mono tabular-nums">v{snap.version}</span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span>{snap.note || 'Manual snapshot'}</span>
                    </div>
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono tabular-nums">
                        {new Date(snap.createdAt).toLocaleString()}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="capitalize">{snap.mode} mode</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleRestore(snap)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{restoredId === snap.id ? 'Restored' : 'Restore'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteSnapshot(snap.id)}
                      aria-label={`Delete version ${snap.version}`}
                      className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono text-slate-700 whitespace-pre-wrap line-clamp-4 leading-relaxed">
                  {snap.mode === 'raw'
                    ? snap.rawPrompt || '(Empty raw prompt)'
                    : [snap.role, snap.task, snap.context].filter(Boolean).join('\n\n') ||
                      '(Empty structured prompt)'}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
