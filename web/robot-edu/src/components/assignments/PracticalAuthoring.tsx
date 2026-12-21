import { BlocksIcon, CodeXmlIcon, FlagIcon } from 'lucide-react';
import { Suspense, lazy, useRef, type ReactNode } from 'react';
import { BLOCKLY_JOINT_LIMITS, BLOCKLY_MAX_TOTAL_S, blocklyToPython, type BlocklyState } from '../../lib/blocklyToPython';
import { CRITERIA_JOINTS, CRITERIA_OPS, JOINT_LABEL, OP_LABEL, buildCriteria, describeCriteria, type CriteriaForm } from '../../lib/simulationCriteria';
import { isLabKind, type PracticalDraft, type PracticalKind } from '../../queries/practicalAuthoring';
import { Field, inputClasses } from '../ui/Field';

const PythonEditor = lazy(() => import('../learning/PythonEditor').then((m) => ({ default: m.PythonEditor })));
const StarterBlocks = lazy(() => import('./StarterBlocks'));

type PracticalType = { kind: PracticalKind; title: string; level: string; desc: string; icon: ReactNode; label?: string };

const TYPES: PracticalType[] = [
  { kind: 'blockly', title: 'Blockly Programming', level: 'Level 1', desc: 'Students snap blocks together. The blocks become Python, run in the MuJoCo simulation and the Digital Twin replays them.', icon: <BlocksIcon className="h-5 w-5" aria-hidden /> },
  { kind: 'python', title: 'Python Programming', level: 'Level 2', desc: 'Students write Python with the robot.* commands. Same simulation, same Digital Twin, same evaluation.', icon: <CodeXmlIcon className="h-5 w-5" aria-hidden />, label: 'Python Lab assignment' },
];
const LEGACY_CLASSIC_TYPE: PracticalType = { kind: 'classic', title: 'Classic Blockly challenge', level: 'Existing', desc: 'Existing challenge-based assignment. Its type cannot be changed.', icon: <FlagIcon className="h-5 w-5" aria-hidden /> };

/** Choosing what kind of practical this is. A radio group: one tab stop, arrow keys move, the choice is announced with its description. */
export function PracticalTypePicker({ value, onChange, disabled }: { value: PracticalKind | null; onChange: (kind: PracticalKind) => void; disabled?: boolean }) {
  const types = value === 'classic' ? [...TYPES, LEGACY_CLASSIC_TYPE] : TYPES;
  return (
    <div role="radiogroup" aria-label="Assignment type" className="grid gap-3 md:grid-cols-2">
      {types.map((type) => {
        const on = value === type.kind;
        return (
          <label key={type.kind} className={`relative flex cursor-pointer flex-col gap-2 rounded-md border p-4 text-left transition-colors focus-within:ring-2 focus-within:ring-accent/30 ${on ? 'border-accent bg-accent-soft/50' : 'border-line bg-surface hover:border-line-strong'} ${disabled ? 'cursor-not-allowed opacity-70' : ''}`}>
            <input type="radio" name="assignment-type" className="sr-only" checked={on} disabled={disabled} aria-label={type.label ?? type.title} aria-describedby={`type-${type.kind}-desc`} onChange={() => onChange(type.kind)} />
            <span className="flex items-center gap-2 text-ink">{type.icon}<span className="text-sm font-semibold">{type.title}</span><span className="ml-auto rounded-full bg-sunken px-2 py-0.5 text-[11px] font-medium text-ink-muted">{type.level}</span></span>
            <span id={`type-${type.kind}-desc`} className="text-xs leading-relaxed text-ink-muted">{type.desc}</span>
          </label>
        );
      })}
    </div>
  );
}

const BLOCK_GUIDE: Array<[string, string]> = [
  ['Start', 'Every program begins here. Blocks outside it are ignored.'],
  ['Home', `Returns to the rest pose (3 s).`],
  ['Move joint', `Joint, angle (shoulder pan, lift, elbow, wrist flex: ±90°; wrist roll: ±150°) and 0.5–10 s.`],
  ['Open / Close gripper', 'About 1 s each.'],
  ['Wait', 'Up to 30 s.'],
  ['Repeat', 'Up to 50 times; unrolled into the Python.'],
];
const API_GUIDE: Array<[string, string]> = [
  ['robot.home()', 'Rest pose, 3 s.'],
  ['robot.move_joint("shoulder_pan", 30, 2)', 'Joint name, degrees, seconds (0.5–10).'],
  ['robot.open_gripper()  /  robot.close_gripper()', 'About 1 s each.'],
  ['robot.wait(1)', 'Seconds, up to 30.'],
];

