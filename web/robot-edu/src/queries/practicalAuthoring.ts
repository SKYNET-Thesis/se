import type { ApiDeliveryOption, ApiPracticalTemplate } from '../lib/api';
import { blocklyToPython, type BlocklyState } from '../lib/blocklyToPython';
import { buildCriteria, emptyCriteriaForm, formFromCriteria, type CriteriaForm } from '../lib/simulationCriteria';

/** Blockly Lab (Level 1) and Python Lab (Level 2) practicals, plus the classic challenge-based Blockly assignment that predates them. */
export type PracticalKind = 'classic' | 'blockly' | 'python';
export const MAX_STARTER_BYTES = 32 * 1024;

export interface PracticalDraft { starterCode: string; starterWorkspace: Record<string, unknown> | null; criteria: CriteriaForm }
export const emptyPracticalDraft = (): PracticalDraft => ({ starterCode: '', starterWorkspace: null, criteria: emptyCriteriaForm() });

export const isLabKind = (kind: PracticalKind): kind is 'blockly' | 'python' => kind !== 'classic';

/** Reads the authored content back from a saved assignment's constraints (anything unusable is ignored, as students' Labs ignore it too). */
export function draftFromConstraints(constraints: unknown): PracticalDraft {
  const draft = emptyPracticalDraft();
  if (!constraints || typeof constraints !== 'object' || Array.isArray(constraints)) return draft;
  const c = constraints as { starterCode?: unknown; starterWorkspace?: unknown; simulationCriteria?: unknown };
  if (typeof c.starterCode === 'string') draft.starterCode = c.starterCode;
  if (c.starterWorkspace && typeof c.starterWorkspace === 'object' && !Array.isArray(c.starterWorkspace)) draft.starterWorkspace = c.starterWorkspace as Record<string, unknown>;
  draft.criteria = formFromCriteria(c.simulationCriteria);
  return draft;
}
export const kindFromConstraints = (constraints: unknown): PracticalKind => {
  const language = constraints && typeof constraints === 'object' ? (constraints as { language?: unknown }).language : undefined;
  return language === 'python' ? 'python' : language === 'blockly' ? 'blockly' : 'classic';
};

/** Field-keyed messages; empty = the content may be saved. A blank starter and no criteria are fine (generic starter, runs not evaluated). */
export function validatePractical(kind: PracticalKind, draft: PracticalDraft): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!isLabKind(kind)) return errors;
  if (kind === 'python') {
    if (draft.starterCode.includes('\u0000')) errors.starterCode = 'The starter code contains an invalid character.';
    else if (new TextEncoder().encode(draft.starterCode).length > MAX_STARTER_BYTES) errors.starterCode = 'The starter code is larger than 32 KB, the most the Python Lab can run.';
  } else if (draft.starterWorkspace) {
    const result = blocklyToPython(draft.starterWorkspace as BlocklyState);
    const real = result.ok ? [] : result.problems.filter((p) => p.code !== 'EMPTY_PROGRAM');
    if (real.length) errors.starterWorkspace = `The starter blocks cannot be used: ${real.map((p) => p.message).join(' ')}`;
  }
  for (const [key, message] of Object.entries(buildCriteria(draft.criteria).errors)) errors[`criteria.${key}`] = message;
  return errors;
}

/**
 * What to send. Creating omits what is empty; updating a draft sends `null` for what the instructor cleared, so it really goes away.
 * `fromTemplate`: the assignment is created from a course practical template, which the server uses for whatever is NOT sent. So an emptied field is sent
 * explicitly (empty / null) to mean "none", and the instructor's choice is never replaced by the template's content behind their back.
 */
export function practicalBody(kind: PracticalKind, draft: PracticalDraft, mode: 'create' | 'update', options: { fromTemplate?: boolean } = {}): Record<string, unknown> {
  if (!isLabKind(kind)) return {};
  const body: Record<string, unknown> = {};
  const clear = mode === 'update' ? null : options.fromTemplate ? null : undefined;
  const put = (key: string, value: unknown) => { if (value !== undefined) body[key] = value; };
  if (kind === 'python') put('starterCode', draft.starterCode.trim() ? draft.starterCode : mode === 'create' && options.fromTemplate ? '' : clear);
  else put('starterWorkspace', draft.starterWorkspace ?? clear);
  put('simulationCriteria', buildCriteria(draft.criteria).criteria ?? clear);
  return body;
}

/** The module's practical templates, Python and Blockly. An older API that only knows the single Python template is still understood (without starter content). */
export function templatesOf(option: Pick<ApiDeliveryOption, 'practical_templates' | 'practical_template'> | undefined): ApiPracticalTemplate[] {
  if (!option) return [];
  if (option.practical_templates) return option.practical_templates.filter((t) => t.language === 'python' || t.language === 'blockly');
  const legacy = option.practical_template;
  return legacy ? [{ id: legacy.id, title: legacy.title, language: 'python', instructions: '', objectives: [], hints: [], hintsEnabled: true, starterCode: null, starterWorkspace: null, simulationCriteria: null, rubric: legacy.rubric }] : [];
}

/** The authored content of a template as an editable draft (what the form shows and what is then sent: the template is only a starting point). */
export function draftFromTemplate(template: ApiPracticalTemplate): PracticalDraft {
  return draftFromConstraints({
    ...(template.language === 'python' ? { starterCode: template.starterCode } : { starterWorkspace: template.starterWorkspace }),
    simulationCriteria: template.simulationCriteria,
  });
}

/** One line telling the instructor what choosing the template copies. */
export function templateCopySummary(t: ApiPracticalTemplate): string {
  const parts = [
    t.instructions.trim() ? 'instructions' : null,
    t.objectives?.length ? `${t.objectives.length} learning objective${t.objectives.length === 1 ? '' : 's'}` : null,
    t.language === 'python' && t.hints.length ? `${t.hints.length} hint${t.hints.length === 1 ? '' : 's'}` : null,
    t.rubric.length ? `a rubric of ${t.rubric.length} criteri${t.rubric.length === 1 ? 'on' : 'a'}` : null,
    t.language === 'python' ? (t.starterCode?.trim() ? 'starter code' : null) : (t.starterWorkspace ? 'starter blocks' : null),
    t.simulationCriteria ? 'simulation criteria' : null,
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'nothing but its link to the course';
}
