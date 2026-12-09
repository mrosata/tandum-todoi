/**
 * Google Calendar access straight from the browser using Google Identity Services.
 * Tokens are short-lived (1h) and kept in sessionStorage only; nothing is stored server-side.
 */
import type { Interval } from './scheduler';

// From config/environments.ts (GOOGLE_CLIENT_ID) or the VITE_GOOGLE_CLIENT_ID env var at build time.
const CLIENT_ID = __TANDEM_ENV__.googleClientId || undefined;
// Read events (to find busy time) and write the task events this app creates.
const SCOPES = 'https://www.googleapis.com/auth/calendar.events';
const TOKEN_KEY = 'tandem.gtoken';
const API = 'https://www.googleapis.com/calendar/v3';

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
}
interface TokenClient {
  requestAccessToken(opts?: { prompt?: string }): void;
}
interface GoogleGlobal {
  accounts: {
    oauth2: {
      initTokenClient(cfg: {
        client_id: string;
        scope: string;
        callback: (r: TokenResponse) => void;
        error_callback?: (e: { message?: string }) => void;
      }): TokenClient;
      revoke(token: string, done: () => void): void;
    };
  };
}

export const googleConfigured = (): boolean => !!CLIENT_ID;

let gisPromise: Promise<GoogleGlobal> | null = null;
function loadGis(): Promise<GoogleGlobal> {
  const w = window as unknown as { google?: GoogleGlobal };
  if (w.google?.accounts) return Promise.resolve(w.google);
  gisPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve((window as unknown as { google: GoogleGlobal }).google);
    s.onerror = () => reject(new Error('Could not load Google sign-in'));
    document.head.appendChild(s);
  });
  return gisPromise;
}

function storedToken(): string | null {
  try {
    const raw = sessionStorage.getItem(TOKEN_KEY);
    if (!raw) return null;
    const { token, exp } = JSON.parse(raw) as { token: string; exp: number };
    return Date.now() < exp - 60_000 ? token : null;
  } catch {
    return null;
  }
}

export const hasGoogleToken = (): boolean => !!storedToken();

/** Gets a token, showing Google's consent popup if needed. Must be called from a click. */
export async function connectGoogle(): Promise<string> {
  const existing = storedToken();
  if (existing) return existing;
  if (!CLIENT_ID) throw new Error('Google Calendar is not configured (GOOGLE_CLIENT_ID in config/environments.ts)');
  const google = await loadGis();
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: SCOPES,
      callback: (r) => {
        if (r.error || !r.access_token) return reject(new Error(r.error ?? 'Google sign-in failed'));
        try {
          sessionStorage.setItem(
            TOKEN_KEY,
            JSON.stringify({ token: r.access_token, exp: Date.now() + (r.expires_in ?? 3600) * 1000 }),
          );
        } catch {
          /* ignore */
        }
        resolve(r.access_token);
      },
      error_callback: (e) => reject(new Error(e.message ?? 'Google sign-in was closed')),
    });
    client.requestAccessToken();
  });
}

export function disconnectGoogle(): void {
  const t = storedToken();
  sessionStorage.removeItem(TOKEN_KEY);
  const w = window as unknown as { google?: GoogleGlobal };
  if (t && w.google) w.google.accounts.oauth2.revoke(t, () => {});
}

async function gfetch(token: string, path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init?.headers },
  });
  if (res.status === 401) {
    sessionStorage.removeItem(TOKEN_KEY);
    throw new Error('Google session expired. Connect again.');
  }
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    throw new Error(`Google Calendar error ${res.status}`);
  }
  return res;
}

