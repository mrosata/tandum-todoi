import { latestChange } from './latest';

const KEY = 'tandem.docsSeen';

/** True when the changelog has an entry this device hasn't opened the guide since. */
export function hasUnseenChanges(): boolean {
  const latest = latestChange();
  try {
    return !!latest && localStorage.getItem(KEY) !== latest;
  } catch {
    return false;
  }
}

export function markChangesSeen() {
  const latest = latestChange();
  try {
    if (latest) localStorage.setItem(KEY, latest);
  } catch {
    /* ignore */
  }
}
