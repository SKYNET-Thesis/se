import { ArrowDownIcon, ArrowUpIcon, BlocksIcon, CodeXmlIcon, FlagIcon, PlusIcon, XIcon } from 'lucide-react';
import { Suspense, lazy, useEffect, useRef, type ReactNode } from 'react';
import { BLOCKLY_JOINT_LIMITS, BLOCKLY_MAX_TOTAL_S, blocklyToPython, type BlocklyState } from '../../lib/blocklyToPython';
import { CRITERIA_JOINTS, CRITERIA_OPS, JOINT_LABEL, MAX_MIN_COUNT, MAX_SEQUENCE_STEPS, OP_LABEL, SEQUENCE_STEPS, buildCriteria, describeCriteria, type CriteriaForm } from '../../lib/simulationCriteria';
import { Button } from '../ui/Button';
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

/** "The steps must happen in this order": a reorderable list of steps, each chosen from what the evaluator can recognise. */
function SequenceEditor({ steps, onChange, error, disabled }: { steps: string[]; onChange: (steps: string[]) => void; error?: string; disabled: boolean }) {
  const box = useRef<HTMLFieldSetElement>(null);
  // After add / move / remove the row under the keyboard changes: put focus where the user expects it, once React has drawn the new list.
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (!focusNext.current) return;
    (box.current?.querySelector(`[data-focus="${focusNext.current}"]`) as HTMLElement | null)?.focus();
    focusNext.current = null;
  }, [steps]);
  const move = (from: number, to: number) => {
    const next = [...steps]; const [step] = next.splice(from, 1); next.splice(to, 0, step);
    focusNext.current = to === 0 ? `${to}-down` : to === next.length - 1 ? `${to}-up` : `${to}-${to < from ? 'up' : 'down'}`;
    onChange(next);
  };
  const remove = (index: number) => { focusNext.current = steps.length > 1 ? `${Math.min(index, steps.length - 2)}-select` : 'add'; onChange(steps.filter((_, i) => i !== index)); };
  const add = () => { focusNext.current = `${steps.length}-select`; onChange([...steps, steps.length === 0 ? 'home' : 'move_joint']); };
  const full = steps.length >= MAX_SEQUENCE_STEPS;
  return (
    <fieldset ref={box} className="space-y-2" aria-describedby="sequence-hint">
      <legend className="text-[13px] font-medium text-ink">Required order of steps</legend>
      <p id="sequence-hint" className="text-xs text-ink-subtle">The run passes only if these steps happen in this order. Other commands may come in between.</p>
      <ol className="space-y-1.5" data-testid="sequence-steps">
        {steps.map((token, index) => (
          <li key={index} className="flex items-center gap-2">
            <span className="w-6 shrink-0 text-right text-xs tabular-nums text-ink-muted" aria-hidden>{index + 1}.</span>
            <select aria-label={`Step ${index + 1}`} data-focus={`${index}-select`} disabled={disabled} className={`${inputClasses} max-w-xs`} value={token} onChange={(event) => onChange(steps.map((t, i) => (i === index ? event.target.value : t)))}>
              {SEQUENCE_STEPS.map((s) => <option key={s.token} value={s.token}>{s.label}</option>)}
            </select>
            <Button size="sm" variant="ghost" className="w-8 px-0" aria-label={`Move step ${index + 1} up`} data-focus={`${index}-up`} disabled={disabled || index === 0} onClick={() => move(index, index - 1)} icon={<ArrowUpIcon className="h-4 w-4" aria-hidden />} />
            <Button size="sm" variant="ghost" className="w-8 px-0" aria-label={`Move step ${index + 1} down`} data-focus={`${index}-down`} disabled={disabled || index === steps.length - 1} onClick={() => move(index, index + 1)} icon={<ArrowDownIcon className="h-4 w-4" aria-hidden />} />
            <Button size="sm" variant="ghost" className="w-8 px-0" aria-label={`Remove step ${index + 1}`} disabled={disabled} onClick={() => remove(index)} icon={<XIcon className="h-4 w-4" aria-hidden />} />
          </li>))}
      </ol>
      {steps.length === 0 && <p className="text-xs text-ink-muted">No required order: the steps may happen in any order.</p>}
      <div className="flex items-center gap-3">
        <Button size="sm" variant="secondary" data-focus="add" disabled={disabled || full} onClick={add} icon={<PlusIcon className="h-4 w-4" aria-hidden />}>Add step</Button>
        {full && <span className="text-xs text-ink-subtle">At most {MAX_SEQUENCE_STEPS} steps.</span>}
      </div>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    </fieldset>
  );
}

