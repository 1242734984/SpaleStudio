/** Closing SpaleStudio for an update: the way the window is closed by hand, and what is open comes back afterwards. */
type Closer = (beforeEnd: () => Promise<unknown>) => Promise<boolean>;

let closer: Closer | null = null;

/** App.tsx hands over how it closes the window, since only it knows what has to be saved first. */
export function setAppCloser(next: Closer | null): void { closer = next; }

/** `beforeEnd` runs when everything is saved and nothing can stop the close any more. False: the window stays open. */
export async function closeApp(beforeEnd: () => Promise<unknown>): Promise<boolean> {
  if (!closer) throw new Error('SpaleStudio is still starting.');
  return closer(beforeEnd);
}
