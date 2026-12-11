import { STUDENT_PHYSICAL_NOTICE } from '../../lib/studentPhysical';

/** Stands where the "Run on Robot" controls used to be. */
export function StudentPhysicalNotice() {
  return (
    <section aria-label="Robot demonstration" className="rounded-xl border border-line bg-surface p-4" data-testid="student-physical-notice">
      <h2 className="text-sm font-semibold text-ink">Robot demonstration</h2>
      <p className="mt-1 text-sm text-ink-muted">{STUDENT_PHYSICAL_NOTICE}</p>
    </section>
  );
}
