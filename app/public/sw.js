/* Pingline alarm worker. No fetch cache — notifications only. */
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = all.find((client) => "focus" in client);
      if (open) {
        await open.focus();
        open.postMessage({ type: "focus-alarm" });
        return;
      }
      await self.clients.openWindow("/");
    })(),
  );
});
