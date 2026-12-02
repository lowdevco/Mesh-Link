import { useEffect } from "react";

// Keep the screen on while `active`: a sleeping phone suspends the tab and kills the WebRTC transfer.
// The browser drops the lock whenever the page is hidden, so re-take it when the page comes back.
export function useWakeLock(active) {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let lock = null;
    const take = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock.request("screen").then((l) => (lock = l), () => {});
    };
    take();
    document.addEventListener("visibilitychange", take);
    return () => {
      document.removeEventListener("visibilitychange", take);
      lock?.release().catch(() => {});
    };
  }, [active]);
}