const Guide = ({ title, rows }: { title: string; rows: Array<[string, string]> }) => (
  <details className="rounded-md border border-line bg-sunken/40 px-3 py-2 text-[13px]">
    <summary className="cursor-pointer font-medium text-ink">{title}</summary>
    <dl className="mt-2 grid gap-x-4 gap-y-1.5 sm:grid-cols-[minmax(0,16rem)_1fr]">{rows.map(([term, desc]) => <div key={term} className="contents"><dt className="break-words font-mono text-xs text-ink">{term}</dt><dd className="text-ink-muted">{desc}</dd></div>)}</dl>
    <p className="mt-2 text-xs text-ink-subtle">A program is at most 200 steps and {BLOCKLY_MAX_TOTAL_S} s in total.</p>
  </details>
);

/** Step 3 for a Blockly or Python practical: the starting point students get, and what they are told they can use. */
export function ProgrammingContent({ kind, draft, onChange, errors, disabled, blocklyKey }: { kind: PracticalKind; draft: PracticalDraft; onChange: (patch: Partial<PracticalDraft>) => void; errors: Record<string, string>; disabled: boolean; blocklyKey: string }) {
  const initial = useRef<Record<string, unknown> | null>(null);
  const initialFor = useRef<string | null>(null);
  if (!isLabKind(kind)) return null;
  const preview = kind === 'blockly' && draft.starterWorkspace ? blocklyToPython(draft.starterWorkspace as BlocklyState) : null;
  // What the starter canvas opens with is fixed per `blocklyKey`: typing never reloads it, but a new key (a template was loaded into the form) does.
  if (initialFor.current !== blocklyKey) { initialFor.current = blocklyKey; initial.current = draft.starterWorkspace ?? { blocks: { languageVersion: 0, blocks: [{ type: 'so101_start', x: 24, y: 24 }] } }; }
  return (
    <div className="space-y-5">
      {kind === 'python' ? (
        <div className="space-y-2">
          <Field label="Starter code" error={errors.starterCode} hint="What students see when they open the assignment. Leave it empty to give them the standard SO-101 example.">{(props) => (
            <div {...props} role="group" aria-label="Starter code editor" className={`overflow-hidden rounded-md border ${errors.starterCode ? 'border-danger' : 'border-line-strong'}`}>
              <Suspense fallback={<div className="h-56 animate-pulse bg-sunken" />}><PythonEditor value={draft.starterCode} onChange={(starterCode) => onChange({ starterCode })} readOnly={disabled} height="14rem" testId="starter-code-editor" label="Starter code" /></Suspense>
            </div>)}</Field>
          <Guide title="robot.* commands students can use" rows={API_GUIDE} />
        </div>
      ) : (
        <div className="space-y-2">
          <Field label="Starter blocks" error={errors.starterWorkspace} hint="Build what students start with, or leave only the Start block for a blank workspace.">{(props) => (
            <div {...props} role="group" aria-label="Starter blocks editor" className={`relative h-80 overflow-hidden rounded-md border ${errors.starterWorkspace ? 'border-danger' : 'border-line-strong'}`}>
              <Suspense fallback={<div className="h-full animate-pulse bg-sunken" />}>
                <StarterBlocks key={blocklyKey} initialState={initial.current!} readOnly={disabled} onSave={(starterWorkspace) => onChange({ starterWorkspace })} />
              </Suspense>
            </div>)}</Field>
          {preview?.ok && <p className="text-xs text-ink-muted" data-testid="starter-preview">Starts as {preview.steps} command{preview.steps === 1 ? '' : 's'}, about {Math.round(preview.durationS * 10) / 10} s.</p>}
          <Guide title="Blocks students can use" rows={BLOCK_GUIDE} />
        </div>
      )}
      <p className="text-xs text-ink-subtle">Learning objectives, difficulty and pass score are set under Academic settings once the draft is saved; students see them above the editor.</p>
    </div>
  );
}

const numberInput = `${inputClasses} tabular-nums`;

