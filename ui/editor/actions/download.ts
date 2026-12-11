// Downloads of a design, shared by the editor and the Create session page: which
// pages to take, then one PNG for each or one PDF of them all.
import { pagesDialog } from '../overlays/dialogs.js';

/** `first` is what the dialog starts with, null for every page. A design of one page is downloaded at once. */
export async function downloadDesign(
  kind: 'png' | 'pdf',
  id: string,
  count: number,
  first: number[] | null,
  say: (text: string) => void,
): Promise<void> {
  const name = kind.toUpperCase();
  const all = Array.from({ length: count }, (_, i) => i + 1);
  const pages = count > 1 ? await pagesDialog(`Export ${name}`, count, first ?? all) : all;
  if (!pages) return;
  const base = `/api/designs/${encodeURIComponent(id)}/${kind}`;
  const files = kind === 'png'
    ? pages.map((n) => ({ url: `${base}?page=${n}`, file: count > 1 ? `${id}-p${n}.png` : `${id}.png` }))
    : [pages.length === count
      ? { url: base, file: `${id}.pdf` }
      : { url: `${base}?pages=${pages.join(',')}`, file: `${id}-p${pages.join('-')}.pdf` }];
  try {
    for (const [i, { url, file }] of files.entries()) {
      say(files.length > 1 ? `Exporting ${name} ${i + 1} of ${files.length}…` : `Exporting ${name}…`);
      const res = await fetch(url);
      if (!res.ok) throw new Error(((await res.json()) as { detail?: string }).detail ?? `server answered ${res.status}`);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await res.blob());
      link.download = file;
      link.click();
      // The browser reads the file after the click returns.
      window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    }
    say(files.length > 1 ? `${files.length} files exported.` : `${name} exported.`);
  } catch (err) {
    say(`Export failed: ${(err as Error).message}`);
  }
}
