// Files attached to a message: photos the agent imports and documents it
// reads. Shared by the Create page, its session page and the editor's Agent panel.

const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml,application/pdf,.pdf,.txt,.md,.csv,.json';

export interface Attachments {
  /** The stored files, once the uploads under way are over. */
  paths(): Promise<string[]>;
  clear(): void;
}

/** The button opens the file picker; each file becomes a chip, and a click on it takes the file off. */
export function mountAttachments(button: HTMLButtonElement, chips: HTMLElement, say: (text: string) => void): Attachments {
  let files: Array<{ chip: HTMLElement; path: Promise<string | null> }> = [];
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = ACCEPT;
  input.multiple = true;
  input.hidden = true;
  button.after(input);
  button.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    for (const file of input.files ?? []) add(file);
    input.value = '';
  });

  function add(file: File): void {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.textContent = `Uploading ${file.name}…`;
    chip.title = chip.ariaLabel = `Remove ${file.name}`;
    const drop = (): void => {
      files = files.filter((f) => f.chip !== chip);
      chip.remove();
    };
    chip.addEventListener('click', drop);
    chips.append(chip);
    const path = upload(file).then((stored) => {
      chip.textContent = `${file.name} ×`;
      return stored;
    }, () => {
      drop();
      say(`Could not attach ${file.name}: use an image, a PDF or a text file (TXT, MD, CSV, JSON).`);
      return null;
    });
    files.push({ chip, path });
  }

  return {
    async paths() {
      await Promise.all(files.map((f) => f.path));
      // Read again: a chip may have been removed meanwhile.
      return (await Promise.all(files.map((f) => f.path))).filter((p) => p !== null);
    },
    clear() {
      files = [];
      chips.replaceChildren();
    },
  };
}

async function upload(file: File): Promise<string> {
  const body = new FormData();
  body.append('file', file, file.name);
  const res = await fetch('/api/console/uploads', { method: 'POST', headers: { 'X-Blum-Request': '1' }, body });
  if (!res.ok) throw new Error();
  return ((await res.json()) as { path: string }).path;
}
