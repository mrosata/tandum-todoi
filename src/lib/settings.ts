import type { WorkSettings } from './scheduler';

const KEY = 'tandem.settings.v1';

export type TaskView = 'today' | 'mine' | 'all' | 'done';

export interface Settings extends WorkSettings {
  /** The view the Tasks tab opens on. */
  defaultView: Exclude<TaskView, 'done'>;
  scheduleScope: 'mine' | 'mineAndUnassigned' | 'all';
}

export const DEFAULT_SETTINGS: Settings = {
  defaultView: 'all',
  startHour: 9,
  endHour: 21,
  workDays: [0, 1, 2, 3, 4, 5, 6],
  horizonDays: 7,
  defaultDurationMin: 30,
  bufferMin: 10,
  scheduleScope: 'mineAndUnassigned',
};

/** Per-device preferences (starting view, work hours etc.). Kept in localStorage; not synced. */
export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}
