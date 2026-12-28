/**
 * Changes the server doesn't have yet, written to this device before they're sent. If the app is closed or
 * the phone suspends it first, they're still here next time and get sent then.
 */
export interface Unsent {
  id: string;
  /** Milliseconds, only ever going up, so changes are replayed in the order they were made. */
  at: number;
  /** Who made it. Nobody else's sign-in may send it. */
  owner: string;
  op: 'create' | 'update' | 'trash';
  model: 'Task' | 'Comment' | 'Moment';
  spaceId: string;
  rowId: string;
  /** Fields to save, for create and update. */
  input?: Record<string, unknown>;
  /** For trash: who deleted it, and what disappears along with it. */
  email?: string;
  alsoHide?: string[];
}

// One key each, so two open tabs can't overwrite each other's list.
const PREFIX = 'tandem.outbox.v1.';
let last = 0;

export function note(change: Omit<Unsent, 'id' | 'at'>): Unsent {
  last = Math.max(Date.now(), last + 1);
  const entry: Unsent = { ...change, id: crypto.randomUUID(), at: last };
  try {
    localStorage.setItem(PREFIX + entry.id, JSON.stringify(entry));
  } catch {
    /* storage full or blocked: it's still sent now, just not remembered */
  }
  return entry;
}

export function settled(entry: Unsent): void {
  try {
    localStorage.removeItem(PREFIX + entry.id);
  } catch {
    /* storage unavailable */
  }
}

/** One person's unsent changes, oldest first. */
export function unsent(owner: string): Unsent[] {
  try {
    return Object.keys(localStorage)
      .filter((k) => k.startsWith(PREFIX))
      .map((k) => JSON.parse(localStorage.getItem(k)!) as Unsent)
      .filter((e) => e.owner === owner)
      .sort((a, b) => a.at - b.at);
  } catch {
    return [];
  }
}

export function clearOutbox(): void {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX)) localStorage.removeItem(k);
  } catch {
    /* storage unavailable */
  }
}