/** Busy blocks on the primary calendar, excluding events this app created. */
export async function getBusy(token: string, from: Date, to: Date): Promise<Interval[]> {
  const params = new URLSearchParams({
    timeMin: from.toISOString(),
    timeMax: to.toISOString(),
    singleEvents: 'true',
    maxResults: '2500',
    fields: 'items(start,end,transparency,status,extendedProperties)',
  });
  const res = await gfetch(token, `/calendars/primary/events?${params}`);
  const body = (await res.json()) as {
    items?: {
      start?: { dateTime?: string; date?: string };
      end?: { dateTime?: string; date?: string };
      transparency?: string;
      status?: string;
      extendedProperties?: { private?: Record<string, string> };
    }[];
  };
  return (body.items ?? [])
    .filter((e) => e.status !== 'cancelled' && e.transparency !== 'transparent')
    .filter((e) => !e.extendedProperties?.private?.tandemTaskId)
    .filter((e) => e.start?.dateTime && e.end?.dateTime) // all-day events don't block time
    .map((e) => ({ start: Date.parse(e.start!.dateTime!), end: Date.parse(e.end!.dateTime!) }));
}

export interface CalendarEvent {
  id: string;
  title: string;
  start: number; // epoch ms
  end: number;
  allDay: boolean;
  /** Set on events Tandem created for a task. */
  tandemTaskId?: string;
  /** Free ("show as available") events don't block time. */
  free: boolean;
}

/**
 * Events on the primary calendar, with titles, for showing alongside planned tasks. They stay in
 * this browser: nothing from someone's calendar is saved to Tandem.
 */
export async function getEvents(token: string, from: Date, to: Date): Promise<CalendarEvent[]> {
  const params = new URLSearchParams({
    timeMin: from.toISOString(),
    timeMax: to.toISOString(),
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '2500',
    fields: 'items(id,summary,start,end,transparency,status,extendedProperties)',
  });
  const res = await gfetch(token, `/calendars/primary/events?${params}`);
  const body = (await res.json()) as {
    items?: {
      id: string;
      summary?: string;
      start?: { dateTime?: string; date?: string };
      end?: { dateTime?: string; date?: string };
      transparency?: string;
      status?: string;
      extendedProperties?: { private?: Record<string, string> };
    }[];
  };
  return (body.items ?? [])
    .filter((e) => e.status !== 'cancelled' && (e.start?.dateTime || e.start?.date))
    .map((e) => {
      const allDay = !e.start?.dateTime;
      // All-day dates are calendar days; read them as local midnight.
      const at = (d?: { dateTime?: string; date?: string }) =>
        d?.dateTime ? Date.parse(d.dateTime) : d?.date ? new Date(`${d.date}T00:00:00`).getTime() : 0;
      return {
        id: e.id,
        title: e.summary || '(busy)',
        start: at(e.start),
        end: at(e.end),
        allDay,
        tandemTaskId: e.extendedProperties?.private?.tandemTaskId,
        free: e.transparency === 'transparent',
      };
    });
}

export interface EventInput {
  taskId: string;
  title: string;
  notes?: string | null;
  start: number;
  end: number;
  existingEventId?: string | null;
}

/** Creates or moves the calendar event for a task. Returns the event id. */
export async function upsertEvent(token: string, e: EventInput): Promise<string> {
  const body = JSON.stringify({
    summary: `✓ ${e.title}`,
    description: e.notes ?? undefined,
    start: { dateTime: new Date(e.start).toISOString() },
    end: { dateTime: new Date(e.end).toISOString() },
    extendedProperties: { private: { tandemTaskId: e.taskId } },
    reminders: { useDefault: false },
  });
  if (e.existingEventId) {
    const res = await gfetch(token, `/calendars/primary/events/${encodeURIComponent(e.existingEventId)}`, {
      method: 'PATCH',
      body,
    });
    if (res.ok) return ((await res.json()) as { id: string }).id;
  }
  const res = await gfetch(token, '/calendars/primary/events', { method: 'POST', body });
  return ((await res.json()) as { id: string }).id;
}

export async function deleteEvent(token: string, eventId: string): Promise<void> {
  await gfetch(token, `/calendars/primary/events/${encodeURIComponent(eventId)}`, { method: 'DELETE' });
}
