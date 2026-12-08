import {
  type Acted,
  type Channel,
  type Contact,
  type RepeatKind,
  type Schedule,
  type SendChannel,
  normalizePhone,
} from "@/lib/scheduler/model";

const KEY = "mess.v1";
const LEGACY_KEY = "pingline.v1";

export type SavedState = {
  contacts: Contact[];
  schedules: Schedule[];
};

const EMPTY: SavedState = { contacts: [], schedules: [] };

function isChannel(value: unknown): value is Channel {
  return value === "whatsapp" || value === "sms" || value === "both";
}

function isRepeat(value: unknown): value is RepeatKind {
  return value === "once" || value === "daily" || value === "weekly";
}

function isSendChannel(value: unknown): value is SendChannel {
  return value === "whatsapp" || value === "sms";
}

function sanitizeSchedule(value: unknown, contactIds: Set<string>): Schedule | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== "string" || !item.id) return null;
  if (typeof item.message !== "string") return null;
  if (!isChannel(item.channel) || !isRepeat(item.repeat)) return null;
  const ids = Array.isArray(item.contactIds)
    ? item.contactIds.filter((id): id is string => typeof id === "string" && contactIds.has(id))
    : [];
  const weekdays = Array.isArray(item.weekdays)
    ? [...new Set(item.weekdays.filter((day): day is number => typeof day === "number" && day >= 0 && day <= 6))].sort(
        (a, b) => a - b,
      )
    : [];
  const minuteOfDay = typeof item.minuteOfDay === "number" && item.minuteOfDay >= 0 && item.minuteOfDay < 24 * 60
    ? Math.floor(item.minuteOfDay)
    : 0;
  const nextAt = typeof item.nextAt === "number" && Number.isFinite(item.nextAt) ? item.nextAt : Date.now();
  const acted: Acted[] = [];
  if (Array.isArray(item.acted)) {
    for (const entry of item.acted) {
      if (!entry || typeof entry !== "object") continue;
      const row = entry as Record<string, unknown>;
      if (typeof row.contactId !== "string" || !ids.includes(row.contactId)) continue;
      if (!isSendChannel(row.channel)) continue;
      if (item.channel !== "both" && row.channel !== item.channel) continue;
      if (!acted.some((existing) => existing.contactId === row.contactId && existing.channel === row.channel)) {
        acted.push({ contactId: row.contactId, channel: row.channel });
      }
    }
  }
  const status = item.status === "sent" ? "sent" : "active";
  const enabled = Boolean(item.enabled) && status === "active" && ids.length > 0;
  const pendingSince =
    enabled && typeof item.pendingSince === "number" && Number.isFinite(item.pendingSince) ? item.pendingSince : null;
  return {
    id: item.id,
    title: typeof item.title === "string" ? item.title.slice(0, 60) : "",
    message: item.message.slice(0, 1000),
    contactIds: ids,
    channel: item.channel,
    repeat: item.repeat,
    weekdays: item.repeat === "weekly" ? weekdays : [],
    minuteOfDay,
    nextAt,
    enabled,
    pendingSince: pendingSince && item.message.trim() ? pendingSince : null,
    acted: pendingSince ? acted : [],
    status,
    sentAt: typeof item.sentAt === "number" ? item.sentAt : null,
    createdAt: typeof item.createdAt === "number" ? item.createdAt : nextAt,
  };
}

export function sanitizeState(value: unknown): SavedState {
  if (!value || typeof value !== "object") return EMPTY;
  const record = value as { contacts?: unknown; schedules?: unknown };
  const contacts: Contact[] = [];
  if (Array.isArray(record.contacts)) {
    for (const entry of record.contacts) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as Record<string, unknown>;
      if (typeof item.id !== "string" || !item.id) continue;
      const phone = typeof item.phone === "string" ? normalizePhone(item.phone) : null;
      if (!phone) continue;
      if (contacts.some((contact) => contact.id === item.id || contact.phone === phone)) continue;
      const rawName = typeof item.name === "string" ? item.name.trim().slice(0, 80) : "";
      contacts.push({ id: item.id, name: rawName || phone, phone });
    }
  }
  const known = new Set(contacts.map((contact) => contact.id));
  const schedules: Schedule[] = [];
  if (Array.isArray(record.schedules)) {
    for (const entry of record.schedules) {
      const schedule = sanitizeSchedule(entry, known);
      if (schedule) schedules.push(schedule);
    }
  }
  return { contacts, schedules };
}

export function loadState(): SavedState {
  if (typeof localStorage === "undefined") return EMPTY;
  try {
    const raw = localStorage.getItem(KEY) ?? localStorage.getItem(LEGACY_KEY);
    if (!raw) return EMPTY;
    return sanitizeState(JSON.parse(raw) as unknown);
  } catch {
    return EMPTY;
  }
}

export function saveState(state: SavedState) {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(KEY, JSON.stringify(state));
}
