/**
 * navigator.clipboard only exists on https:// and localhost, and this app is normally opened as
 * http://<pc-ip>. The older copy command still works there, as long as it runs directly inside a tap.
 */
export async function copyText(text: string): Promise<boolean> {
  if (window.isSecureContext && navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { /* permission denied: try the old way */ }
  }
  return copyWithSelection(text);
}

function copyWithSelection(text: string): boolean {
  const previousFocus = document.activeElement as HTMLElement | null;
  const area = document.createElement('textarea'); // a textarea keeps line breaks, an input would not
  area.value = text;
  area.readOnly = true;            // no on-screen keyboard
  area.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px';
  document.body.append(area);
  area.focus({ preventScroll: true });
  area.setSelectionRange(0, text.length); // select() alone is not enough on iOS
  let copied = false;
  try { copied = document.execCommand('copy'); } catch { /* reported as false */ }
  area.remove();
  previousFocus?.focus({ preventScroll: true });
  return copied;
}
