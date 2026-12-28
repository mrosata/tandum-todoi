import { afterEach, describe, expect, it, vi } from 'vitest';
import { inOrder, isSaving, LiveStore, Refused, retryNow, savesDone, stuckSaves, type Row, type Source } from './live';

interface T extends Row {
  title: string;
  done?: boolean;
}
const row = (id: string, updatedAt = '1', more: Partial<T> = {}): T => ({ id, title: id, updatedAt, ...more });

function setup(pages: { rows: T[]; next?: string; failed?: string }[] = [{ rows: [] }], cached: T[] | null = null) {
  let on!: Parameters<Source<T>['watch']>[0];
  const written: T[][] = [];
  const fetchPage = vi.fn(async (token: string | null) => pages[Number(token ?? 0)]);
  const store = new LiveStore<T>(
    { fetchPage, watch: (o) => ((on = o), () => {}) },
    { read: () => cached, write: (r) => void written.push(r) },
  );
  return { store, fetchPage, written, push: (r: T) => on.upsert(r), remove: (id: string) => on.remove(id), pages };
}
const rows = (s: LiveStore<T>) => s.getSnapshot().rows;
const tick = () => new Promise((r) => setTimeout(r, 0));
function later<R>() {
  let resolve!: (r: R) => void, reject!: (e: Error) => void;
  const promise = new Promise<R>((a, b) => ((resolve = a), (reject = b)));
  return { promise, resolve, reject };
}

afterEach(() => vi.useRealTimers());

describe('LiveStore loading', () => {
  it('starts from this device, then drops what is gone and takes newer versions', async () => {
    const { store } = setup([{ rows: [row('a', '2', { title: 'new' })], next: '1' }, { rows: [row('c')] }], [row('a'), row('b')]);
    expect(store.getSnapshot()).toMatchObject({ synced: false });
    expect(rows(store).map((r) => r.id)).toEqual(['a', 'b']);
    store.start();
    await tick();
    expect(store.getSnapshot().synced).toBe(true);
    expect(rows(store).map((r) => r.title)).toEqual(['new', 'c']);
  });
  it('keeps the device copy, unsynced, when loading fails, and retries', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = setup([{ rows: [], failed: 'nope' }], [row('a')]);
    t.store.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.store.getSnapshot()).toMatchObject({ synced: false, rows: [{ id: 'a' }] });
    t.pages[0] = { rows: [row('b')] };
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.store.getSnapshot()).toMatchObject({ synced: true, rows: [{ id: 'b' }] });
  });
  it('ignores an older version arriving late, and applies live changes', async () => {
    const t = setup([{ rows: [row('a', '5')] }]);
    t.store.start();
    await tick();
    t.push(row('a', '4', { title: 'old' }));
    expect(rows(t.store)[0].title).toBe('a');
    t.push(row('b'));
    t.remove('a');
    expect(rows(t.store).map((r) => r.id)).toEqual(['b']);
  });
  it('does not lose a row saved just before a load that missed it', async () => {
    const t = setup([{ rows: [] }]);
    t.store.start();
    await tick();
    await t.store.change([{ add: row('a', '') }], async () => [row('a', '1')]);
    await t.store.load();
    expect(rows(t.store)).toHaveLength(1);
  });
});

