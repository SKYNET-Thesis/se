import type { ApiPracticalTemplate } from '../../lib/api';
import { templateCopySummary, type PracticalKind } from '../../queries/practicalAuthoring';
import { Alert } from '../ui/Alert';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Field, inputClasses } from '../ui/Field';
import { LoadingState } from '../ui/LoadingState';

const LANGUAGE_LABEL = { blockly: 'Blockly', python: 'Python' } as const;

interface Props {
  moduleTitle: string;
  templates: ApiPracticalTemplate[];
  /** The assignment type chosen in step 2. A template of the other language is listed but cannot be chosen. */
  kind: PracticalKind;
  selectedId: string;
  onSelect: (id: string) => void;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  disabled?: boolean;
}

/**
 * Optional: start a Blockly or Python practical from a template of the module's course. The server makes a copy when the draft is created; the instructor can
 * change everything while it is a draft, and later changes to the template never reach it.
 */
export function PracticalTemplatePicker({ moduleTitle, templates, kind, selectedId, onSelect, loading, error, onRetry, disabled }: Props) {
  if (loading) return <LoadingState compact label="Loading course practicals…" />;
  if (error) return <Alert tone="warn" action={onRetry ? <Button size="sm" variant="secondary" onClick={onRetry}>Retry</Button> : undefined}>Course practical templates could not be loaded. You can still write the practical yourself.</Alert>;
  if (!templates.length) return <p className="text-[13px] text-ink-muted" data-testid="no-practical-templates">{moduleTitle ? `“${moduleTitle}” has no practical template. Write the starter and criteria below.` : 'Choose a module to see its practical templates.'}</p>;
  const selected = templates.find((t) => t.id === selectedId);
  return (
    <div className="space-y-2" data-testid="practical-template-picker">
      <Field label="Course practical template" hint="Optional. Copies the template's content into this draft; nothing is kept in sync afterwards.">{(props) => (
        <select {...props} className={inputClasses} disabled={disabled} value={selectedId} onChange={(event) => onSelect(event.target.value)}>
          <option value="">None — start from scratch</option>
          {templates.map((t) => {
            const usable = t.language === kind;
            return <option key={t.id} value={t.id} disabled={!usable}>{t.title} · {LANGUAGE_LABEL[t.language]}{usable ? '' : ` (choose “${LANGUAGE_LABEL[t.language]} Programming” above to use it)`}</option>;
          })}
        </select>)}</Field>
      {selected && (
        <p className="flex flex-wrap items-center gap-2 text-[13px] text-ink-muted" data-testid="template-copy-summary">
          <Badge tone="accent">{LANGUAGE_LABEL[selected.language]}</Badge><span>Copies {templateCopySummary(selected)}. You can edit all of it while this is a draft.</span>
        </p>
      )}
    </div>
  );
}
