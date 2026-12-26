/** Puts `text` on the clipboard, and tells whether it is there. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // A browser gives a page the clipboard only over a secure connection, or refuses it.
    return copySelected(text);
  }
}

/** The older way, which takes what is selected in the page. */
function copySelected(text: string): boolean {
  const had = document.activeElement as HTMLElement | null;
  const field = document.createElement("textarea");
  field.value = text;
  field.className = "vh";
  document.body.append(field);
  field.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
    had?.focus({ preventScroll: true });
  }
}
