import { isInternalAlias, initialsOf, useDisplayName } from '../../lib/displayName';
import { safeAvatarDataUrl } from '../../lib/avatar';
import { useCallback, useEffect, useRef, useState, type UIEvent } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { LogOutIcon, MenuIcon, SettingsIcon, XIcon } from 'lucide-react';
import { NotificationBell } from './NotificationBell';
import { NotificationToasts } from './NotificationToasts';
import { SidebarNav } from './SidebarNav';
import { IdeNavContext } from './ideChrome';
import { VistaMark } from './VistaMark';
import { navIconButton, navRow, navSurface } from './sidebarStyles';
import { trapTab } from './trapTab';
import { cn } from '../../utils/cn';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { useRole } from '../../contexts/RoleContext';

export { trapTab };

export function AppShell() {
  const location = useLocation();
  const isStudio = location.pathname.startsWith('/studio');
  const isFocusedLearning = /^\/courses\/[^/]+\/lessons\/[^/]+\/activities\//.test(location.pathname);
  // The two programming workspaces take the whole viewport; the LMS navigation stays one click away, in the drawer.
  const isIde = /^\/(python-lab|blockly-lab)\/?$/.test(location.pathname);
  const hideChrome = isFocusedLearning || isIde;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false); const { client, session } = useSupabaseSession(); const { role } = useRole(); const navigate = useNavigate();
  // Account menu (WAI-ARIA disclosure): Escape closes it and returns focus to the avatar; a click or focus outside closes it; a route change closes it.
  const accountButtonRef = useRef<HTMLButtonElement>(null); const accountWrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!accountOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') { setAccountOpen(false); accountButtonRef.current?.focus(); } };
    const onPointerDown = (event: MouseEvent) => { if (!accountWrapRef.current?.contains(event.target as Node)) setAccountOpen(false); };
    const onFocusIn = (event: FocusEvent) => { if (!accountWrapRef.current?.contains(event.target as Node)) setAccountOpen(false); };
    window.addEventListener('keydown', onKeyDown); document.addEventListener('mousedown', onPointerDown); document.addEventListener('focusin', onFocusIn);
    return () => { window.removeEventListener('keydown', onKeyDown); document.removeEventListener('mousedown', onPointerDown); document.removeEventListener('focusin', onFocusIn); };
  }, [accountOpen]);
  useEffect(() => setAccountOpen(false), [location.pathname]);
  const email=isInternalAlias(session?.user.email)?'':(session?.user.email??''); const label=useDisplayName(email||'Account'); const initials=initialsOf(String(label)); const avatar=safeAvatarDataUrl(session?.user.user_metadata?.avatar_url);
  const logout=async()=>{await client?.auth.signOut();navigate('/login',{replace:true});};
  // Mobile navigation drawer: focus moves into it when it opens and returns to the menu button when it is dismissed (Escape, close, backdrop).
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const drawerTrigger = useRef<HTMLElement | null>(null);
  const openFromWorkspace = useCallback((trigger: HTMLElement) => { drawerTrigger.current = trigger; setDrawerOpen(true); }, []);
  const dismissDrawer = () => { setDrawerOpen(false); window.setTimeout(() => (drawerTrigger.current?.isConnected ? drawerTrigger.current : menuButtonRef.current)?.focus(), 0); };
  useEffect(() => { if (drawerOpen) window.setTimeout(() => closeButtonRef.current?.focus(), 0); }, [drawerOpen]);

  useEffect(() => setDrawerOpen(false), [location.pathname]);
  // While the drawer is open the workspace behind it is inert: no pointer, no Tab, no screen-reader access to Blockly or the editor underneath.
  const workspaceRef = useRef<HTMLDivElement>(null);
  useEffect(() => { const node = workspaceRef.current; if (!node) return undefined; if (drawerOpen) node.setAttribute('inert', ''); else node.removeAttribute('inert'); return () => node.removeAttribute('inert'); }, [drawerOpen]);
  useEffect(() => { if (!drawerOpen) return; const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') dismissDrawer(); else trapTab(event, drawerRef.current); }; window.addEventListener('keydown', onKeyDown); return () => window.removeEventListener('keydown', onKeyDown); }, [drawerOpen]);

  // `relative` on the page scroller keeps absolutely positioned content (every `sr-only` label) inside it. Without it those
  // boxes belong to the document, which then grows as tall as the page and gets a second scrollbar with blank space below.
  // The top bars stay part of the canvas and draw their bottom line only once content has scrolled under them. The page
  // scroller is `main`, or its direct child where a page brings its own (Studio on a phone); deeper panels do not count.
  const mainRef = useRef<HTMLElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const onPageScroll = (event: UIEvent<HTMLElement>) => {
    const main = event.currentTarget; const target = event.target as HTMLElement;
    if (target === main || target.parentElement === main) setScrolled(main.scrollTop > 0 || target.scrollTop > 0);
  };
  useEffect(() => setScrolled((mainRef.current?.scrollTop ?? 0) > 0), [location.pathname]);
  const topBarEdge = cn('border-b bg-canvas transition-colors duration-150', scrolled ? 'border-line' : 'border-transparent');

  return (
    <div className={cn('flex w-full bg-canvas', isIde ? 'h-dvh' : 'h-full')}>
      <a href="#main" className="sr-only z-50 rounded bg-surface px-3 py-2 focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to content
      </a>

      <aside
        className={cn(
          navSurface,
          'shrink-0 flex-col',
          hideChrome ? 'hidden' : isStudio ? 'hidden lg:flex w-[60px] items-stretch px-2 py-4' : 'hidden lg:flex w-[264px] px-3 py-5'
        )}>
        
        <Link to="/" className={cn('mb-7 flex rounded-md', isStudio ? 'justify-center' : 'px-2')} aria-label="VISTA home">
          <VistaMark compact={isStudio} onDark />
        </Link>
        <div className="flex-1 overflow-y-auto overscroll-contain">
          <SidebarNav collapsed={isStudio} />
        </div>
      </aside>

      <div ref={workspaceRef} className="flex min-w-0 flex-1 flex-col">
        {!hideChrome && <header className={cn(topBarEdge, 'hidden h-14 shrink-0 items-center justify-end gap-2 px-5 lg:flex')}><NotificationBell /><Link to="/settings" className="rounded-md p-2 text-ink-muted hover:bg-sunken hover:text-ink" aria-label="Web settings"><SettingsIcon className="h-5 w-5" /></Link><div className="relative" ref={accountWrapRef}><button ref={accountButtonRef} type="button" onClick={()=>setAccountOpen((open)=>!open)} className="grid h-9 w-9 place-items-center rounded-full bg-accent text-xs font-semibold text-white transition-colors duration-150 hover:bg-accent-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" aria-label="Account menu" aria-haspopup="true" aria-expanded={accountOpen}>{avatar ? <img src={avatar} alt="" className="h-full w-full rounded-full object-cover" /> : initials||'V'}</button>{accountOpen&&<div className="absolute right-0 top-11 z-30 w-64 border border-line bg-surface p-3 shadow-pop"><p className="truncate text-sm font-semibold text-ink">{String(label)}</p><p className="mt-1 truncate text-xs text-ink-muted">{email}</p><p className="mt-2 text-xs capitalize text-ink-muted">{role?.replace('_',' ')}</p><Link to="/settings" onClick={()=>setAccountOpen(false)} className="mt-3 block rounded px-2 py-2 text-sm hover:bg-sunken">Settings</Link><button type="button" onClick={()=>void logout()} className="mt-1 flex w-full items-center gap-2 rounded px-2 py-2 text-left text-sm hover:bg-sunken"><LogOutIcon className="h-4 w-4" />Logout</button></div>}</div></header>}
        {!isIde && <header className={cn(topBarEdge, 'flex h-14 shrink-0 items-center justify-between px-4', !isFocusedLearning && 'lg:hidden')}>
          <Link to="/" aria-label="VISTA home">
            <VistaMark />
          </Link>
          <div className="flex items-center gap-1">
            <NotificationBell />
            <button
              ref={menuButtonRef}
              type="button"
              onClick={() => { drawerTrigger.current = null; setDrawerOpen(true); }}
              className="rounded-md p-2 text-ink-muted hover:bg-sunken hover:text-ink"
              aria-label="Open navigation"
              aria-expanded={drawerOpen}>

              <MenuIcon className="h-5 w-5" aria-hidden />
            </button>
          </div>
        </header>}

        <main id="main" ref={mainRef} onScrollCapture={onPageScroll} tabIndex={isStudio ? undefined : 0} className={cn('min-h-0 min-w-0 flex-1 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent', isStudio ? 'overflow-hidden' : 'relative overflow-y-auto')}>
          <IdeNavContext.Provider value={isIde ? openFromWorkspace : null}><Outlet /></IdeNavContext.Provider>
        </main>
      </div>

      {/* With reduced motion the drawer fades in place instead of sliding. */}
      <MotionConfig reducedMotion="user">
      <AnimatePresence>
        {drawerOpen &&
        <div className={`fixed inset-0 z-50 ${hideChrome ? '' : 'lg:hidden'}`}>
            <motion.div
            className="absolute inset-0 bg-ink/30"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={dismissDrawer}
            aria-hidden />
          
            <motion.aside
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            className={cn(navSurface, 'absolute inset-y-0 left-0 flex w-[280px] max-w-[85vw] flex-col px-3 py-4')}
            initial={{ x: -24, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: -24, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}>
            
              <div className="mb-6 flex items-center justify-between px-2">
                <VistaMark onDark />
                <button ref={closeButtonRef} type="button" onClick={dismissDrawer} className={navIconButton} aria-label="Close navigation">
                  <XIcon className="h-5 w-5" aria-hidden />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto overscroll-contain">
                <SidebarNav onNavigate={() => setDrawerOpen(false)} />
              </div>
              <section aria-label="Account" className="mt-3 border-t border-on-ink/15 pt-3">
                <div className="px-2 pb-2">
                  <p className="truncate text-sm font-semibold text-on-ink">{String(label)}</p>
                  {email && <p className="mt-0.5 truncate text-xs text-on-ink/60">{email}</p>}
                  <p className="mt-0.5 text-xs capitalize text-on-ink/60">{role?.replace('_', ' ')}</p>
                </div>
                <Link to="/settings" onClick={() => setDrawerOpen(false)} className={cn(navRow(false), 'px-2.5')}><SettingsIcon className="h-4 w-4" aria-hidden />Settings</Link>
                <button type="button" onClick={() => { setDrawerOpen(false); void logout(); }} className={cn(navRow(false), 'px-2.5')}><LogOutIcon className="h-4 w-4" aria-hidden />Logout</button>
              </section>
            </motion.aside>
          </div>
        }
      </AnimatePresence>
      </MotionConfig>
      <NotificationToasts />
    </div>);

}
