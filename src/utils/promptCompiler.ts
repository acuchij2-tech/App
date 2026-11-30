import {
  CompilerFormat,
  EditorMode,
  OutputFormatPreset,
  PromptDocument,
} from '../types/prompt';

const VARIABLE_REGEX = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;

export const OUTPUT_FORMAT_LABELS: Record<OutputFormatPreset, string> = {
  [OutputFormatPreset.Freeform]: 'Freeform Prose',
  [OutputFormatPreset.MarkdownReport]: 'Markdown Report',
  [OutputFormatPreset.JsonObject]: 'JSON Object',
  [OutputFormatPreset.BulletChecklist]: 'Bullet Checklist',
  [OutputFormatPreset.CodeBlock]: 'Code Only',
  [OutputFormatPreset.ComparisonTable]: 'Comparison Table',
};

export const OUTPUT_FORMAT_GUIDANCE: Record<OutputFormatPreset, string> = {
  [OutputFormatPreset.Freeform]: '',
  [OutputFormatPreset.MarkdownReport]:
    'Format the response as a well-structured Markdown document with clear headings and concise paragraphs.',
  [OutputFormatPreset.JsonObject]:
    'Return valid JSON only without markdown fences or surrounding commentary.',
  [OutputFormatPreset.BulletChecklist]:
    'Present the output as a scannable action checklist using bullet points and bold lead-ins.',
  [OutputFormatPreset.CodeBlock]:
    'Return clean, production-ready code inside a single fenced code block with minimal inline comments.',
  [OutputFormatPreset.ComparisonTable]:
    'Organize the primary findings in a Markdown comparison table followed by a brief recommendation.',
};

export function extractVariables(doc: PromptDocument): string[] {
  const sources =
    doc.mode === EditorMode.Raw
      ? [doc.rawPrompt]
      : [
          doc.role,
          doc.task,
          doc.context,
          doc.constraints,
          doc.outputInstructions,
          ...doc.examples.flatMap((ex) => [ex.input, ex.output]),
        ];

  const seen = new Set<string>();
  const ordered: string[] = [];

  for (const source of sources) {
    if (!source) continue;
    let match: RegExpExecArray | null;
    const regex = new RegExp(VARIABLE_REGEX.source, 'g');
    while ((match = regex.exec(source)) !== null) {
      const name = match[1];
      if (!seen.has(name)) {
        seen.add(name);
        ordered.push(name);
      }
    }
  }

  return ordered;
}

export function interpolateText(
  text: string,
  values: Record<string, string>,
  interpolate: boolean
): string {
  if (!interpolate || !text) return text;
  return text.replace(VARIABLE_REGEX, (fullMatch, name: string) => {
    const val = values[name];
    return val !== undefined && val.length > 0 ? val : fullMatch;
  });
}

export interface CompiledPromptOutput {
  systemInstruction: string;
  userPrompt: string;
  fullCombined: string;
}

export function compilePrompt(
  doc: PromptDocument,
  values: Record<string, string>,
  interpolate: boolean
): CompiledPromptOutput {
  if (doc.mode === EditorMode.Raw) {
    const raw = interpolateText(doc.rawPrompt.trim(), values, interpolate);
    return {
      systemInstruction: '',
      userPrompt: raw,
      fullCombined: raw,
    };
  }

  const role = interpolateText(doc.role.trim(), values, interpolate);
  const task = interpolateText(doc.task.trim(), values, interpolate);
  const context = interpolateText(doc.context.trim(), values, interpolate);
  const constraints = interpolateText(doc.constraints.trim(), values, interpolate);
  const customFormat = interpolateText(doc.outputInstructions.trim(), values, interpolate);
  const presetFormat = OUTPUT_FORMAT_GUIDANCE[doc.outputFormat];
  const combinedFormat = [presetFormat, customFormat].filter(Boolean).join('\n');

  const validExamples = doc.examples
    .map((ex) => ({
      input: interpolateText(ex.input.trim(), values, interpolate),
      output: interpolateText(ex.output.trim(), values, interpolate),
    }))
    .filter((ex) => ex.input.length > 0 || ex.output.length > 0);

  const sections: Array<{ label: string; tag: string; body: string }> = [];

  if (task) {
    sections.push({ label: 'Objective', tag: 'objective', body: task });
  }
  if (context) {
    sections.push({ label: 'Context', tag: 'context', body: context });
  }
  if (constraints) {
    sections.push({ label: 'Constraints', tag: 'constraints', body: constraints });
  }
  if (combinedFormat) {
    sections.push({ label: 'Output Format', tag: 'output_format', body: combinedFormat });
  }
  if (validExamples.length > 0) {
    const examplesBody = validExamples
      .map((ex, index) => {
        if (doc.compilerFormat === CompilerFormat.Xml) {
          return `<example index="${index + 1}">\n  <input>${ex.input}</input>\n  <output>${ex.output}</output>\n</example>`;
        }
        return `Example ${index + 1}:\nInput: ${ex.input}\nOutput: ${ex.output}`;
      })
      .join('\n\n');
    sections.push({ label: 'Examples', tag: 'examples', body: examplesBody });
  }

  const formatSection = (label: string, tag: string, body: string): string => {
    if (doc.compilerFormat === CompilerFormat.Xml) {
      return `<${tag}>\n${body}\n</${tag}>`;
    }
    if (doc.compilerFormat === CompilerFormat.Markdown) {
      return `## ${label}\n${body}`;
    }
    return `${label.toUpperCase()}:\n${body}`;
  };

  const userPrompt = sections
    .map((s) => formatSection(s.label, s.tag, s.body))
    .join('\n\n');

  const fullParts: string[] = [];
  if (role) {
    fullParts.push(formatSection('Role', 'role', role));
  }
  if (userPrompt) {
    fullParts.push(userPrompt);
  }

  return {
    systemInstruction: role,
    userPrompt,
    fullCombined: fullParts.join('\n\n'),
  };
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.ceil(trimmed.length / 4);
}

export function formatRelativeTime(isoDate: string): string {
  const diffMs = Date.now() - new Date(isoDate).getTime();
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(isoDate).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

export function buildMarkdownExport(
  doc: PromptDocument,
  values: Record<string, string>,
  interpolate: boolean
): string {
  const compiled = compilePrompt(doc, values, interpolate);
  const variables = extractVariables(doc);
  const lines = [
    `# ${doc.title || 'Untitled Prompt'}`,
    '',
    `Category: ${doc.category}`,
    `Updated: ${new Date(doc.updatedAt).toISOString()}`,
    '',
  ];

  if (variables.length > 0) {
    lines.push('## Variables', '');
    for (const v of variables) {
      const val = values[v];
      lines.push(`- \`{{${v}}}\`: ${val ? val : '(unset)'}`);
    }
    lines.push('');
  }

  lines.push('## Prompt', '', compiled.fullCombined || '(empty)');
  return lines.join('\n');
}

export function buildJsonExport(
  doc: PromptDocument,
  values: Record<string, string>,
  interpolate: boolean
): string {
  const compiled = compilePrompt(doc, values, interpolate);
  const variables = extractVariables(doc);
  return JSON.stringify(
    {
      title: doc.title || 'Untitled Prompt',
      category: doc.category,
      mode: doc.mode,
      compilerFormat: doc.compilerFormat,
      variables: variables.reduce<Record<string, string>>((acc, key) => {
        acc[key] = values[key] ?? '';
        return acc;
      }, {}),
      systemInstruction: compiled.systemInstruction,
      prompt: compiled.userPrompt,
      combinedPrompt: compiled.fullCombined,
      updatedAt: doc.updatedAt,
    },
    null,
    2
  );
}
