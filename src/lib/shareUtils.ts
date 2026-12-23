/**
 * Resilient Cross-Platform Sharing & Clipboard Utilities
 * Works seamlessly in sandboxed iframes, shared applet links, mobile browsers, and desktops.
 */

export async function copyToClipboard(text: string): Promise<boolean> {
  // 1. Try modern navigator.clipboard API if available and document is focused
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      console.warn('[ShareUtils] navigator.clipboard failed, falling back to execCommand:', e);
    }
  }

  // 2. Resilient fallback using hidden textarea and document.execCommand('copy')
  try {
    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.style.position = 'fixed';
    textArea.style.top = '0';
    textArea.style.left = '0';
    textArea.style.width = '2em';
    textArea.style.height = '2em';
    textArea.style.padding = '0';
    textArea.style.border = 'none';
    textArea.style.outline = 'none';
    textArea.style.boxShadow = 'none';
    textArea.style.background = 'transparent';
    textArea.style.opacity = '0';
    textArea.setAttribute('readonly', '');
    document.body.appendChild(textArea);

    textArea.focus();
    textArea.select();
    textArea.setSelectionRange(0, text.length);

    const successful = document.execCommand('copy');
    document.body.removeChild(textArea);
    return successful;
  } catch (err) {
    console.error('[ShareUtils] execCommand fallback failed:', err);
    return false;
  }
}

export interface ShareDataPayload {
  title: string;
  text: string;
  url: string;
}

export async function shareApplet(payload: ShareDataPayload): Promise<'shared' | 'copied' | 'failed'> {
  // Try Web Share API if supported and not throwing
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: payload.title,
        text: payload.text,
        url: payload.url,
      });
      return 'shared';
    } catch (err: any) {
      // Ignore AbortError when user dismisses the native share dialog
      if (err && err.name === 'AbortError') {
        return 'failed';
      }
      console.warn('[ShareUtils] navigator.share failed, copying link instead:', err);
    }
  }

  // Fallback to clipboard copy
  const copied = await copyToClipboard(payload.url);
  return copied ? 'copied' : 'failed';
}

export function getShareableUrl(): string {
  if (typeof window === 'undefined') return '';
  return window.location.origin + window.location.pathname;
}
