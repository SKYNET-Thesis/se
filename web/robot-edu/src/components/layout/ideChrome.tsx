import { createContext, useContext, useEffect, useState } from 'react';
import { Maximize2Icon, MenuIcon, Minimize2Icon } from 'lucide-react';

/** In IDE focus mode the LMS sidebar and header are hidden; this opens the same navigation as a drawer. Null outside focus mode. */
export const IdeNavContext = createContext<((trigger: HTMLElement) => void) | null>(null);

const buttonClass = 'grid h-8 w-8 shrink-0 place-items-center rounded-md text-ink-muted hover:bg-sunken hover:text-ink';

export function IdeNavButton() {
  const open = useContext(IdeNavContext);
  if (!open) return null;
  return <button type="button" className={buttonClass} aria-label="Open navigation" title="VISTA menu" onClick={(event) => open(event.currentTarget)}><MenuIcon className="h-4 w-4" /></button>;
}

/** Browser full screen, only ever on the student's click. Not offered where the browser cannot do it. */
export function IdeFullscreenButton() {
  const [active, setActive] = useState(() => Boolean(document.fullscreenElement));
  useEffect(() => {
    const sync = () => setActive(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  if (!document.fullscreenEnabled) return null;
  const label = active ? 'Exit full screen' : 'Enter full screen';
  const toggle = () => { void (active ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => undefined); };
  return <button type="button" className={buttonClass} aria-label={label} title={label} onClick={toggle}>{active ? <Minimize2Icon className="h-4 w-4" /> : <Maximize2Icon className="h-4 w-4" />}</button>;
}