describe('LiveStore changes', () => {
  it('shows a change at once and undoes it if saving fails', async () => {
    const t = setup([{ rows: [row('a')] }]);
    t.store.start();
    await tick();
    const save = later<T[]>();
    const p = t.store.change([{ id: 'a', patch: { done: true } }], () => save.promise);
    expect(rows(t.store)[0].done).toBe(true);
    save.reject(new Error('offline'));
    await expect(p).rejects.toThrow('offline');
    expect(rows(t.store)[0].done).toBeUndefined();
  });
  it('keeps a later change showing while an earlier one lands', async () => {
    const t = setup([{ rows: [row('a')] }]);
    t.store.start();
    await tick();
    const one = later<T[]>(), two = later<T[]>();
    const p1 = t.store.change([{ id: 'a', patch: { done: true } }], () => one.promise);
    const p2 = t.store.change([{ id: 'a', patch: { done: false } }], () => two.promise);
    one.resolve([row('a', '2', { done: true })]);
    await p1;
    expect(rows(t.store)[0].done).toBe(false);
    two.resolve([row('a', '3', { done: false })]);
    await p2;
    expect(rows(t.store)[0]).toMatchObject({ done: false, updatedAt: '3' });
  });
  it('shows a new row once, whether its live update or response comes first', async () => {
    const t = setup();
    t.store.start();
    await tick();
    const save = later<T[]>();
    const p = t.store.change([{ add: row('a', '') }], () => save.promise);
    expect(rows(t.store)).toHaveLength(1);
    t.push(row('a', '1'));
    expect(rows(t.store)).toHaveLength(1);
    save.resolve([row('a', '1')]);
    await p;
    expect(rows(t.store)).toHaveLength(1);
  });
  it('keeps a deleted row hidden between saving and the live update', async () => {
    const t = setup([{ rows: [row('a')] }]);
    t.store.start();
    await tick();
    await t.store.change([{ id: 'a', patch: { deletedAt: 'now' } }], async () => {});
    expect(rows(t.store)).toHaveLength(0);
    await t.store.load(); // a lagging page with the old version
    expect(rows(t.store)).toHaveLength(0);
    t.push(row('a', '9')); // restored by an admin
    expect(rows(t.store)).toHaveLength(1);
  });
  it('writes only confirmed rows to the device, and nothing once closed', async () => {
    vi.useFakeTimers();
    const t = setup([{ rows: [row('a')] }]);
    t.store.start();
    void t.store.change([{ add: row('b', '') }], () => new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(500);
    expect(t.written.at(-1)!.map((r) => r.id)).toEqual(['a']);
    const n = t.written.length;
    t.push(row('c'));
    t.store.close();
    t.push(row('d'));
    await vi.advanceTimersByTimeAsync(500);
    expect(t.written).toHaveLength(n);
  });
});

describe('inOrder', () => {
  it('saves one item in order, even after a failure, and others side by side', async () => {
    const log: string[] = [];
    const first = later<void>();
    const a = inOrder(['x'], () => (log.push('x1'), first.promise));
    const b = inOrder(['x'], async () => void log.push('x2'));
    const c = inOrder(['y'], async () => void log.push('y'));
    await c;
    expect(log).toEqual(['x1', 'y']);
    expect(isSaving()).toBe(true);
    first.reject(new Error('no'));
    await expect(a).rejects.toThrow('no');
    await b;
    await savesDone();
    expect(log).toEqual(['x1', 'y', 'x2']);
  });
  it('runs at most 12 together and finishes them all', async () => {
    let now = 0, most = 0;
    await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        inOrder([`n${i}`], async () => {
          most = Math.max(most, ++now);
          await tick();
          now--;
        }),
      ),
    );
    expect(most).toBe(12);
  });
});

describe('keeping at it', () => {
  it('retries a lost connection, holding back later changes to the same thing, until it works', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log: string[] = [];
    let online = false;
    const save = (name: string) => async () => {
      if (!online) throw new Error('offline');
      log.push(name);
    };
    const a = inOrder(['k'], save('tick'), true);
    const b = inOrder(['k'], save('untick'), true);
    await tick();
    expect(stuckSaves.getSnapshot()).toBe(1);
    online = true;
    retryNow();
    await Promise.all([a, b]);
    expect(log).toEqual(['tick', 'untick']);
    expect(stuckSaves.getSnapshot()).toBe(0);
  });
  it('stops when the server refuses', async () => {
    const run = vi.fn(async () => Promise.reject(new Refused('no')));
    await expect(inOrder(['r'], run, true)).rejects.toThrow('no');
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('gives up on a request that hangs, and sends it again', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let n = 0;
    const p = inOrder(['h'], () => (++n === 1 ? new Promise<string>(() => {}) : Promise.resolve('saved')), true);
    await vi.advanceTimersByTimeAsync(17_000);
    await expect(p).resolves.toBe('saved');
  });
});
