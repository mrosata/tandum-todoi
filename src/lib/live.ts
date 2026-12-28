/**
 * A live list that never makes you wait for the server.
 *
 * It holds the rows the server has confirmed, plus the changes still being saved. What the app sees
 * is one laid over the other, so a change shows at once. When the save finishes, the server's row takes
 * over; if it fails, the change is dropped and the list goes back to how it was.
 */
export interface Row {
  id: string;
  updatedAt?: string | null;
  deletedAt?: string | null;
}

export interface Source<T> {
  /** One page of rows. `failed` means some couldn't be read: show what came, but don't trust it as complete. */
  fetchPage: (token: string | null) => Promise<{ rows: T[]; next?: string | null; failed?: string }>;
  /** Start listening for changes made anywhere. Returns a function that stops. */
  watch: (on: { upsert: (row: T) => void; remove: (id: string) => void }) => () => void;
}

export interface Storage<T> {
  read: () => T[] | null;
  write: (rows: T[]) => void;
}

/** A change shown right away: a new row, or new values for an existing one. */
export type Change<T> = { add: T } | { id: string; patch: Partial<T> };

export interface Snapshot<T> {
  rows: T[];
  /** Everything has been loaded from the server at least once (rather than from this device). */
  synced: boolean;
}

const PERSIST_DELAY = 400;
const LOAD_LAG = 10_000;

export class LiveStore<T extends Row> {
  private server = new Map<string, T>();
  private pending: Change<T>[] = [];
  private listeners = new Set<() => void>();
  private snapshot: Snapshot<T> = { rows: [], synced: false };
  private synced = false;
  private users = 0;
  private unwatch: (() => void) | null = null;
  private loadId = 0;
  /** When rows last changed. A load that just missed one (it can lag a moment behind) mustn't remove it. */
  private touched = new Map<string, number>();
  private retry: ReturnType<typeof setTimeout> | undefined;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  private source: Source<T>;
  private storage: Storage<T> | null;

  constructor(source: Source<T>, storage: Storage<T> | null = null) {
    this.source = source;
    this.storage = storage;
    for (const row of storage?.read() ?? []) this.server.set(row.id, row);
    this.snapshot = this.compute();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  getSnapshot = (): Snapshot<T> => this.snapshot;

  get active(): boolean {
    return this.users > 0;
  }

  has(id: string): boolean {
    return this.server.has(id) || this.pending.some((c) => 'add' in c && c.add.id === id);
  }

  /** Keep the list live for as long as someone is using it. */
  start(): () => void {
    if (this.users++ === 0) {
      this.unwatch = this.source.watch({
        upsert: (row) => {
          this.put(row);
          this.changed();
        },
        remove: (id) => {
          this.server.delete(id);
          this.changed();
        },
      });
      void this.load();
    }
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      if (--this.users === 0) this.stop();
    };
  }

  private stop() {
    this.unwatch?.();
    this.unwatch = null;
    this.loadId++; // abandon any load in progress
    clearTimeout(this.retry);
  }

  /** Stop for good: nothing more is written to this device, even by saves still in progress. */
  close() {
    this.closed = true;
    clearTimeout(this.saveTimer);
    if (this.unwatch) this.stop();
  }

  /** Fetch everything again. Rows that are no longer there disappear. */
  async load(attempt = 0): Promise<void> {
    clearTimeout(this.retry);
    const id = ++this.loadId;
    const recent = Date.now() - LOAD_LAG;
    for (const [key, at] of this.touched) if (at < recent) this.touched.delete(key);
    const found = new Set<string>();
    try {
      let token: string | null = null;
      do {
        const page = await this.source.fetchPage(token);
        if (id !== this.loadId) return;
        for (const row of page.rows) {
          found.add(row.id);
          this.put(row, false);
        }
        this.changed();
        if (page.failed) throw new Error(page.failed);
        token = page.next ?? null;
      } while (token);
      for (const key of [...this.server.keys()]) if (!found.has(key) && !this.touched.has(key)) this.server.delete(key);
      this.synced = true;
      this.changed();
    } catch (e) {
      if (id !== this.loadId) return;
      console.error(e);
      // Keep showing what we have, and try again: in 2s, 4s, 8s… up to every 30s.
      if (this.users > 0) this.retry = setTimeout(() => void this.load(attempt + 1), Math.min(2000 * 2 ** attempt, 30_000));
    }
  }

  /**
   * Show changes now, then save them. `send` resolves to the saved rows (or nothing, to keep the
   * changes as shown). Rejects, with the changes undone, if saving fails.
   */
  async change(changes: Change<T>[], send: () => Promise<T[] | void>): Promise<void> {
    this.pending.push(...changes);
    this.changed();
    try {
      const saved = await send();
      if (saved) for (const row of saved) this.put(row);
      else for (const c of changes) this.keep(c);
    } finally {
      this.pending = this.pending.filter((c) => !changes.includes(c));
      this.changed();
    }
  }

