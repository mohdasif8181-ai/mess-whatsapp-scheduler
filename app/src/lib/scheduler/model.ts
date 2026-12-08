export type Channel = "whatsapp" | "sms" | "both";
export type RepeatKind = "once" | "daily" | "weekly";
export type SendChannel = "whatsapp" | "sms";

export type Contact = {
  id: string;
  name: string;
  phone: string;
};

export type Acted = {
  contactId: string;
  channel: SendChannel;
};

export type Schedule = {
  id: string;
  title: string;
  message: string;
  contactIds: string[];
  channel: Channel;
  repeat: RepeatKind;
  /** 0 = Sunday … 6 = Saturday */
  weekdays: number[];
  minuteOfDay: number;
  nextAt: number;
  enabled: boolean;
  pendingSince: number | null;
  acted: Acted[];
  status: "active" | "sent";
  sentAt: number | null;
  createdAt: number;
};

export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const DAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"] as const;

export function uid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(16).slice(2)}`;
}

export function digitsOnly(phone: string): string {
  return phone.replace(/\D/g, "");
}

/** E.164-ish. Country code required, 8–15 digits. Always stored with a leading +. */
export function normalizePhone(input: string): string | null {
  const digits = digitsOnly(input);
  if (digits.length < 8 || digits.length > 15) return null;
  return `+${digits}`;
}

export function channelsFor(channel: Channel): SendChannel[] {
  if (channel === "both") return ["whatsapp", "sms"];
  return [channel];
}

export function requiredActions(schedule: Pick<Schedule, "channel" | "contactIds">): Acted[] {
  const channels = channelsFor(schedule.channel);
  return schedule.contactIds.flatMap((contactId) => channels.map((channel) => ({ contactId, channel })));
}

export function isActed(schedule: Pick<Schedule, "acted">, action: Acted): boolean {
  return schedule.acted.some((item) => item.contactId === action.contactId && item.channel === action.channel);
}

export function isComplete(schedule: Pick<Schedule, "channel" | "contactIds" | "acted">): boolean {
  const need = requiredActions(schedule);
  return need.length > 0 && need.every((action) => isActed(schedule, action));
}

export function minuteOfDayFrom(ms: number): number {
  const date = new Date(ms);
  return date.getHours() * 60 + date.getMinutes();
}

export function toLocalInput(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromLocalInput(value: string): number | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

export function defaultWhenValue(from = Date.now()): string {
  const date = new Date(from + 60 * 60 * 1000);
  date.setMinutes(Math.ceil(date.getMinutes() / 5) * 5, 0, 0);
  return toLocalInput(date.getTime());
}

/** Next cadence slot strictly after `after`. Once-schedules return null. */
export function nextSlot(
  schedule: Pick<Schedule, "repeat" | "weekdays" | "minuteOfDay">,
  after: number,
): number | null {
  if (schedule.repeat === "once") return null;
  const start = new Date(after);
  const hours = Math.floor(schedule.minuteOfDay / 60);
  const minutes = schedule.minuteOfDay % 60;
  const days = schedule.weekdays;
  for (let offset = 0; offset < 370; offset += 1) {
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset, hours, minutes, 0, 0);
    if (day.getTime() <= after) continue;
    if (schedule.repeat === "daily") return day.getTime();
    if (days.includes(day.getDay())) return day.getTime();
  }
  return null;
}

export function promote(schedules: Schedule[], now: number): Schedule[] {
  let changed = false;
  const next = schedules.map((schedule) => {
    if (schedule.status !== "active" || !schedule.enabled || schedule.pendingSince) return schedule;
    if (!schedule.message.trim() || schedule.contactIds.length === 0) return schedule;
    if (schedule.nextAt > now) return schedule;
    changed = true;
    return { ...schedule, pendingSince: now, acted: [] };
  });
  return changed ? next : schedules;
}

export function pickAlarm(schedules: Schedule[]): Schedule | null {
  let chosen: Schedule | null = null;
  for (const schedule of schedules) {
    if (schedule.status !== "active" || !schedule.enabled || !schedule.pendingSince) continue;
    if (!chosen || schedule.pendingSince < (chosen.pendingSince ?? 0)) chosen = schedule;
  }
  return chosen;
}

export function whatsappHref(phone: string, message: string): string {
  return `https://wa.me/${digitsOnly(phone)}?text=${encodeURIComponent(message)}`;
}

export function smsHref(phone: string, message: string): string {
  const normalized = normalizePhone(phone) ?? phone;
  // ?&body= is the form that fills the text on both iOS and Android.
  return `sms:${normalized}?&body=${encodeURIComponent(message)}`;
}

export function scheduleLabel(schedule: Pick<Schedule, "message">): string {
  const line = schedule.message.trim().split("\n")[0] ?? "";
  return line || "Untitled";
}

export function repeatLabel(schedule: Pick<Schedule, "repeat" | "weekdays">): string {
  if (schedule.repeat === "once") return "Once";
  if (schedule.repeat === "daily") return "Daily";
  const names = schedule.weekdays.map((day) => DAY_NAMES[day]?.slice(0, 3) ?? "").filter(Boolean);
  return names.length ? `Weekly · ${names.join(" ")}` : "Weekly";
}

export function channelLabel(channel: Channel): string {
  if (channel === "whatsapp") return "WhatsApp";
  if (channel === "sms") return "Messages";
  return "WhatsApp + Messages";
}

export function formatStamp(ms: number): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(ms);
}

export function formatClock(ms: number): string {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(ms);
}

export function formatDateLine(ms: number): string {
  return new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(ms);
}

export function formatDelta(ms: number, now: number): string {
  const delta = ms - now;
  if (delta <= 0) return "Due now";
  const totalMinutes = Math.round(delta / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor(totalMinutes / 60);
  if (days > 0) return `in ${days}d ${hours % 24}h`;
  if (hours > 0) return `in ${hours}h ${totalMinutes % 60}m`;
  if (totalMinutes > 0) return `in ${totalMinutes}m`;
  return "in under a minute";
}