/** One angle check per joint: either at some step of the run, or where the arm ends. */
function PoseFieldset({ field, title, hint, form, onChange, errors, disabled }: { field: 'reached' | 'pose'; title: string; hint: string; form: CriteriaForm; onChange: (form: CriteriaForm) => void; errors: Record<string, string>; disabled: boolean }) {
  const suffix = field === 'reached' ? 'reached ' : '';
  return (
      <fieldset className="space-y-2">
        <legend className="text-[13px] font-medium text-ink">{title}</legend>
        <p className="text-xs text-ink-subtle">{hint}</p>
        <div className="divide-y divide-line rounded-md border border-line">
          {CRITERIA_JOINTS.map((joint) => {
            const row = form[field][joint]; const [lo, hi] = BLOCKLY_JOINT_LIMITS[joint];
            const target = errors[`criteria.${field}.${joint}.target`]; const tolerance = errors[`criteria.${field}.${joint}.tolerance`];
            return (
              <div key={joint} className="grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem] items-start gap-x-3 gap-y-1 px-3 py-2 sm:grid-cols-[minmax(0,12rem)_7rem_7rem_1fr]">
                <label className="col-span-3 flex items-center gap-2 text-sm text-ink sm:col-span-1"><input type="checkbox" checked={row.enabled} disabled={disabled} onChange={(event) => onChange({ ...form, [field]: { ...form[field], [joint]: { ...row, enabled: event.target.checked } } })} /><span className="capitalize">{JOINT_LABEL(joint)}</span></label>
                <label className="text-xs text-ink-muted">Target °<input aria-label={`${JOINT_LABEL(joint)} ${suffix}target in degrees`} aria-invalid={Boolean(target)} inputMode="decimal" disabled={disabled || !row.enabled} className={`${numberInput} mt-0.5`} value={row.target} onChange={(event) => onChange({ ...form, [field]: { ...form[field], [joint]: { ...row, target: event.target.value } } })} placeholder={`${lo}…${hi}`} /></label>
                <label className="text-xs text-ink-muted">± °<input aria-label={`${JOINT_LABEL(joint)} ${suffix}tolerance in degrees`} aria-invalid={Boolean(tolerance)} inputMode="decimal" disabled={disabled || !row.enabled} className={`${numberInput} mt-0.5`} value={row.tolerance} onChange={(event) => onChange({ ...form, [field]: { ...form[field], [joint]: { ...row, tolerance: event.target.value } } })} /></label>
                {(target || tolerance) && <p role="alert" className="col-span-3 text-xs text-danger sm:col-span-1">{target ?? tolerance}</p>}
              </div>
            );
          })}
        </div>
      </fieldset>
  );
}

/** Step 4: what the simulation must show for a run to PASS. Every field is optional; with none, runs are simply "not evaluated". */
export function CriteriaEditor({ form, onChange, errors, disabled }: { form: CriteriaForm; onChange: (form: CriteriaForm) => void; errors: Record<string, string>; disabled: boolean }) {
  const built = buildCriteria(form).criteria;
  const summary = describeCriteria(built);
  const toggleOp = (op: typeof CRITERIA_OPS[number]) => onChange({ ...form, requiredOps: form.requiredOps.includes(op) ? form.requiredOps.filter((o) => o !== op) : [...form.requiredOps, op] });
  return (
    <div className="space-y-5">
      <PoseFieldset field="pose" title="Final pose" hint="Tick a joint to require it to end near a target angle." form={form} onChange={onChange} errors={errors} disabled={disabled} />
      <PoseFieldset field="reached" title="Angle reached during the run" hint="Tick a joint the program must move to a target angle. It may move on afterwards, for example back Home." form={form} onChange={onChange} errors={errors} disabled={disabled} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Gripper at the end">{(props) => <select {...props} disabled={disabled} className={inputClasses} value={form.gripper} onChange={(event) => onChange({ ...form, gripper: event.target.value as CriteriaForm['gripper'] })}><option value="">Any</option><option value="open">Open</option><option value="closed">Closed</option></select>}</Field>
        <Field label="Arm at the end">{(props) => <select {...props} disabled={disabled} className={inputClasses} value={form.endsAtHome} onChange={(event) => onChange({ ...form, endsAtHome: event.target.value as CriteriaForm['endsAtHome'] })}><option value="any">Anywhere</option><option value="yes">Back at Home</option><option value="no">Not at Home</option></select>}</Field>
        <Field label="Finish within (seconds)" error={errors['criteria.maxDurationS']} hint={`Up to ${BLOCKLY_MAX_TOTAL_S}.`}>{(props) => <input {...props} inputMode="decimal" disabled={disabled} className={numberInput} value={form.maxDurationS} onChange={(event) => onChange({ ...form, maxDurationS: event.target.value })} placeholder="No limit" />}</Field>
      </div>
      <fieldset>
        <legend className="text-[13px] font-medium text-ink">The program must use</legend>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">{CRITERIA_OPS.map((op) => <label key={op} className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" checked={form.requiredOps.includes(op)} disabled={disabled} onChange={() => toggleOp(op)} />{OP_LABEL[op]}</label>)}</div>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="text-[13px] font-medium text-ink">Minimum number of uses</legend>
        <p className="text-xs text-ink-subtle">The least number of times each command must appear, from 1 to {MAX_MIN_COUNT}. Leave a box empty for no minimum.</p>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {CRITERIA_OPS.map((op) => (
            <Field key={op} label={OP_LABEL[op]} error={errors[`criteria.minCounts.${op}`]}>{(props) => (
              <input {...props} name={`minCounts.${op}`} inputMode="numeric" autoComplete="off" disabled={disabled} className={numberInput} value={form.minCounts[op]} placeholder="No minimum"
                onChange={(event) => onChange({ ...form, minCounts: { ...form.minCounts, [op]: event.target.value } })} />)}
            </Field>))}
        </div>
      </fieldset>
      <SequenceEditor steps={form.sequence} disabled={disabled} error={errors['criteria.sequence']} onChange={(sequence) => onChange({ ...form, sequence })} />
      {summary.length > 0 && !built?.reachedPose && !built?.finalPose && <p role="status" className="rounded-md bg-warn-soft px-3 py-2 text-[13px] text-warn" data-testid="no-angle-check">No joint angle is checked: a program that moves to any angle can pass. If the instructions name an angle, add it above.</p>}
      <p className="rounded-md bg-sunken/60 px-3 py-2 text-[13px] text-ink-muted" data-testid="criteria-summary">
        {summary.length ? <>A run passes when: {summary.join(' · ')}.</> : 'No criteria: runs are shown as “not evaluated” and you grade them with the rubric. The simulation must still complete on MuJoCo.'}
      </p>
    </div>
  );
}
