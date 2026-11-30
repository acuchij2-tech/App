import {
  CompilerFormat,
  EditorMode,
  OutputFormatPreset,
  PromptCategory,
  PromptDocument,
  StarterTemplate,
} from '../types/prompt';

export function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `p_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function createBlankPrompt(overrides?: Partial<PromptDocument>): PromptDocument {
  const now = new Date().toISOString();
  return {
    id: createId(),
    title: 'Untitled Prompt',
    category: PromptCategory.General,
    starred: false,
    mode: EditorMode.Structured,
    compilerFormat: CompilerFormat.Markdown,
    role: '',
    task: '',
    context: '',
    constraints: '',
    outputFormat: OutputFormatPreset.Freeform,
    outputInstructions: '',
    examples: [],
    rawPrompt: '',
    variableDefaults: {},
    snapshots: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

export const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    id: 'tpl_code_review',
    title: 'Pull Request Security & Architecture Review',
    summary:
      'Reviews diffs for edge cases, race conditions, security flaws, and maintainability without nitpicking style.',
    category: PromptCategory.Engineering,
    role: 'You are a principal software engineer conducting a focused code review on production systems.',
    task: 'Analyze the {{language}} code diff below and identify correctness bugs, security risks, and structural regressions.',
    context: 'Service domain: {{service_domain}}\nCode or diff to review:\n{{code_snippet}}',
    constraints:
      '- Ignore formatting or subjective naming preferences.\n- Only flag issues with concrete failure modes.\n- Provide a minimal corrected snippet for every critical finding.',
    outputFormat: OutputFormatPreset.MarkdownReport,
    outputInstructions:
      'Group findings under Critical, Moderate, and Minor headings. Lead with a 2-sentence summary.',
    examples: [],
    variableDefaults: {
      language: 'TypeScript',
      service_domain: 'Payment webhook handler',
      code_snippet:
        'app.post("/webhook", (req, res) => {\n  const event = req.body;\n  if (event.type === "paid") markPaid(event.orderId);\n  res.sendStatus(200);\n});',
    },
  },
  {
    id: 'tpl_json_extractor',
    title: 'Structured Entity Extractor',
    summary:
      'Converts unstructured customer emails, tickets, or meeting transcripts into strict typed JSON records.',
    category: PromptCategory.StructuredData,
    role: 'You are a deterministic data extraction engine specializing in {{domain}} records.',
    task: 'Extract key entities, action items, urgency level, and sentiment from the source text into JSON.',
    context: 'Source text:\n{{source_text}}',
    constraints:
      '- Never invent fields or values absent from the source text.\n- Use null for missing optional properties.\n- Normalize all dates to ISO-8601 (YYYY-MM-DD).',
    outputFormat: OutputFormatPreset.JsonObject,
    outputInstructions:
      'Schema: { "summary": string, "urgency": "low" | "medium" | "high", "entities": string[], "actionItems": [{ "owner": string | null, "task": string, "dueDate": string | null }] }',
    examples: [
      {
        input:
          'Hi team, Priya needs the SOC2 audit export sent to Acme Corp by 2026-12-01. Priority is high.',
        output:
          '{"summary":"SOC2 audit export requested for Acme Corp.","urgency":"high","entities":["Priya","SOC2","Acme Corp"],"actionItems":[{"owner":"Priya","task":"Send SOC2 audit export to Acme Corp","dueDate":"2026-12-01"}]}',
      },
    ],
    variableDefaults: {
      domain: 'B2B customer support',
      source_text:
        'Jordan called about invoice #4812 failing to sync in QuickBooks. Can Maya investigate before Friday?',
    },
  },
  {
    id: 'tpl_editorial_rewrite',
    title: 'Executive Release Note Distiller',
    summary:
      'Transforms raw engineering changelogs into crisp customer-facing product updates with zero fluff.',
    category: PromptCategory.Writing,
    role: 'You are a senior product editor writing clear, understated release communications for {{audience}}.',
    task: 'Rewrite the raw technical changelog into a concise release brief that highlights user impact.',
    context: 'Product name: {{product_name}}\nRaw notes:\n{{raw_notes}}',
    constraints:
      '- Avoid hype words such as revolutionary, seamless, or game-changing.\n- Keep total length under 180 words.\n- Use active verbs and concrete outcomes.',
    outputFormat: OutputFormatPreset.BulletChecklist,
    outputInstructions:
      'Include a 1-sentence headline summary followed by 3–5 bulleted updates grouped by impact.',
    examples: [],
    variableDefaults: {
      audience: 'enterprise workspace administrators',
      product_name: 'LedgerSync',
      raw_notes:
        'Added CSV batch import up to 50k rows, fixed SSO SAML clock skew tolerance to 120s, reduced dashboard query p95 from 840ms to 190ms.',
    },
  },
  {
    id: 'tpl_decision_matrix',
    title: 'Vendor & Architecture Trade-off Matrix',
    summary:
      'Evaluates competing technical or vendor options across weighted criteria and surfaces hidden operational risks.',
    category: PromptCategory.Analysis,
    role: 'You are an objective staff architect preparing a decision memo for engineering leadership.',
    task: 'Compare {{option_a}} against {{option_b}} for our {{use_case}} requirements.',
    context: 'Team constraints: {{constraints_context}}',
    constraints:
      '- State assumptions explicitly before scoring.\n- Highlight switching costs and operational maintenance burden.\n- Avoid fence-sitting; end with a clear recommendation.',
    outputFormat: OutputFormatPreset.ComparisonTable,
    outputInstructions:
      'Evaluate across Reliability, Cost Predictability, Developer Velocity, and Lock-in Risk.',
    examples: [],
    variableDefaults: {
      option_a: 'Managed Postgres',
      option_b: 'SQLite on NVMe',
      use_case: 'multi-tenant analytics backend',
      constraints_context: '4-person backend team, 200 writes/sec peak, EU residency required',
    },
  },
];

export function instantiateTemplate(template: StarterTemplate): PromptDocument {
  const now = new Date().toISOString();
  return {
    id: createId(),
    title: template.title,
    category: template.category,
    starred: false,
    mode: EditorMode.Structured,
    compilerFormat: CompilerFormat.Markdown,
    role: template.role,
    task: template.task,
    context: template.context,
    constraints: template.constraints,
    outputFormat: template.outputFormat,
    outputInstructions: template.outputInstructions,
    examples: template.examples.map((ex) => ({ ...ex, id: createId() })),
    rawPrompt: '',
    variableDefaults: { ...template.variableDefaults },
    snapshots: [],
    createdAt: now,
    updatedAt: now,
  };
}
