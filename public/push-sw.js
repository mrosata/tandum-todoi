/* Push handling, loaded into the generated service worker via workbox importScripts. */

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Tandem', {
      body: data.body || '',
      icon: '/pwa-192.png',
      tag: data.tag,
      // A newer comment on the same task replaces the old notification but still alerts.
      renotify: !!data.tag,
      data: { url: data.url || '/', taskId: data.taskId, spaceId: data.spaceId },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { url = '/', taskId, spaceId } = event.notification.data || {};
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const w of windows) {
        if (new URL(w.url).origin === self.location.origin) {
          await w.focus();
          w.postMessage({ type: 'open-task', taskId, spaceId });
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
