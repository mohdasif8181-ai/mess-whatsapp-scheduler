import { Capacitor, registerPlugin } from "@capacitor/core";
import { LocalNotifications, type LocalNotificationSchema } from "@capacitor/local-notifications";
import { nextSlot, scheduleLabel, type Schedule } from "@/lib/scheduler/model";

const OpenExternal = registerPlugin<{ open: (options: { url: string }) => Promise<void> }>("OpenExternal");

export function isNative(): boolean {
  return Capacitor.isNativePlatform();
}

export async function openExternal(url: string): Promise<void> {
  if (isNative()) {
    try {
      await OpenExternal.open({ url });
      return;
    } catch {
      /* fall through */
    }
  }
  window.location.href = url;
}

export async function nativeNotifyStatus(): Promise<NotificationPermission | "unsupported" | null> {
  if (!isNative()) return null;
  try {
    const status = await LocalNotifications.checkPermissions();
    if (status.display === "granted") return "granted";
    if (status.display === "denied") return "denied";
    return "denied";
  } catch {
    return "unsupported";
  }
}

export async function requestNativeNotifyPermission(): Promise<NotificationPermission | "unsupported" | null> {
  if (!isNative()) return null;
  try {
    const status = await LocalNotifications.requestPermissions();
    try {
      const exact = LocalNotifications as unknown as {
        changeExactNotificationSetting?: () => Promise<unknown>;
        checkExactNotificationSetting?: () => Promise<{ exact_alarm?: string; display?: string }>;
      };
      const current = await exact.checkExactNotificationSetting?.();
      const flag = current?.exact_alarm ?? (current as { display?: string } | undefined)?.display;
      if (flag && flag !== "granted") {
        await exact.changeExactNotificationSetting?.();
      }
    } catch {
      /* exact-alarm prompt is optional */
    }
    if (status.display === "granted") return "granted";
    if (status.display === "denied") return "denied";
    return "denied";
  } catch {
    return "unsupported";
  }
}

function notifId(key: string): number {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 2147483646) + 1;
}

function upcomingTimes(schedule: Schedule, now: number): number[] {
  const times: number[] = [];
  if (schedule.status !== "active" || !schedule.enabled) return times;
  if (!schedule.message.trim() || schedule.contactIds.length === 0) return times;
  if (schedule.pendingSince) {
    times.push(now + 2500);
    return times;
  }
  if (schedule.nextAt > now) times.push(schedule.nextAt);
  if (schedule.repeat === "once") return times;
  let cursor = Math.max(schedule.nextAt, now);
  for (let i = 0; i < 10; i += 1) {
    const next = nextSlot(schedule, cursor);
    if (next == null) break;
    times.push(next);
    cursor = next;
  }
  return times;
}

export async function syncNativeNotifications(schedules: Schedule[]): Promise<void> {
  if (!isNative()) return;
  try {
    const perm = await LocalNotifications.checkPermissions();
    if (perm.display !== "granted") return;
    const pending = await LocalNotifications.getPending();
    if (pending.notifications.length) {
      await LocalNotifications.cancel({
        notifications: pending.notifications.map((item) => ({ id: item.id })),
      });
    }
    const now = Date.now();
    const notifications: LocalNotificationSchema[] = [];
    const used = new Set<number>();
    for (const schedule of schedules) {
      for (const at of upcomingTimes(schedule, now)) {
        const id = notifId(`${schedule.id}#${at}`);
        if (used.has(id)) continue;
        used.add(id);
        const when = new Date(Math.max(at, now + 2000));
        notifications.push({
          id,
          title: "Send now · Mess",
          body: `${scheduleLabel(schedule)}. Open the chat — the message is already typed. Mess cannot press Send.`,
          largeBody: schedule.message.slice(0, 400),
          schedule: { at: when, allowWhileIdle: true },
          extra: { scheduleId: schedule.id },
          autoCancel: true,
        });
        if (notifications.length >= 40) break;
      }
      if (notifications.length >= 40) break;
    }
    if (notifications.length) {
      await LocalNotifications.schedule({ notifications });
    }
  } catch (err) {
    console.warn("Could not schedule notifications", err);
  }
}

export async function initNative(): Promise<void> {
  if (!isNative()) return;
  try {
    document.documentElement.classList.add("native");
    await LocalNotifications.addListener("localNotificationActionPerformed", () => {
      /* Opening the app is enough — due schedules show the send sheet. */
    });
  } catch {
    /* listeners are optional at startup */
  }
}
