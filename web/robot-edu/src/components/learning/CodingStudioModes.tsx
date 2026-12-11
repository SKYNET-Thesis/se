import { useEffect } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';

/**
 * Coding Studio is one place with two modes. The modes stay on their own routes (`/blockly-lab`, `/python-lab`) because assignment links, drafts and run history
 * point there; this file only joins them: `/coding-studio` opens the last used mode and the toolbar switches between them.
 */
export type CodingMode = 'blockly' | 'python';
const MODE_KEY = 'vista.codingStudio.mode';
const MODE_PATH: Record<CodingMode, string> = { blockly: '/blockly-lab', python: '/python-lab' };
const lastMode = (): CodingMode => { try { return localStorage.getItem(MODE_KEY) === 'python' ? 'python' : 'blockly'; } catch { return 'blockly'; } };

export function CodingStudioRedirect() {
  const { search } = useLocation();
  return <Navigate replace to={{ pathname: MODE_PATH[lastMode()], search }} />;
}

/** Practice only: an assignment fixes its own language, so no switch is offered there. */
export function CodingStudioModes({ mode }: { mode: CodingMode }) {
  const { search } = useLocation();
  const assigned = new URLSearchParams(search).has('assignment');
  useEffect(() => {
    if (!assigned) try { localStorage.setItem(MODE_KEY, mode); } catch { /* the default mode is used next time */ }
  }, [mode, assigned]);
  if (assigned) return null;
  return (
    <nav aria-label="Coding mode" className="flex overflow-hidden rounded-md border border-line text-xs font-medium">
      {(['blockly', 'python'] as const).map((id) => (
        <Link key={id} to={{ pathname: MODE_PATH[id], search }} aria-current={id === mode ? 'page' : undefined}
          className={id === mode ? 'bg-accent-soft px-2.5 py-1 text-accent' : 'px-2.5 py-1 text-ink-muted hover:bg-sunken hover:text-ink'}>
          {id === 'blockly' ? 'Blockly' : 'Python'}
        </Link>))}
    </nav>);
}
