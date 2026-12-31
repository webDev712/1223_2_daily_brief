self.addEventListener("push", event => {
    if (!event.data) return;
    const { title, body, url, tag } = event.data.json();
    const options = {
        body,
        icon: "/brief_2.svg",
        data: { url }
    };
    if (tag) {
        options.tag = tag;
        options.renotify = true;
    }
    event.waitUntil(self.registration.showNotification(title || "Daily Brief", options));
});

self.addEventListener("notificationclick", event => {
    event.notification.close();
    const url = new URL(event.notification.data?.url || "/daily-brief", self.location.origin);
    if (url.origin !== self.location.origin) return;
    event.waitUntil((async () => {
        const windows = await self.clients.matchAll({ type: "window" });
        const existing = windows.find(client => client.url === url.href);
        if (existing) return existing.focus();
        return self.clients.openWindow(url.href);
    })());
});
