import { toast } from 'sonner';

/**
 * Open a blank print window and notify via toast if pop-ups are blocked,
 * avoiding native blocking alert() dialogs.
 */
export const requestPrintWindow = (
  features = 'noopener,noreferrer',
  blockedMessage = "Impossible d'ouvrir la fenêtre d'impression. Vérifiez que les popups sont autorisés.",
): Window | null => {
  const win = window.open('', '_blank', features);
  if (!win) {
    toast.error(blockedMessage);
    return null;
  }
  return win;
};

export const openPrintWindow = (
  html: string,
  options?: { features?: string; blockedMessage?: string },
): boolean => {
  const win = requestPrintWindow(options?.features, options?.blockedMessage);
  if (!win) return false;
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  return true;
};
