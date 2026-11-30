export enum PromptCategory {
  General = 'General',
  Engineering = 'Engineering',
  Writing = 'Writing',
  Analysis = 'Analysis',
  StructuredData = 'Structured Data',
}

export enum EditorMode {
  Structured = 'structured',
  Raw = 'raw',
}

export enum CompilerFormat {
  Markdown = 'markdown',
  Xml = 'xml',
  Plain = 'plain',
}

export enum OutputFormatPreset {
  Freeform = 'freeform',
  MarkdownReport = 'markdown_report',
  JsonObject = 'json',
  BulletChecklist = 'checklist',
  CodeBlock = 'code',
  ComparisonTable = 'table',
}

export enum ThinkingPreset {
  High = 'HIGH',
  Medium = 'MEDIUM',
  Low = 'LOW',
}

export interface PromptExample {
  id: string;
  input: string;
  output: string;
}

export interface PromptSnapshot {
  id: string;
  version: number;
  note: string;
  createdAt: string;
  title: string;
  mode: EditorMode;
  role: string;
  task: string;
  context: string;
  constraints: string;
  outputFormat: OutputFormatPreset;
  outputInstructions: string;
  examples: PromptExample[];
  rawPrompt: string;
}

export interface PromptDocument {
  id: string;
  title: string;
  category: PromptCategory;
  starred: boolean;
  mode: EditorMode;
  compilerFormat: CompilerFormat;
  role: string;
  task: string;
  context: string;
  constraints: string;
  outputFormat: OutputFormatPreset;
  outputInstructions: string;
  examples: PromptExample[];
  rawPrompt: string;
  variableDefaults: Record<string, string>;
  snapshots: PromptSnapshot[];
  updatedAt: string;
  createdAt: string;
}

export interface PromptRunResult {
  output: string;
  latencyMs: number;
  model: string;
}

export interface StarterTemplate {
  id: string;
  title: string;
  summary: string;
  category: PromptCategory;
  role: string;
  task: string;
  context: string;
  constraints: string;
  outputFormat: OutputFormatPreset;
  outputInstructions: string;
  examples: Array<Omit<PromptExample, 'id'>>;
  variableDefaults: Record<string, string>;
}
