import { ShieldAlertIcon } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { EmptyState } from '../components/ui/EmptyState';
import { LinkButton } from '../components/ui/LinkButton';
import { useRole } from '../contexts/RoleContext';
import { roleLabel } from '../lib/displayLabels';

/**
 * Shown when a signed-in user opens a page their role cannot use (F17). It only explains; route guards and server authorization
 * are unchanged, and nothing from the blocked page is rendered. Signed-out users never reach it: they are sent to sign in.
 */
export function AccessDenied() {
  const { role } = useRole();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from;
  const account = role ? `Your ${roleLabel(role)} account` : 'Your account';
  return (
    <main className="flex min-h-full items-center justify-center">
      <EmptyState
        icon={<ShieldAlertIcon />}
        title="You don't have access to this page"
        description={<>
          <span>{account} can't open {from ? <span className="font-medium text-ink">{from}</span> : 'this page'}. You are still signed in.</span>
          <span className="mt-1 block">If you need it for your work, ask your school administrator for access.</span>
        </>}
        action={<LinkButton to="/">Go to dashboard</LinkButton>}
      />
    </main>
  );
}
