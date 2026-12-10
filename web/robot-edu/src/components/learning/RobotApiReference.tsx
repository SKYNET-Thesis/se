import reference from '../../data/robotApiReference.json';

/**
 * The student-facing Robot API reference, rendered from one file (data/robotApiReference.json). edge/ubuntu-agent/tests/test_robot_api_reference.py
 * checks that file against the sandbox and plan validator, so lessons, the Python Lab and practicals cannot describe commands the platform refuses.
 */
const Heading = ({ children }: { children: string }) => <h3 className="text-sm font-semibold text-ink">{children}</h3>;
const Code = ({ children }: { children: string }) => <pre className="mt-1 whitespace-pre-wrap break-words rounded-md border border-line bg-sunken px-3 py-2 text-xs leading-5 text-ink"><code>{children}</code></pre>;
const range = ([min, max]: number[]) => `${min < 0 ? `−${-min}` : min}° … ${max}°`;
const { limits } = reference;

export function RobotApiReference() {
  return (
    <div className="space-y-5 text-left" data-testid="robot-api-reference">
      <p className="text-sm text-ink-muted">{reference.intro}</p>
      {reference.commands.map((command) => (
        <section key={command.name} aria-label={`robot.${command.name}`} className="space-y-1.5 border-t border-line pt-3">
          <h3 className="font-mono [overflow-wrap:anywhere] text-[13px] font-semibold text-ink">{command.signature}</h3>
          <p className="text-sm leading-5 text-ink">{command.purpose}</p>
          {command.parameters.length > 0 && <dl className="space-y-1 text-xs leading-5">{command.parameters.map((p) => <div key={p.name}><dt className="inline font-mono font-medium text-ink">{p.name}</dt> <dd className="inline text-ink-muted">({p.type}) {p.allowed}</dd></div>)}</dl>}
          <Code>{command.example}</Code>
          {command.constraints.length > 0 && <ul className="list-disc space-y-0.5 pl-5 text-xs leading-5 text-ink-muted">{command.constraints.map((c) => <li key={c}>{c}</li>)}</ul>}
          {command.errors.length > 0 && <details className="text-xs text-ink-muted"><summary className="cursor-pointer font-medium">Typical errors</summary><ul className="mt-1 space-y-1">{command.errors.map((e) => <li key={e.example}><code className="font-semibold text-danger">{e.code}</code> {e.when} <code className="break-all rounded bg-sunken px-1">{e.example}</code></li>)}</ul></details>}
        </section>
      ))}
      <section aria-label="Joint limits" className="space-y-1 border-t border-line pt-3">
        <Heading>Joint limits</Heading>
        <table className="w-full text-xs"><tbody>{Object.entries(limits.joints).map(([joint, r]) => <tr key={joint} className="border-b border-line last:border-0"><th scope="row" className="py-1 text-left font-normal"><code>{joint}</code></th><td className="py-1 text-right tabular-nums text-ink-muted">{range(r)}</td></tr>)}</tbody></table>
        <p className="text-xs leading-5 text-ink-muted">A program may hold up to {limits.maxCommands} commands and last up to {limits.maxTotalSeconds} seconds. These limits are what the platform accepts in a program; a physical robot may allow less.</p>
      </section>
      <section aria-label="Program errors" className="space-y-1 border-t border-line pt-3">
        <Heading>Other errors</Heading>
        <ul className="space-y-1 text-xs leading-5 text-ink-muted">{reference.programErrors.map((e) => <li key={e.code}><code className="font-semibold text-danger">{e.code}</code> {e.when}</li>)}</ul>
        <p className="text-xs leading-5 text-ink-muted">{reference.python}</p>
      </section>
    </div>
  );
}
