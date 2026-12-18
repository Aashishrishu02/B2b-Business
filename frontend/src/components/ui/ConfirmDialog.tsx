import { AlertTriangle } from 'lucide-react';
import { Button } from './Button';
import { Modal } from './Modal';

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'danger',
  isLoading = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'primary';
  isLoading?: boolean;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} size="md">
      <div className="space-y-4">
        <div className="flex items-start gap-3">
          <div
            className={
              variant === 'danger'
                ? 'flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-danger-border bg-danger-bg text-danger-ink'
                : 'flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-primary-tint-border bg-primary-tint text-primary-ink'
            }
          >
            <AlertTriangle className="h-4 w-4" />
          </div>
          <p className="text-[13px] leading-relaxed text-ink-secondary">{description}</p>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-border-subtle pt-3">
          <Button variant="secondary" size="sm" onClick={onClose} disabled={isLoading}>
            {cancelLabel}
          </Button>
          <Button
            variant={variant === 'danger' ? 'danger' : 'primary'}
            size="sm"
            onClick={onConfirm}
            isLoading={isLoading}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
