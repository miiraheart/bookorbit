/** The element id a narration fragment points at: `text/ch1.xhtml#s14` and `s14` both give `s14`. */
export function fragmentIdOf(fragment: string | null | undefined): string | null {
  if (!fragment) return null;
  const hash = fragment.lastIndexOf('#');
  const id = (hash >= 0 ? fragment.slice(hash + 1) : fragment).trim();
  if (!id) return null;
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
}
