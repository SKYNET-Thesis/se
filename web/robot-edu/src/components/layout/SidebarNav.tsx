import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { useRole } from '../../contexts/RoleContext';
import { navigationByRole } from '../../data/navigation';
import { cn } from '../../utils/cn';
import { navRow } from './sidebarStyles';

interface SidebarNavProps {
  collapsed?: boolean;
  onNavigate?: () => void;
}

/**
 * A row of the icon-only rail, with its name shown on hover and on keyboard focus (a native `title` never shows on focus).
 * The tooltip is fixed so the scrolling rail cannot clip it, stays while the pointer is over it, and Escape dismisses it.
 * It is hidden from assistive technology, which already has the link's `aria-label`.
 */
function RailItem({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLLIElement>(null);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const show = useCallback(() => {
    const box = ref.current?.getBoundingClientRect();
    if (box) setAt({ top: box.top + box.height / 2, left: box.right });
  }, []);
  const hide = () => setAt(null);
  const open = at !== null;
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setAt(null); };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', show, true);
    return () => { window.removeEventListener('keydown', onKeyDown); window.removeEventListener('scroll', show, true); };
  }, [open, show]);
  return (
    <li ref={ref} onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}>
      {children}
      {at && <span aria-hidden data-testid="nav-tooltip" className="fixed z-50 -translate-y-1/2 pl-2" style={at}>
        <span className="block whitespace-nowrap rounded-md bg-ink px-2.5 py-1.5 text-xs font-medium text-on-ink">{label}</span>
      </span>}
    </li>);
}

export function SidebarNav({ collapsed = false, onNavigate }: SidebarNavProps) {
  const { role, loading } = useRole();
  const { pathname } = useLocation();
  if (loading || !role) return <p className="px-2.5 text-sm text-on-ink/75">Loading workspace…</p>;
  const sections = navigationByRole[role];
  return (
    <nav aria-label="Main" className="space-y-5">
      {sections.map((section, i) =>
      <div key={section.title ?? i}>
          {section.title && !collapsed && <p className="mb-1.5 px-2.5 text-xs text-on-ink/60">{section.title}</p>}
          {section.title && collapsed && i > 0 && <div className="mx-3 mb-3 border-t border-on-ink/15" aria-hidden />}
          <ul className="space-y-0.5">
            {section.items.map((item) => {
              const classes = (active: boolean) => cn(navRow(active), collapsed ? 'justify-center px-0' : 'px-2.5');
              const inner = <><item.icon className="h-[17px] w-[17px] shrink-0" aria-hidden />{!collapsed && <span className="min-w-0">{item.label}</span>}</>;
              // The rail has its own tooltip; a `title` there would show a second one.
              const title = collapsed ? undefined : item.label;
              const name = collapsed ? item.label : undefined;
              let link: ReactNode;
              // NavLink only knows its own path; an item that also owns other routes computes its own active state.
              if (item.activePattern) {
                const active = pathname === item.to || pathname.startsWith(`${item.to}/`) || item.activePattern.test(pathname);
                link = <Link to={item.to} onClick={onNavigate} title={title} aria-label={name} aria-current={active ? 'page' : undefined} className={classes(active)}>{inner}</Link>;
              } else {
                link = <NavLink to={item.to} end={item.end} onClick={onNavigate} title={title} aria-label={name} className={({ isActive }) => classes(isActive)}>{inner}</NavLink>;
              }
              const key = item.to + item.label;
              return collapsed ? <RailItem key={key} label={item.label}>{link}</RailItem> : <li key={key}>{link}</li>;
            })}
          </ul>
        </div>
      )}
    </nav>);

}
