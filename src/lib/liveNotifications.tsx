import { useEffect, useState } from "react";
import { BellRing } from "lucide-react";
import { toast } from "sonner";
import { useTimetableStore } from "@/store/timetableStore";
import { notificationsForUser } from "@/lib/notifications";
import type { Notification } from "@/types";

/**
 * Live notifications.
 * When a notification arrives from ANOTHER tab, device or the server (not from the user's own action):
 *   • in-app toast  • phone vibration  • system notification in the phone's notification tray
 *
 * Note: system notifications while the app is fully closed need a push server (Web Push).
 * The service worker already handles `push` events for when one is connected.
 */
const STORE_KEY = "smart-timetable-store";
const remote = { active: false };

/** Wrap updates that come from elsewhere (other tab / server sync) so they trigger alerts. */
export async function runRemoteUpdate(fn: () => void | Promise<unknown>) {
  remote.active = true;
  try { await fn(); } finally { remote.active = false; }
}

const canNotify = () => typeof window !== "undefined" && "Notification" in window;

async function showSystemNotification(n: Notification) {
  if (!canNotify() || window.Notification.permission !== "granted") return;
  const options: NotificationOptions & { vibrate?: number[] } = {
    body: n.message,
    icon: "/icon-192.png",
    badge: "/favicon.png",
    tag: n.id,
    vibrate: [200, 100, 200],
    data: { url: "/" },
  };
  try {
    const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
    if (reg) await reg.showNotification(n.title, options);
    else new window.Notification(n.title, options);
  } catch {
    // Some browsers (e.g. Android without a service worker) refuse `new Notification` — the toast still shows.
  }
}

function alertUser(n: Notification) {
  toast(n.title, { description: n.message, duration: 8000 });
  try { navigator.vibrate?.([200, 100, 200]); } catch { /* not supported (iPhone / desktop) */ }
  void showSystemNotification(n);
}

/** Mount once (in App). Watches the store and alerts on new notifications for the signed-in user. */
export function LiveNotifications() {
  useEffect(() => {
    // Other tabs on this device: reload the shared store when it changes.
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORE_KEY) void runRemoteUpdate(() => useTimetableStore.persist.rehydrate());
    };
    window.addEventListener("storage", onStorage);

    let seen = new Set(notificationsForUser(useTimetableStore.getState().notifications, useTimetableStore.getState().currentUser).map(n => n.id));
    let lastUser = useTimetableStore.getState().currentUser?.id;
    const unsubscribe = useTimetableStore.subscribe((state, prev) => {
      if (state.currentUser?.id !== lastUser) {
        // Logged in as someone else: don't alert old notifications.
        lastUser = state.currentUser?.id;
        seen = new Set(notificationsForUser(state.notifications, state.currentUser).map(n => n.id));
        return;
      }
      if (state.notifications === prev.notifications || !state.currentUser) return;
      const visible = notificationsForUser(state.notifications, state.currentUser);
      const fresh = visible.filter(n => !seen.has(n.id) && !n.isRead);
      visible.forEach(n => seen.add(n.id));
      if (remote.active) fresh.slice(0, 3).forEach(alertUser);
    });
    return () => { window.removeEventListener("storage", onStorage); unsubscribe(); };
  }, []);
  return null;
}

/** "Turn on notifications" button — browsers only allow asking after a tap. Hidden once decided. */
export function NotificationPermissionButton({ className }: { className?: string }) {
  const [perm, setPerm] = useState<NotificationPermission | "unsupported">(canNotify() ? window.Notification.permission : "unsupported");
  if (perm !== "default") return null;
  return (
    <button
      type="button"
      className={className ?? "inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium hover:bg-muted"}
      onClick={async () => {
        const result = await window.Notification.requestPermission();
        setPerm(result);
        if (result === "granted") {
          try { navigator.vibrate?.(120); } catch { /* ignore */ }
          void showSystemNotification({ id: "welcome", type: "system", title: "Notifications are on", message: "You'll get timetable changes and leave updates here.", forRole: "all", isRead: false, createdAt: new Date().toISOString() });
        }
      }}
      title="Get timetable and leave updates as phone notifications"
    >
      <BellRing className="h-4 w-4 text-primary" />
      <span>Turn on notifications</span>
    </button>
  );
}
