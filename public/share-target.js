// Imported into the generated service worker (vite.config.mjs → workbox.importScripts).
// The OS share sheet POSTs files to /share-target. Stash them in a local cache (they never leave the
// device) and open /send, which picks them up, queues them and deletes the cache.
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "POST" || url.pathname !== "/share-target") return;

  event.respondWith(
    (async () => {
      try {
        const files = (await event.request.formData()).getAll("files").filter((f) => f instanceof File);
        await caches.delete("meshlink-share");
        const cache = await caches.open("meshlink-share");
        await Promise.all(
          files.map((f, i) =>
            cache.put(
              `/__shared/${i}`,
              new Response(f, {
                headers: { "content-type": f.type || "application/octet-stream", "x-name": encodeURIComponent(f.name) },
              })
            )
          )
        );
      } catch {
        // Fall through: /send opens with an empty queue rather than an error page.
      }
      return Response.redirect("/send?shared=1", 303);
    })()
  );
});
