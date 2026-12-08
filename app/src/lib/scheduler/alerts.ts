let audio: AudioContext | null = null;
let pulse: number | null = null;
let sounding = false;
let wake: WakeLockSentinel | null = null;
let touched = false;

type AudioWindow = Window & { webkitAudioContext?: typeof AudioContext };

export function markGesture() {
  touched = true;
}

export function unlockAudio() {
  if (typeof window === "undefined") return;
  const Ctx = window.AudioContext ?? (window as AudioWindow).webkitAudioContext;
  if (!Ctx) return;
  if (!audio) audio = new Ctx();
  if (audio.state === "suspended") void audio.resume();
}

export function isSounding(): boolean {
  return sounding && audio?.state === "running";
}

function chime() {
  if (!sounding || !audio) return;
  if (audio.state === "suspended") {
    void audio.resume();
    return;
  }
  const now = audio.currentTime;
  const tone = (frequency: number, at: number, duration: number, gainValue: number) => {
    const osc = audio!.createOscillator();
    const gain = audio!.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(frequency, at);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(gainValue, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    osc.connect(gain);
    gain.connect(audio!.destination);
    osc.start(at);
    osc.stop(at + duration + 0.02);
  };
  tone(740, now, 0.18, 0.2);
  tone(988, now + 0.16, 0.22, 0.16);
  try {
    if (touched) navigator.vibrate?.([160, 70, 160, 600]);
  } catch {
    /* vibration is optional */
  }
}

export function startSound() {
  unlockAudio();
  if (sounding) {
    if (audio?.state === "suspended") void audio.resume();
    return;
  }
  sounding = true;
  chime();
  pulse = window.setInterval(chime, 1300);
}

export function stopSound() {
  sounding = false;
  if (pulse != null) {
    window.clearInterval(pulse);
    pulse = null;
  }
  try {
    if (touched) navigator.vibrate?.(0);
  } catch {
    /* ignore */
  }
}

export async function holdWake() {
  try {
    if (!("wakeLock" in navigator) || wake) return;
    wake = await navigator.wakeLock.request("screen");
  } catch {
    wake = null;
  }
}

export async function releaseWake() {
  try {
    await wake?.release();
  } catch {
    /* ignore */
  }
  wake = null;
}

export async function clearBuzz() {
  stopSound();
  await releaseWake();
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const notes = (await reg?.getNotifications({ tag: "mess-due" })) ?? [];
    for (const note of notes) note.close();
  } catch {
    /* the page alarm is already quiet */
  }
}

import { requestNativeNotifyPermission, isNative } from "@/native";

export function notifyPermission(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission;
}

export async function requestNotifyPermission(): Promise<NotificationPermission | "unsupported"> {
  const native = await requestNativeNotifyPermission();
  if (native) return native;
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function ensureSw(): Promise<ServiceWorkerRegistration | null> {
  if (isNative()) return null;
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  try {
    return await navigator.serviceWorker.register("./sw.js");
  } catch {
    return null;
  }
}

export async function buzz(title: string, body: string) {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;
  const options = {
    body,
    tag: "mess-due",
    renotify: true,
    requireInteraction: true,
    silent: false,
    data: { appUrl: "/" },
  } as NotificationOptions;
  try {
    const reg = await ensureSw();
    if (reg) {
      await reg.showNotification(title, options);
      return;
    }
  } catch {
    /* fall through to a page notification */
  }
  try {
    new Notification(title, options);
  } catch {
    /* the in-app alarm still rings */
  }
}