  /** Take a row away here only, e.g. a family you just left. */
  drop(id: string) {
    this.server.delete(id);
    this.changed();
  }

  /** Accept a row from the server, unless we already have that version or a newer one. */
  private put(row: T, touch = true) {
    if (touch) this.touched.set(row.id, Date.now());
    const have = this.server.get(row.id);
    if (have?.updatedAt && row.updatedAt && row.updatedAt <= have.updatedAt) return;
    this.server.set(row.id, row);
  }

  private keep(change: Change<T>) {
    if ('add' in change) return this.put(change.add);
    const have = this.server.get(change.id);
    this.touched.set(change.id, Date.now());
    if (have) this.server.set(change.id, { ...have, ...change.patch });
  }

  private compute(): Snapshot<T> {
    const view = new Map(this.server);
    for (const c of this.pending) {
      if ('add' in c) {
        if (!view.has(c.add.id)) view.set(c.add.id, c.add);
      } else {
        const row = view.get(c.id);
        if (row) view.set(c.id, { ...row, ...c.patch });
      }
    }
    return { rows: [...view.values()].filter((r) => !r.deletedAt), synced: this.synced };
  }

  private changed() {
    this.snapshot = this.compute();
    this.listeners.forEach((l) => l());
    if (!this.storage || this.closed) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flush(), PERSIST_DELAY);
  }

  /** Write to the device now. Only what the server has confirmed is kept there. */
  flush() {
    clearTimeout(this.saveTimer);
    if (!this.closed) this.storage?.write([...this.server.values()].filter((r) => !r.deletedAt));
  }
}

/* ---------- saving in the background ---------- */

const MAX_AT_ONCE = 12;
const tails = new Map<string, Promise<void>>();
const waiting: (() => void)[] = [];
const inFlight = new Set<Promise<void>>();
let running = 0;

async function slot<R>(run: () => Promise<R>): Promise<R> {
  if (running >= MAX_AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  else running++;
  try {
    return await run();
  } finally {
    // Hand the slot straight to the next in line, if any.
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

/** The server got the change and said no, so sending it again won't help. */
export class Refused extends Error {}

const TRY_FOR = 15_000;
const sleepers = new Set<() => void>();
const stuckListeners = new Set<() => void>();
let stuck = 0;

/** How many changes have failed to send at least once and are waiting to try again. */
export const stuckSaves = {
  subscribe: (l: () => void) => {
    stuckListeners.add(l);
    return () => void stuckListeners.delete(l);
  },
  getSnapshot: () => stuck,
};
function setStuck(by: number) {
  stuck += by;
  stuckListeners.forEach((l) => l());
}

/** Try waiting saves again now, e.g. when the connection comes back or the app is reopened. */
export function retryNow(): void {
  for (const wake of [...sleepers]) wake();
}

function pause(ms: number): Promise<void> {
  return new Promise((done) => {
    const wake = () => {
      clearTimeout(timer);
      sleepers.delete(wake);
      done();
    };
    const timer = setTimeout(wake, ms);
    sleepers.add(wake);
  });
}

/** Keep trying until the server answers. A request that hangs (common after a phone wakes up) counts as failed. */
async function untilAnswered<R>(run: () => Promise<R>): Promise<R> {
  let waitingToRetry = false;
  try {
    for (let attempt = 0; ; attempt++) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await slot(() =>
          Promise.race([run(), new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error('No answer')), TRY_FOR)))]),
        );
      } catch (e) {
        if (e instanceof Refused) throw e;
        console.warn('save will be retried', e);
        if (!waitingToRetry) setStuck(1);
        waitingToRetry = true;
      } finally {
        clearTimeout(timer);
      }
      await pause(Math.min(1500 * 2 ** attempt, 30_000));
    }
  } finally {
    if (waitingToRetry) setStuck(-1);
  }
}

/**
 * Run a save after earlier saves that share any of its keys, so quick changes to the same task reach
 * the server in the order they were made. Unrelated saves run side by side. With `keepTrying`, it only
 * fails if the server refuses it.
 */
export function inOrder<R>(keys: string[], run: () => Promise<R>, keepTrying = false): Promise<R> {
  const earlier = keys.flatMap((k) => tails.get(k) ?? []);
  const result = Promise.all(earlier).then(() => (keepTrying ? untilAnswered(run) : slot(run)));
  const settled: Promise<void> = result.then(
    () => {},
    () => {},
  );
  for (const k of keys) tails.set(k, settled);
  inFlight.add(settled);
  void settled.then(() => {
    inFlight.delete(settled);
    for (const k of keys) if (tails.get(k) === settled) tails.delete(k);
  });
  return result;
}

export const isSaving = (): boolean => inFlight.size > 0;

/** Resolves once everything being saved right now has finished, whether or not it worked. */
export const savesDone = (): Promise<unknown> => Promise.all(inFlight);
