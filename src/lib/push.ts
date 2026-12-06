import { useCallback, useEffect, useState } from 'react';
import { client } from './data';

/** Public VAPID key. Must match VAPID_PUBLIC_KEY in amplify/functions/notify/resource.ts (a test checks). */
export const VAPID_PUBLIC_KEY =
  'BENTQ2RYnSux3wjeXA-nxZld_ksXZMrkEQ83_5NZ1d6BVNbipIJ5GjRNb83WX1Q4ehhQZTNRjHvS1nWUlzMkrP8';

export type PushStatus =
  | 'unsupported' // browser has no Web Push
  | 'needs-install' // iPhone/iPad: only works from the Home Screen app
  | 'blocked' // permission denied
  | 'off'
  | 'on';

export function isIos(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function isStandalone(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function supported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  // Don't hang forever if no service worker is registered (e.g. local dev).
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((r) => setTimeout(() => r(null), 4000)),
  ]);
}

export async function getPushStatus(): Promise<PushStatus> {
  if (isIos() && !isStandalone()) return 'needs-install';
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  if (Notification.permission !== 'granted') return 'off';
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  return sub ? 'on' : 'off';
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function deviceLabel(): string {
  const ua = navigator.userAgent;
  const device = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Browser';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return browser ? `${device} · ${browser}` : device;
}

/** Saves this browser's subscription so the backend can reach it. Safe to call repeatedly. */
async function saveDevice(sub: PushSubscription, email: string): Promise<void> {
  const json = sub.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!json.endpoint || !p256dh || !auth) throw new Error('The browser returned an incomplete subscription.');
  const { data: existing } = await client.models.PushDevice.listPushDeviceByEndpoint({ endpoint: json.endpoint });
  const fields = { endpoint: json.endpoint, p256dh, auth, email, label: deviceLabel() };
  const { errors } = existing[0]
    ? await client.models.PushDevice.update({ id: existing[0].id, ...fields })
    : await client.models.PushDevice.create(fields);
  if (errors?.length) throw new Error(errors[0].message);
}

export async function enablePush(email: string): Promise<PushStatus> {
  if (isIos() && !isStandalone()) return 'needs-install';
  if (!supported()) return 'unsupported';
  const permission = await Notification.requestPermission();
  if (permission === 'denied') return 'blocked';
  if (permission !== 'granted') return 'off';
  const reg = await registration();
  if (!reg) throw new Error('The app is still installing its offline support. Reload and try again.');
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) }));
  await saveDevice(sub, email);
  return 'on';
}

/** Turns notifications off for this browser (also used on sign-out, so the next person doesn't get yours). */
export async function disablePush(): Promise<void> {
  if (!supported()) return;
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  try {
    const { data } = await client.models.PushDevice.listPushDeviceByEndpoint({ endpoint: sub.endpoint });
    await Promise.all(data.map((d) => client.models.PushDevice.delete({ id: d.id })));
  } finally {
    await sub.unsubscribe();
  }
}

/** Shows a notification locally, to check how they look on this device. */
export async function testNotification(): Promise<void> {
  const reg = await registration();
  if (!reg) throw new Error('No service worker yet. Reload and try again.');
  await reg.showNotification('Tandem', { body: 'Notifications are working on this device.', icon: '/pwa-192.png', tag: 'test' });
}

export function usePush(email: string) {
  const [status, setStatus] = useState<PushStatus | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void (async () => {
      const s = await getPushStatus();
      if (!live) return;
      setStatus(s);
      // Re-save on each launch: browsers occasionally rotate subscriptions.
      if (s === 'on' && email) {
        const sub = await (await registration())?.pushManager.getSubscription();
        if (sub) await saveDevice(sub, email).catch((e) => console.warn('push resync failed', e));
      }
    })();
    return () => {
      live = false;
    };
  }, [email]);

  const run = useCallback(async (fn: () => Promise<PushStatus>) => {
    setBusy(true);
    try {
      setStatus(await fn());
    } finally {
      setBusy(false);
    }
  }, []);

  return {
    status,
    busy,
    enable: () => run(() => enablePush(email)),
    disable: () =>
      run(async () => {
        await disablePush();
        return getPushStatus();
      }),
  };
}
