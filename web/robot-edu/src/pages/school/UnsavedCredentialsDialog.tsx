import { DownloadIcon } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';

interface Props {
  open: boolean;
  onDownload: () => void;
  onCloseAnyway: () => void;
  /** Escape, backdrop and the close icon: back to the result, nothing downloaded or lost. */
  onDismiss: () => void;
}

/** Shown before closing a result that holds one-time credentials which were never downloaded. */
export function UnsavedCredentialsDialog({ open, onDownload, onCloseAnyway, onDismiss }: Props) {
  return <Dialog
    open={open}
    onClose={onDismiss}
    size="sm"
    title="Login details not downloaded"
    description="You have not downloaded the onboarding file. The login details will be lost and can only be reissued one by one (5 per hour). Close anyway?"
    footer={<>
      {/* The safe action comes first: Dialog focuses the first button, and Enter must not discard credentials. */}
      <Button icon={<DownloadIcon className="h-4 w-4" aria-hidden />} onClick={onDownload}>Download file</Button>
      <Button variant="danger" onClick={onCloseAnyway}>Close anyway</Button>
    </>} />;
}
