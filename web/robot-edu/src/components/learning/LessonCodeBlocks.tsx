import { RobotApiReference } from './RobotApiReference';

/** Code sample in a lesson: wraps long lines, keeps indentation. */
export function LessonCode({ text }: { text: string }) {
  return <pre className="whitespace-pre-wrap break-words rounded-md border border-line bg-sunken px-4 py-3 text-left text-[13px] leading-6 text-ink"><code>{text}</code></pre>;
}

/** The maintained Robot API reference, embedded in a lesson. */
export function LessonRobotApi() {
  return <section aria-label="Robot API reference" className="rounded-lg border border-line bg-surface p-4"><h2 className="mb-2 text-base font-semibold text-ink">Robot API reference</h2><RobotApiReference /></section>;
}
