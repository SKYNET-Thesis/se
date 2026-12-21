import { useEffect, useId, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { assignmentApi, type ApiClassroomAssignment } from '../../lib/api';
import { scheduleInput, scheduleUpdateBody, validateSchedule, type ScheduleErrors, type ScheduleInput } from '../../queries/quizDeliveryModel';
import { Alert } from '../ui/Alert';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { inputClasses } from '../ui/Field';

const FIELDS: Array<{ name: keyof ScheduleInput; label: string }> = [
  { name: 'availableFrom', label: 'Available from' },
  { name: 'dueAt', label: 'Due date' },
  { name: 'closeAt', label: 'Close date' },
  { name: 'maxAttempts', label: 'Maximum attempts' },
];

/** Reschedule a quiz delivery that students can still use (draft or published). */
export function EditScheduleDialog({ open, delivery, classroomId, token, onClose, onSaved }: {
  open: boolean; delivery: ApiClassroomAssignment; classroomId: string; token: string; onClose: () => void; onSaved: () => Promise<void> | void;
}) {
  const formId = useId();
  const [values, setValues] = useState<ScheduleInput>(() => scheduleInput(delivery));
  const [errors, setErrors] = useState<ScheduleErrors>({});
  const save = useMutation({
    mutationFn: () => assignmentApi.updateSchedule(classroomId, delivery.assignment_id, token, scheduleUpdateBody(values)),
    onSuccess: async () => { await onSaved(); },
  });
  const reset = save.reset;
  // Each opening starts from what is stored, not from what was typed and cancelled last time.
  useEffect(() => { if (open) { setValues(scheduleInput(delivery)); setErrors({}); reset(); } }, [open, delivery, reset]);

  const change = (name: keyof ScheduleInput, value: string) => {
    const next = { ...values, [name]: value };
    setValues(next);
    setErrors(validateSchedule(next));
  };
  const close = () => { if (!save.isPending) onClose(); };

  return <Dialog open={open} onClose={close} title="Edit schedule" description={delivery.title}
    footer={<><Button variant="secondary" onClick={close} disabled={save.isPending}>Cancel</Button><Button variant="primary" type="submit" form={formId} loading={save.isPending}>Save schedule</Button></>}>
    <form id={formId} noValidate className="space-y-4" onSubmit={(event) => {
      event.preventDefault();
      const found = validateSchedule(values);
      setErrors(found);
      const invalid = FIELDS.find(({ name }) => found[name]);
      if (invalid) (event.currentTarget.elements.namedItem(invalid.name) as HTMLInputElement | null)?.focus();
      if (!save.isPending && Object.keys(found).length === 0) save.mutate();
    }}>
      <div className="grid gap-3 sm:grid-cols-2">{FIELDS.map(({ name, label }) => {
        const errorId = `${formId}-${name}-error`;
        return <label key={name} className="block text-sm font-medium text-ink">{label}
          <input name={name} autoComplete="off" className={`${inputClasses} mt-1 font-normal tabular-nums`} aria-invalid={Boolean(errors[name])} aria-describedby={errors[name] ? errorId : undefined}
            {...(name === 'maxAttempts' ? { type: 'number', min: 1, max: 100, inputMode: 'numeric' as const, placeholder: 'Unlimited' } : { type: 'datetime-local' })}
            value={values[name]} onChange={(event) => change(name, event.target.value)} />
          {errors[name] && <span id={errorId} className="mt-1 block text-xs font-normal text-danger">{errors[name]}</span>}
        </label>;
      })}</div>
      <p className="text-xs text-ink-muted">Times are in your local time zone. Leave a field empty for no limit.</p>
      {save.error && <Alert tone="danger">{save.error instanceof Error ? save.error.message : 'The schedule could not be saved.'}</Alert>}
    </form>
  </Dialog>;
}
