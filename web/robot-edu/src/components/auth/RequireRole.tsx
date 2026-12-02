import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import type { Role } from '../../types/user';
import { useRole } from '../../contexts/RoleContext';
/**
 * Route guard (UI only; the API enforces authorization). A signed-in user with another role is sent to the Access denied page (F17).
 * Once there it renders nothing, so a guard that stays mounted (no <Routes> around it) cannot redirect in a loop.
 */
export function RequireRole({roles,children}:{roles:Role[];children:React.ReactNode}) { const {role,loading,error}=useRole(); const location=useLocation();if(loading)return <main className="grid min-h-full place-items-center p-8 text-sm text-ink-muted">Resolving authorized workspace…</main>;if(error||!role)return <main className="grid min-h-full place-items-center p-8 text-center"><div><h1 className="text-xl font-semibold text-ink">Workspace unavailable</h1><p className="mt-2 text-sm text-ink-muted">{error??'No active VISTA role is available for this account.'}</p><p className="mt-1 text-sm text-ink-muted">Try again. If it keeps happening, ask your school administrator to check your account.</p><button type="button" onClick={()=>window.location.reload()} className="mt-4 inline-flex h-9 items-center rounded-md border border-line-strong bg-surface px-3.5 text-sm font-medium text-ink hover:bg-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">Try again</button></div></main>;return roles.includes(role)?<>{children}</>:location.pathname==="/access-denied"?null:<Navigate to="/access-denied" replace state={{from:location.pathname}}/>; }
