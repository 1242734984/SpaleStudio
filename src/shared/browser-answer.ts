// Which browser an answer stands for. The Claude extension calls the browsers of all of a person's computers
// "Browser 1", "Browser 2" and gives each an id; only that id says which one is meant, so only it is matched.

const DEVICE_RE = /(?<![0-9a-f])[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}(?![0-9a-f])/i;

type Answer = { label: string; description?: string };

/** The id of the browser an answer is for. A narrow terminal breaks it over two lines, which puts a space in it. */
export function browserDevice({ label, description }: Answer): string | null {
  const texts = [label, description ?? ''];
  for (const text of [...texts, ...texts.map((one) => one.replace(/\s+/g, ''))]) {
    const found = DEVICE_RE.exec(text);
    if (found) return found[0].toLowerCase();
  }
  return null;
}

/** What the agent itself calls the browser, where that says more than "Browser 1". */
export function browserWords({ label }: Answer): string {
  return /^browser\s*\d*$/i.test(label.trim()) ? '' : label.replace(/\(?[0-9a-f]{8}-[0-9a-f-]{27}\)?/ig, '').trim();
}
