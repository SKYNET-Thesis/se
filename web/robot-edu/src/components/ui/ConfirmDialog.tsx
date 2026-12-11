import React from 'react';
import { Button } from './Button';
import { Dialog } from './Dialog';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  /** While true the confirm button shows a spinner, both buttons are disabled and the dialog cannot be dismissed. */
  loading?: boolean;
  /** Failure of the confirmed action, shown inside the dialog so the user can retry or cancel. */
  error?: string | null;
  /** Optional extra body content (for example what is kept and what is lost). */
  children?: React.ReactNode;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ open, title, description, confirmLabel, cancelLabel = 'Cancel', tone = 'danger', loading = false, error, children, confirmDisabled, onConfirm, onCancel }: ConfirmDialogProps) {
  // A request in flight must finish before the dialog goes away (Escape, backdrop and the close button are ignored).
  // Initial focus: Cancel for destructive actions (Enter must not destroy by accident), the confirm button otherwise.
  const cancel = () => { if (!loading) onCancel(); };
  const body = children || error ?
    <div className="space-y-3">
      {children}
      {error && <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
    </div> :
    undefined;
  return (
    <Dialog
      open={open}
      onClose={cancel}
      title={title}
      description={description}
      size="sm"
      footer={
      <>
          <Button variant="secondary" onClick={cancel} disabled={loading} data-autofocus={tone === 'danger' ? true : undefined}>
            {cancelLabel}
          </Button>
          <Button variant={tone} onClick={() => { if (!loading && !confirmDisabled) onConfirm(); }} disabled={confirmDisabled} loading={loading} aria-busy={loading || undefined} data-autofocus={tone === 'danger' ? undefined : true}>
            {confirmLabel}
          </Button>
        </>
      }>
      {body}
    </Dialog>);

}