/** Step 4: what the simulation must show for a run to PASS. Every field is optional; with none, runs are simply "not evaluated". */
export function CriteriaEditor({ form, onChange, errors, disabled }: { form: CriteriaForm; onChange: (form: CriteriaForm) => void; errors: Record<string, string>; disabled: boolean }) {
  const built = buildCriteria(form).criteria;
  const summary = describeCriteria(built);
  const toggleOp = (op: typeof CRITERIA_OPS[number]) => onChange({ ...form, requiredOps: form.requiredOps.includes(op) ? form.requiredOps.filter((o) => o !== op) : [...form.requiredOps, op] });
  return (
    <div className="space-y-5">
      <fieldset className="space-y-2">
        <legend className="text-[13px] font-medium text-ink">Final pose</legend>
        <p className="text-xs text-ink-subtle">Tick a joint to require it to end near a target angle.</p>
        <div className="divide-y divide-line rounded-md border border-line">
          {CRITERIA_JOINTS.map((joint) => {
            const row = form.pose[joint]; const [lo, hi] = BLOCKLY_JOINT_LIMITS[joint];
            const target = errors[`criteria.pose.${joint}.target`]; const tolerance = errors[`criteria.pose.${joint}.tolerance`];
            return (
              <div key={joint} className="grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem] items-start gap-x-3 gap-y-1 px-3 py-2 sm:grid-cols-[minmax(0,12rem)_7rem_7rem_1fr]">
                <label className="col-span-3 flex items-center gap-2 text-sm text-ink sm:col-span-1"><input type="checkbox" checked={row.enabled} disabled={disabled} onChange={(event) => onChange({ ...form, pose: { ...form.pose, [joint]: { ...row, enabled: event.target.checked } } })} /><span className="capitalize">{JOINT_LABEL(joint)}</span></label>
                <label className="text-xs text-ink-muted">Target °<input aria-label={`${JOINT_LABEL(joint)} target in degrees`} aria-invalid={Boolean(target)} inputMode="decimal" disabled={disabled || !row.enabled} className={`${numberInput} mt-0.5`} value={row.target} onChange={(event) => onChange({ ...form, pose: { ...form.pose, [joint]: { ...row, target: event.target.value } } })} placeholder={`${lo}…${hi}`} /></label>
                <label className="text-xs text-ink-muted">± °<input aria-label={`${JOINT_LABEL(joint)} tolerance in degrees`} aria-invalid={Boolean(tolerance)} inputMode="decimal" disabled={disabled || !row.enabled} className={`${numberInput} mt-0.5`} value={row.tolerance} onChange={(event) => onChange({ ...form, pose: { ...form.pose, [joint]: { ...row, tolerance: event.target.value } } })} /></label>
                {(target || tolerance) && <p role="alert" className="col-span-3 text-xs text-danger sm:col-span-1">{target ?? tolerance}</p>}
              </div>
            );
          })}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Gripper at the end">{(props) => <select {...props} disabled={disabled} className={inputClasses} value={form.gripper} onChange={(event) => onChange({ ...form, gripper: event.target.value as CriteriaForm['gripper'] })}><option value="">Any</option><option value="open">Open</option><option value="closed">Closed</option></select>}</Field>
        <Field label="Arm at the end">{(props) => <select {...props} disabled={disabled} className={inputClasses} value={form.endsAtHome} onChange={(event) => onChange({ ...form, endsAtHome: event.target.value as CriteriaForm['endsAtHome'] })}><option value="any">Anywhere</option><option value="yes">Back at Home</option><option value="no">Not at Home</option></select>}</Field>
        <Field label="Finish within (seconds)" error={errors['criteria.maxDurationS']} hint={`Up to ${BLOCKLY_MAX_TOTAL_S}.`}>{(props) => <input {...props} inputMode="decimal" disabled={disabled} className={numberInput} value={form.maxDurationS} onChange={(event) => onChange({ ...form, maxDurationS: event.target.value })} placeholder="No limit" />}</Field>
      </div>
      <fieldset>
        <legend className="text-[13px] font-medium text-ink">The program must use</legend>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">{CRITERIA_OPS.map((op) => <label key={op} className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" checked={form.requiredOps.includes(op)} disabled={disabled} onChange={() => toggleOp(op)} />{OP_LABEL[op]}</label>)}</div>
      </fieldset>
      <p className="rounded-md bg-sunken/60 px-3 py-2 text-[13px] text-ink-muted" data-testid="criteria-summary">
        {summary.length ? <>A run passes when: {summary.join(' · ')}.</> : 'No criteria: runs are shown as “not evaluated” and you grade them with the rubric. The simulation must still complete on MuJoCo.'}
      </p>
    </div>
  );
}
