import { useEffect } from 'react';

export function confirmDiscardChanges(
  dirty: boolean,
  message = 'Discard unsaved changes and continue?',
): boolean {
  if (!dirty || typeof window === 'undefined') {
    return true;
  }
  return window.confirm(message);
}

export function useUnsavedChanges(
  dirty: boolean,
  message = 'Discard unsaved changes and leave this page?',
): void {
  useEffect(() => {
    if (!dirty) return;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };

    const handleDocumentClick = (event: MouseEvent) => {
      const target =
        event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!target) return;
      const href = target.getAttribute('href');
      if (!href || href === window.location.pathname) return;
      if (!window.confirm(message)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    document.addEventListener('click', handleDocumentClick, true);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      document.removeEventListener('click', handleDocumentClick, true);
    };
  }, [dirty, message]);
}
