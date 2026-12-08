import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Bell,
  BellRing,
  Check,
  MessageCircle,
  MessageSquare,
  Moon,
  Pencil,
  SquarePen,
  Sun,
  Timer,
  Trash2,
} from "lucide-react";
import { cn } from "@/lib/cn";
import {
  buzz,
  clearBuzz,
  ensureSw,
  holdWake,
  isSounding,
  markGesture,
  notifyPermission,
  requestNotifyPermission,
  startSound,
  unlockAudio,
} from "@/lib/scheduler/alerts";
import {
  DAY_LETTERS,
  DAY_NAMES,
  type Acted,
  type Channel,
  type Contact,
  type RepeatKind,
  type Schedule,
  channelLabel,
  defaultWhenValue,
  formatClock,
  formatDateLine,
  formatDelta,
  formatStamp,
  fromLocalInput,
  isActed,
  isComplete,
  minuteOfDayFrom,
  nextSlot,
  normalizePhone,
  pickAlarm,
  promote,
  repeatLabel,
  requiredActions,
  scheduleLabel,
  smsHref,
  toLocalInput,
  uid,
  whatsappHref,
} from "@/lib/scheduler/model";
import { loadState, saveState, type SavedState } from "@/lib/scheduler/storage";
import { rowsFromFile, contactsFromRows } from "@/lib/scheduler/import-contacts";
import { nativeNotifyStatus, openExternal, syncNativeNotifications } from "@/native";

type Tab = "compose" | "queue";
type Perm = NotificationPermission | "unsupported" | "unknown";
type Theme = "light" | "dark";

type Draft = {
  id: string | null;
  title: string;
  message: string;
  contactIds: string[];
  channel: Channel;
  repeat: RepeatKind;
  weekdays: number[];
  when: string;
};

const DRILL_ID = "drill";
const DRILL_CONTACT: Contact = { id: "drill-contact", name: "Preview", phone: "" };

const fieldClass =
  "w-full rounded-lg border border-border bg-bg px-3 py-3 text-base text-fg outline-none placeholder:text-muted focus-visible:border-primary";

function blankDraft(): Draft {
  return {
    id: null,
    title: "",
    message: "",
    contactIds: [],
    channel: "whatsapp",
    repeat: "once",
    weekdays: [],
    when: "",
  };
}

function makeDrill(): Schedule {
  const now = Date.now();
  return {
    id: DRILL_ID,
    title: "Alarm preview",
    message: "Preview only. No chat is opened and nothing is sent.",
    contactIds: [DRILL_CONTACT.id],
    channel: "both",
    repeat: "once",
    weekdays: [],
    minuteOfDay: minuteOfDayFrom(now),
    nextAt: now,
    enabled: true,
    pendingSince: now,
    acted: [],
    status: "active",
    sentAt: null,
    createdAt: now,
  };
}

function settle(item: Schedule, clock: number): Schedule {
  if (item.repeat === "once") {
    return { ...item, pendingSince: null, acted: [], enabled: false, status: "sent", sentAt: clock };
  }
  const upcoming = nextSlot(item, clock);
  if (upcoming == null) {
    return { ...item, pendingSince: null, acted: [], enabled: false, status: "sent", sentAt: clock };
  }
  return { ...item, pendingSince: null, acted: [], enabled: true, status: "active", nextAt: upcoming };
}

function peopleFor(schedule: Schedule, contacts: Contact[]): Contact[] {
  return schedule.contactIds
    .map((id) => contacts.find((contact) => contact.id === id) ?? (id === DRILL_CONTACT.id ? DRILL_CONTACT : undefined))
    .filter((contact): contact is Contact => Boolean(contact));
}

export function PinglineApp() {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [ready, setReady] = useState(false);
  const [now, setNow] = useState<number | null>(null);
  const [theme, setTheme] = useState<Theme>("light");
  const [perm, setPerm] = useState<Perm>("unknown");
  const [tab, setTab] = useState<Tab>("compose");
  const [draft, setDraft] = useState<Draft>(blankDraft);
  const [formError, setFormError] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactError, setContactError] = useState("");
  const [importNote, setImportNote] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [drill, setDrill] = useState<Schedule | null>(null);
  const [soundOn, setSoundOn] = useState(false);
  const snapshot = useRef<SavedState>({ contacts: [], schedules: [] });
  const lastBuzz = useRef(0);
  const alarmRef = useRef<Schedule | null>(null);
  snapshot.current = { contacts, schedules };

  const realAlarm = pickAlarm(schedules);
  const alarm = realAlarm ?? drill;
  alarmRef.current = alarm;
  const pendingCount = schedules.filter((item) => item.enabled && item.pendingSince && item.status === "active").length;

  useEffect(() => {
    const loaded = loadState();
    const clock = Date.now();
    const queued = promote(loaded.schedules, clock);
    snapshot.current = { contacts: loaded.contacts, schedules: queued };
    setContacts(loaded.contacts);
    setSchedules(queued);
    setNow(clock);
    setDraft((current) => (current.when ? current : { ...current, when: defaultWhenValue(clock) }));
    setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
    setPerm(notifyPermission());
    setReady(true);
    void ensureSw();
    void nativeNotifyStatus().then((status) => {
      if (status) setPerm(status);
    });
    if (queued !== loaded.schedules) saveState(snapshot.current);
    void syncNativeNotifications(queued);
  }, []);

  useEffect(() => {
    const unlock = () => {
      markGesture();
      unlockAudio();
    };
    window.addEventListener("pointerdown", unlock);
    return () => window.removeEventListener("pointerdown", unlock);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const id = window.setInterval(() => {
      const clock = Date.now();
      setNow(clock);
      setSchedules((prev) => {
        const next = promote(prev, clock);
        if (next === prev) return prev;
        const saved = { contacts: snapshot.current.contacts, schedules: next };
        snapshot.current = saved;
        saveState(saved);
        void syncNativeNotifications(next);
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [ready]);

  useEffect(() => {
    document.title = alarm ? "Send now · Mess" : "Mess";
  }, [alarm]);

  useEffect(() => {
    if (realAlarm && drill) setDrill(null);
  }, [realAlarm, drill]);

  useEffect(() => {
    if (!alarm?.id) {
      void clearBuzz();
      setSoundOn(false);
      return;
    }
    const ping = (force: boolean) => {
      const current = alarmRef.current;
      if (!current) return;
      startSound();
      void holdWake();
      setSoundOn(isSounding());
      const clock = Date.now();
      if (!force && clock - lastBuzz.current < 14000) return;
      lastBuzz.current = clock;
      const waiting = snapshot.current.schedules.filter((item) => item.pendingSince && item.id !== current.id).length;
      const extra = waiting > 0 ? ` ${waiting} more waiting.` : "";
      void buzz("Send now · Mess", `${scheduleLabel(current)}. The alarm stops once the chat is opened.${extra}`);
    };
    ping(true);
    const onVis = () => {
      if (document.visibilityState === "visible") ping(true);
    };
    document.addEventListener("visibilitychange", onVis);
    const id = window.setInterval(() => ping(false), 15000);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
      document.body.style.overflow = prevOverflow;
      void clearBuzz();
    };
  }, [alarm?.id, alarm?.pendingSince]);

  useEffect(() => {
    if (!alarm?.id) return;
    const id = window.setInterval(() => setSoundOn(isSounding()), 500);
    return () => window.clearInterval(id);
  }, [alarm?.id, alarm?.pendingSince]);

  function commit(nextContacts: Contact[], nextSchedules: Schedule[]) {
    const saved = { contacts: nextContacts, schedules: nextSchedules };
    snapshot.current = saved;
    saveState(saved);
    setContacts(nextContacts);
    setSchedules(nextSchedules);
    void syncNativeNotifications(nextSchedules);
  }

  function applyTheme(next: Theme) {
    document.documentElement.dataset.theme = next;
    localStorage.setItem("mess-theme", next);
    setTheme(next);
  }

  async function armAlerts() {
    unlockAudio();
    const next = await requestNotifyPermission();
    setPerm(next);
    await ensureSw();
  }

  function addNumber() {
    const phone = normalizePhone(contactPhone);
    if (!phone) {
      setContactError("Use a country code and 8–15 digits. Example: +1 202 555 0100.");
      return;
    }
    const existing = contacts.find((contact) => contact.phone === phone);
    if (existing) {
      setDraft((current) =>
        current.contactIds.includes(existing.id) ? current : { ...current, contactIds: [...current.contactIds, existing.id] },
      );
      setContactPhone("");
      setContactError("");
      return;
    }
    const contact: Contact = { id: uid(), name: phone, phone };
    commit([contact, ...contacts], schedules);
    setContactPhone("");
    setContactError("");
    setImportNote("");
    setDraft((current) => ({ ...current, contactIds: [...current.contactIds, contact.id] }));
  }

  async function importContacts(file: File) {
    setContactError("");
    setImportNote("");
    if (file.size > 8 * 1024 * 1024) {
      setContactError("That file is too large. Use a CSV or Excel file under 8 MB.");
      return;
    }
    try {
      const parsed = contactsFromRows(await rowsFromFile(file));
      if (parsed.contacts.length === 0) {
        setContactError("No phone numbers found. Put numbers in a column, with the country code.");
        return;
      }
      const byPhone = new Map(contacts.map((contact) => [contact.phone, contact]));
      const created: Contact[] = [];
      const ids: string[] = [];
      let already = 0;
      for (const row of parsed.contacts) {
        const existing = byPhone.get(row.phone);
        if (existing) {
          ids.push(existing.id);
          already++;
          continue;
        }
        const contact: Contact = { id: uid(), name: row.name || row.phone, phone: row.phone };
        created.push(contact);
        byPhone.set(contact.phone, contact);
        ids.push(contact.id);
      }
      if (created.length > 0) commit([...created, ...contacts], schedules);
      setDraft((current) => ({ ...current, contactIds: [...new Set([...current.contactIds, ...ids])] }));
      const bits = [`Added ${created.length} ${created.length === 1 ? "number" : "numbers"}.`];
      if (already) bits.push(`${already} already saved.`);
      if (parsed.skipped) bits.push(`${parsed.skipped} ${parsed.skipped === 1 ? "row was" : "rows were"} skipped.`);
      if (parsed.truncated) bits.push("Only the first 1000 numbers were kept.");
      setImportNote(bits.join(" "));
    } catch {
      setContactError("Could not read that file. Use a .csv or .xlsx spreadsheet.");
    }
  }

  function removeContact(id: string) {
    const nextContacts = contacts.filter((contact) => contact.id !== id);
    const nextSchedules = schedules.map((schedule) => {
      if (!schedule.contactIds.includes(id)) return schedule;
      const contactIds = schedule.contactIds.filter((contactId) => contactId !== id);
      if (contactIds.length === 0) {
        return { ...schedule, contactIds, acted: [], enabled: false, pendingSince: null };
      }
      return { ...schedule, contactIds, acted: schedule.acted.filter((item) => item.contactId !== id) };
    });
    setDraft((current) => ({ ...current, contactIds: current.contactIds.filter((contactId) => contactId !== id) }));
    setConfirmId(null);
    commit(nextContacts, nextSchedules);
  }

  function saveDraft() {
    if (!ready) return;
    const message = draft.message.trim();
    if (!message) {
      setFormError("Write the message first.");
      return;
    }
    if (draft.contactIds.length === 0) {
      setFormError("Add at least one number.");
      return;
    }
    const when = fromLocalInput(draft.when);
    if (when == null) {
      setFormError("Pick a date and time.");
      return;
    }
    if (draft.repeat === "weekly" && draft.weekdays.length === 0) {
      setFormError("Pick at least one weekday.");
      return;
    }
    const existing = draft.id ? schedules.find((item) => item.id === draft.id) : undefined;
    let nextAt = when;
    const minuteOfDay = minuteOfDayFrom(when);
    const weekdays = draft.repeat === "weekly" ? [...draft.weekdays].sort((a, b) => a - b) : [];
    if (draft.repeat === "weekly" && !weekdays.includes(new Date(when).getDay())) {
      nextAt = nextSlot({ repeat: "weekly", weekdays, minuteOfDay }, when - 1) ?? when;
    }
    if (nextAt <= Date.now() && !existing?.pendingSince) {
      setFormError("Pick a time in the future.");
      return;
    }
    const keptPending = Boolean(existing?.pendingSince && nextAt <= Date.now());
    const nextSchedule: Schedule = {
      id: existing?.id ?? uid(),
      title: "",
      message: message.slice(0, 1000),
      contactIds: draft.contactIds.filter((id) => contacts.some((contact) => contact.id === id)),
      channel: draft.channel,
      repeat: draft.repeat,
      weekdays,
      minuteOfDay,
      nextAt,
      enabled: true,
      pendingSince: keptPending ? (existing?.pendingSince ?? Date.now()) : null,
      acted: keptPending ? (existing?.acted ?? []) : [],
      status: "active",
      sentAt: null,
      createdAt: existing?.createdAt ?? Date.now(),
    };
    if (nextSchedule.contactIds.length === 0) {
      setFormError("Add at least one number.");
      return;
    }
    const nextSchedules = existing
      ? schedules.map((item) => (item.id === existing.id ? nextSchedule : item))
      : [nextSchedule, ...schedules];
    commit(contacts, nextSchedules);
    setDraft({ ...blankDraft(), when: defaultWhenValue() });
    setFormError("");
    setTab("queue");
  }

  function beginEdit(schedule: Schedule) {
    setDraft({
      id: schedule.id,
      title: "",
      message: schedule.message,
      contactIds: schedule.contactIds,
      channel: schedule.channel,
      repeat: schedule.repeat,
      weekdays: schedule.weekdays,
      when: toLocalInput(schedule.nextAt),
    });
    setFormError("");
    setTab("compose");
  }

  function reuse(schedule: Schedule) {
    setDraft({
      id: null,
      title: "",
      message: schedule.message,
      contactIds: schedule.contactIds,
      channel: schedule.channel,
      repeat: schedule.repeat,
      weekdays: schedule.weekdays,
      when: defaultWhenValue(),
    });
    setFormError("");
    setTab("compose");
  }

  function removeSchedule(id: string) {
    commit(
      contacts,
      schedules.filter((item) => item.id !== id),
    );
    if (draft.id === id) setDraft({ ...blankDraft(), when: draft.when || defaultWhenValue() });
    setConfirmId(null);
  }

  function toggleEnabled(schedule: Schedule) {
    commit(
      contacts,
      schedules.map((item) => {
        if (item.id !== schedule.id) return item;
        const enabled = !item.enabled;
        return { ...item, enabled, pendingSince: enabled ? item.pendingSince : null, acted: enabled ? item.acted : [] };
      }),
    );
  }

  function ringNow(schedule: Schedule) {
    commit(
      contacts,
      schedules.map((item) =>
        item.id === schedule.id
          ? { ...item, enabled: true, status: "active", pendingSince: Date.now(), acted: [], sentAt: null }
          : item,
      ),
    );
  }

  function markActed(schedule: Schedule, action: Acted) {
    if (schedule.id === DRILL_ID) {
      setDrill((current) => {
        if (!current || isActed(current, action)) return current;
        const next = { ...current, acted: [...current.acted, action] };
        return isComplete(next) ? null : next;
      });
      return;
    }
    setSchedules((prev) => {
      let changed = false;
      const clock = Date.now();
      const next = prev.map((item) => {
        if (item.id !== schedule.id || isActed(item, action)) return item;
        changed = true;
        const opened = { ...item, acted: [...item.acted, action] };
        return isComplete(opened) ? settle(opened, clock) : opened;
      });
      if (!changed) return prev;
      const saved = { contacts: snapshot.current.contacts, schedules: next };
      snapshot.current = saved;
      saveState(saved);
      return next;
    });
  }

  function snooze(schedule: Schedule, ms: number) {
    if (schedule.id === DRILL_ID) {
      setDrill(null);
      return;
    }
    commit(
      contacts,
      schedules.map((item) =>
        item.id === schedule.id ? { ...item, pendingSince: null, acted: [], enabled: true, nextAt: Date.now() + ms } : item,
      ),
    );
  }

  const active = schedules
    .filter((item) => item.status === "active")
    .slice()
    .sort((a, b) => {
      const ap = a.pendingSince ? 0 : 1;
      const bp = b.pendingSince ? 0 : 1;
      if (ap !== bp) return ap - bp;
      return a.nextAt - b.nextAt;
    });
  const sent = schedules
    .filter((item) => item.status === "sent")
    .slice()
    .sort((a, b) => (b.sentAt ?? 0) - (a.sentAt ?? 0));
  const nextUp = active.find((item) => item.enabled && !item.pendingSince);
  const clockLabel = now ? formatClock(now) : "--:--";
  const dateLabel = now ? formatDateLine(now) : "Setting the clock";

  return (
    <div className="app-root">
      <header className="sticky top-0 z-30 border-b border-border scrim backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4 lg:px-6">
          <div className="enter flex items-center gap-3">
            <span className="grid size-11 place-items-center rounded-lg bg-primary font-display text-2xl font-bold text-primary-fg">
              M
            </span>
            <div>
              <p className="font-display text-3xl leading-none font-bold tracking-tight">Mess</p>
              <p className="mt-1 text-sm text-muted">Rings until you send</p>
            </div>
          </div>
          <div className="enter enter-2 flex items-center gap-2">
            <button
              type="button"
              className="grid size-11 place-items-center rounded-2xl border border-border bg-surface text-fg"
              aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
              onClick={() => applyTheme(theme === "dark" ? "light" : "dark")}
            >
              <ThemeGlyph dark={theme === "dark"} />
            </button>
            <button
              type="button"
              className={cn(
                "grid size-11 place-items-center rounded-2xl border",
                perm === "granted" ? "tint-primary border-primary text-primary" : "border-border bg-surface text-fg",
              )}
              aria-label={perm === "granted" ? "Alerts are armed" : "Arm alerts"}
              onClick={() => void armAlerts()}
            >
              {perm === "granted" ? <BellRing className="size-5" /> : <Bell className="size-5" />}
            </button>
          </div>
        </div>
        <div className="enter enter-3 mx-auto max-w-6xl px-4 pb-4 lg:px-6">
          <p className="font-display text-4xl leading-none font-extrabold tabular-nums">{clockLabel}</p>
          <div className="mt-3 flex items-start justify-between gap-3">
            <p className="min-w-0 flex-1 text-sm leading-snug text-muted">
              Mess cannot press Send. The alarm stops once every chat is opened.
            </p>
            <p className="max-w-40 text-right text-sm text-muted">
              <span className="block text-fg">{dateLabel}</span>
              <span className={cn("mt-1 block", realAlarm ? "font-medium text-alarm" : undefined)}>
                {realAlarm ? "Ringing now" : nextUp && now ? `Next ${formatDelta(nextUp.nextAt, now)}` : "Queue clear"}
              </span>
            </p>
          </div>
        </div>
        <div className="h-1 bg-primary" aria-hidden="true" />
      </header>

      <main className="mx-auto grid w-full max-w-6xl gap-6 px-4 py-6 pb-28 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:px-6 lg:pb-16">
        <div className="flex min-w-0 flex-col gap-6">
          <section className={cn("panel p-4 sm:p-5", tab !== "compose" && "max-lg:hidden")} aria-labelledby="compose-title">
            <div className="mb-5 flex items-baseline justify-between gap-3">
              <h1 id="compose-title" className="font-display text-2xl font-extrabold tracking-tight">
                {draft.id ? "Edit send" : "New send"}
              </h1>
              {draft.id ? (
                <button
                  type="button"
                  className="text-sm font-medium text-muted"
                  onClick={() => {
                    setDraft({ ...blankDraft(), when: defaultWhenValue() });
                    setFormError("");
                  }}
                >
                  Cancel edit
                </button>
              ) : null}
            </div>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                saveDraft();
              }}
              className="flex flex-col gap-5"
            >
              <label className="block" htmlFor="field-message">
                <span className="mb-2 flex items-center justify-between text-sm font-medium">
                  Message
                  <span className="font-normal text-muted tabular-nums">{draft.message.length}/1000</span>
                </span>
                <textarea
                  id="field-message"
                  className={cn(fieldClass, "min-h-32 resize-y")}
                  value={draft.message}
                  maxLength={1000}
                  placeholder="The exact words that should already be typed."
                  onChange={(event) => setDraft({ ...draft, message: event.target.value })}
                />
              </label>

              <fieldset>
                <legend className="mb-2 text-sm font-medium">Open in</legend>
                <div className="grid grid-cols-3 gap-1 rounded-2xl bg-surface-2 p-1" role="radiogroup" aria-label="App">
                  {(
                    [
                      ["whatsapp", "WhatsApp"],
                      ["sms", "Messages"],
                      ["both", "Both"],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={draft.channel === value}
                      className={cn(
                        "h-11 rounded-lg text-sm font-semibold",
                        draft.channel === value ? "bg-primary text-primary-fg" : "text-muted",
                      )}
                      onClick={() => setDraft((current) => ({ ...current, channel: value }))}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {draft.channel === "whatsapp" ? null : (
                  <p className="mt-2 text-sm text-muted">
                    Messages opens the phone text app with the words filled in. On a computer the text is copied so you can paste it.
                  </p>
                )}
              </fieldset>

              <div>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <span className="text-sm font-medium">To</span>
                  <span className="text-sm text-muted tabular-nums">{draft.contactIds.length} selected</span>
                </div>
                {contacts.length === 0 ? (
                  <p className="text-sm text-muted">Add a number below, or import a CSV or Excel file.</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {contacts.map((contact) => {
                      const on = draft.contactIds.includes(contact.id);
                      return (
                        <li key={contact.id} className="flex items-center gap-2">
                          <button
                            type="button"
                            aria-pressed={on}
                            className={cn(
                              "flex min-w-0 flex-1 items-center gap-3 rounded-2xl border px-3 py-3 text-left",
                              on ? "tint-primary border-primary" : "border-border bg-bg",
                            )}
                            onClick={() =>
                              setDraft((current) => ({
                                ...current,
                                contactIds: on
                                  ? current.contactIds.filter((id) => id !== contact.id)
                                  : [...current.contactIds, contact.id],
                              }))
                            }
                          >
                            <span
                              className={cn(
                                "grid size-6 shrink-0 place-items-center rounded-full border",
                                on ? "border-primary bg-primary text-primary-fg" : "border-border",
                              )}
                              aria-hidden="true"
                            >
                              {on ? <Check className="size-3.5" /> : null}
                            </span>
                            <span className="min-w-0">
                              <span className={cn("block truncate font-medium", contact.name === contact.phone && "tabular-nums")}>
                                {contact.name || contact.phone}
                              </span>
                              {contact.name && contact.name !== contact.phone ? (
                                <span className="block truncate text-sm text-muted tabular-nums">{contact.phone}</span>
                              ) : null}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="grid size-11 shrink-0 place-items-center rounded-xl text-muted"
                            aria-label={`Remove ${contact.phone}`}
                            onClick={() => removeContact(contact.id)}
                          >
                            <Trash2 className="size-4" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <div className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                  <input
                    className={fieldClass}
                    value={contactPhone}
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="+1 202 555 0100"
                    aria-label="Phone with country code"
                    onChange={(event) => setContactPhone(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        addNumber();
                      }
                    }}
                  />
                  <button type="button" className="h-12 rounded-2xl bg-surface-2 px-4 text-sm font-semibold" onClick={() => addNumber()}>
                    Add
                  </button>
                </div>
                <input
                  ref={fileRef}
                  id="import-contacts"
                  type="file"
                  accept=".csv,.txt,.xlsx,.xlsm,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void importContacts(file);
                  }}
                />
                <button
                  type="button"
                  className="mt-2 h-11 w-full rounded-lg border border-border text-sm font-semibold"
                  onClick={() => fileRef.current?.click()}
                >
                  Import CSV or Excel
                </button>
                {contactError ? (
                  <p className="mt-2 text-sm text-alarm" role="alert">
                    {contactError}
                  </p>
                ) : importNote ? (
                  <p className="mt-2 text-sm text-muted" role="status">
                    {importNote}
                  </p>
                ) : (
                  <p className="mt-2 text-sm text-muted">
                    A column of numbers is enough. Add a name column if you want. Include the country code.
                  </p>
                )}
              </div>

              <label className="block" htmlFor="field-when">
                <span className="mb-2 block text-sm font-medium">When</span>
                <input
                  id="field-when"
                  type="datetime-local"
                  className={fieldClass}
                  value={draft.when}
                  onChange={(event) => {
                    const value = event.target.value;
                    setDraft((current) => {
                      const parsed = fromLocalInput(value);
                      if (current.repeat !== "weekly" || parsed == null) return { ...current, when: value };
                      const day = new Date(parsed).getDay();
                      const weekdays = current.weekdays.includes(day) ? current.weekdays : [...current.weekdays, day];
                      return { ...current, when: value, weekdays };
                    });
                  }}
                />
              </label>

              <fieldset>
                <legend className="mb-2 text-sm font-medium">Repeat</legend>
                <div className="grid grid-cols-3 gap-1 rounded-2xl bg-surface-2 p-1" role="radiogroup" aria-label="Repeat">
                  {(
                    [
                      ["once", "Once"],
                      ["daily", "Daily"],
                      ["weekly", "Weekly"],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={draft.repeat === value}
                      className={cn("h-11 rounded-xl text-sm font-medium", draft.repeat === value ? "bg-surface text-fg" : "text-muted")}
                      onClick={() =>
                        setDraft((current) => {
                          if (value !== "weekly") return { ...current, repeat: value };
                          const parsed = fromLocalInput(current.when);
                          const day = parsed == null ? new Date().getDay() : new Date(parsed).getDay();
                          return { ...current, repeat: value, weekdays: current.weekdays.length ? current.weekdays : [day] };
                        })
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {draft.repeat === "weekly" ? (
                  <div className="mt-3 grid grid-cols-7 gap-1" role="group" aria-label="Weekdays">
                    {DAY_LETTERS.map((letter, index) => {
                      const on = draft.weekdays.includes(index);
                      return (
                        <button
                          key={DAY_NAMES[index]}
                          type="button"
                          aria-pressed={on}
                          aria-label={DAY_NAMES[index]}
                          className={cn("h-11 rounded-xl text-sm font-semibold", on ? "bg-primary text-primary-fg" : "bg-surface-2 text-muted")}
                          onClick={() =>
                            setDraft((current) => ({
                              ...current,
                              weekdays: on ? current.weekdays.filter((day) => day !== index) : [...current.weekdays, index],
                            }))
                          }
                        >
                          {letter}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </fieldset>

              {formError ? (
                <p className="text-sm text-alarm" role="alert">
                  {formError}
                </p>
              ) : null}
              <button
                type="submit"
                disabled={!ready}
                className="h-12 rounded-2xl bg-primary text-base font-semibold text-primary-fg disabled:opacity-40"
              >
                {draft.id ? "Save changes" : "Schedule"}
              </button>
            </form>
          </section>
        </div>

        <section
          className={cn("panel p-4 sm:p-5 lg:sticky lg:top-28 lg:self-start", tab !== "queue" && "max-lg:hidden")}
          aria-labelledby="queue-title"
        >
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 id="queue-title" className="font-display text-2xl font-extrabold tracking-tight">
              Queue
            </h2>
            <button
              type="button"
              className="h-11 rounded-xl border border-border px-3 text-sm font-semibold disabled:opacity-40"
              disabled={Boolean(realAlarm)}
              onClick={() => {
                unlockAudio();
                setDrill(makeDrill());
              }}
            >
              Preview alarm
            </button>
          </div>
          {active.length === 0 ? (
            <div>
              <p className="text-sm leading-relaxed text-muted">Nothing queued. Write a message, add numbers, and set a time.</p>
              <ol className="mt-4 grid grid-cols-3 gap-2">
                {[
                  ["01", "Write", "Message, numbers, time."],
                  ["02", "Ring", "Sound and notification."],
                  ["03", "You send", "Chat opens prefilled."],
                ].map(([step, title, copy]) => (
                  <li key={step} className="rounded-2xl bg-surface-2 px-2 py-3">
                    <span className="font-display text-lg font-extrabold text-primary">{step}</span>
                    <p className="mt-1 text-sm font-semibold">{title}</p>
                    <p className="mt-1 text-xs leading-snug text-muted">{copy}</p>
                  </li>
                ))}
              </ol>
            </div>
          ) : (
            <ul className="flex flex-col gap-3">
              {active.map((schedule) => (
                <ScheduleCard
                  key={schedule.id}
                  schedule={schedule}
                  contacts={contacts}
                  now={now}
                  confirming={confirmId === schedule.id}
                  onConfirm={() => setConfirmId(schedule.id)}
                  onCancelConfirm={() => setConfirmId(null)}
                  onRemove={() => removeSchedule(schedule.id)}
                  onEdit={() => beginEdit(schedule)}
                  onToggle={() => toggleEnabled(schedule)}
                  onRing={() => ringNow(schedule)}
                />
              ))}
            </ul>
          )}
          {sent.length > 0 ? (
            <details className="mt-5">
              <summary className="text-sm font-medium text-muted">Sent ({sent.length})</summary>
              <ul className="mt-3 flex flex-col gap-2">
                {sent.map((schedule) => (
                  <li key={schedule.id} className="rounded-2xl border border-border px-3 py-3">
                    <p className="truncate font-medium">{scheduleLabel(schedule)}</p>
                    <p className="mt-1 text-sm text-muted">{schedule.sentAt ? formatStamp(schedule.sentAt) : "Sent"}</p>
                    <div className="mt-2 flex gap-2">
                      <button type="button" className="h-11 px-2 text-sm font-semibold text-primary" onClick={() => reuse(schedule)}>
                        Schedule again
                      </button>
                      <button type="button" className="h-11 px-2 text-sm font-medium text-muted" onClick={() => removeSchedule(schedule.id)}>
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          {perm === "denied" || perm === "unsupported" ? (
            <p className="mt-4 text-sm text-muted">
              {perm === "denied"
                ? "Notifications are blocked. You can turn them on in system settings. If they stay off, leave Mess open so the alarm can still ring here."
                : "Notifications are unavailable. Leave Mess open so the alarm can ring."}
            </p>
          ) : null}
        </section>
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-border scrim backdrop-blur-md lg:hidden" aria-label="Sections">
        <div className="safe-pad grid grid-cols-2">
          <NavButton active={tab === "compose"} label="Compose" onClick={() => setTab("compose")}>
            <SquarePen className="size-5" />
          </NavButton>
          <NavButton active={tab === "queue"} label="Queue" badge={pendingCount} onClick={() => setTab("queue")}>
            <Timer className="size-5" />
          </NavButton>
        </div>
      </nav>

      {alarm ? (
        <AlarmOverlay
          schedule={alarm}
          contacts={peopleFor(alarm, contacts)}
          soundOn={soundOn}
          onMark={(action) => markActed(alarm, action)}
          onSnooze={(ms) => snooze(alarm, ms)}
          onSound={() => {
            unlockAudio();
            startSound();
            setSoundOn(isSounding());
          }}
        />
      ) : null}
    </div>
  );
}

function ThemeGlyph({ dark }: { dark: boolean }) {
  const icon = "col-start-1 row-start-1 size-5 transition-[opacity,filter,scale] duration-300 ease-[cubic-bezier(0.2,0,0,1)]";
  return (
    <span className="grid size-5">
      <Sun className={cn(icon, dark ? "scale-100 opacity-100 blur-none" : "scale-[0.25] opacity-0 blur-[4px]")} />
      <Moon className={cn(icon, dark ? "scale-[0.25] opacity-0 blur-[4px]" : "scale-100 opacity-100 blur-none")} />
    </span>
  );
}

function NavButton({
  active,
  label,
  badge,
  onClick,
  children,
}: {
  active: boolean;
  label: string;
  badge?: number;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={cn("flex h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium", active ? "text-primary" : "text-muted")}
      aria-current={active ? "page" : undefined}
      onClick={onClick}
    >
      {children}
      <span className="flex items-center gap-1">
        {label}
        {badge ? (
          <span className="grid h-4 min-w-4 place-items-center rounded-full bg-alarm px-1 text-xs font-semibold text-alarm-fg">{badge}</span>
        ) : null}
      </span>
    </button>
  );
}

function ScheduleCard({
  schedule,
  contacts,
  now,
  confirming,
  onConfirm,
  onCancelConfirm,
  onRemove,
  onEdit,
  onToggle,
  onRing,
}: {
  schedule: Schedule;
  contacts: Contact[];
  now: number | null;
  confirming: boolean;
  onConfirm: () => void;
  onCancelConfirm: () => void;
  onRemove: () => void;
  onEdit: () => void;
  onToggle: () => void;
  onRing: () => void;
}) {
  const numbers = schedule.contactIds
    .map((id) => contacts.find((contact) => contact.id === id)?.phone)
    .filter((phone): phone is string => Boolean(phone));
  const ringing = Boolean(schedule.pendingSince);
  return (
    <li className={cn("rounded-2xl border px-3 py-3", ringing ? "tint-alarm border-alarm" : "border-border bg-bg")}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-semibold">{scheduleLabel(schedule)}</p>
          <p className="mt-1 line-clamp-2 text-sm text-muted">{schedule.message}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={schedule.enabled}
          aria-label={schedule.enabled ? `Pause ${scheduleLabel(schedule)}` : `Arm ${scheduleLabel(schedule)}`}
          className="grid h-11 w-16 shrink-0 place-items-center"
          onClick={onToggle}
        >
          <span className={cn("relative h-7 w-12 rounded-full", schedule.enabled ? "bg-primary" : "border border-border bg-surface-2")}>
            <span
              className={cn(
                "absolute top-0.5 left-0.5 size-6 rounded-full transition-transform duration-150 ease-out",
                schedule.enabled ? "translate-x-5 bg-primary-fg" : "bg-fg",
              )}
            />
          </span>
        </button>
      </div>
      <p className="mt-3 text-sm">
        <span className={cn("font-medium", ringing ? "text-alarm" : "text-fg")}>
          {ringing ? "Ringing until you send" : now ? formatDelta(schedule.nextAt, now) : "Scheduled"}
        </span>
        <span className="text-muted"> · {formatStamp(schedule.nextAt)}</span>
      </p>
      <p className="mt-1 text-sm text-muted">
        {channelLabel(schedule.channel)} · {numbers.length === 1 ? numbers[0] : `${numbers.length} numbers`} · {repeatLabel(schedule)}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className="h-11 rounded-xl bg-primary px-3 text-sm font-semibold text-primary-fg" onClick={onRing}>
          Ring now
        </button>
        <button
          type="button"
          className="grid size-11 place-items-center rounded-xl border border-border disabled:opacity-40"
          aria-label={`Edit ${scheduleLabel(schedule)}`}
          disabled={ringing}
          onClick={onEdit}
        >
          <Pencil className="size-4" />
        </button>
        {confirming ? (
          <>
            <button type="button" className="h-11 px-2 text-sm font-semibold text-alarm" onClick={onRemove}>
              Remove
            </button>
            <button type="button" className="h-11 px-2 text-sm text-muted" onClick={onCancelConfirm}>
              Keep
            </button>
          </>
        ) : (
          <button
            type="button"
            className="grid size-11 place-items-center rounded-xl text-muted"
            aria-label={`Remove ${scheduleLabel(schedule)}`}
            onClick={onConfirm}
          >
            <Trash2 className="size-4" />
          </button>
        )}
      </div>
    </li>
  );
}

function AlarmOverlay({
  schedule,
  contacts,
  soundOn,
  onMark,
  onSnooze,
  onSound,
}: {
  schedule: Schedule;
  contacts: Contact[];
  soundOn: boolean;
  onMark: (action: Acted) => void;
  onSnooze: (ms: number) => void;
  onSound: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const drill = schedule.id === DRILL_ID;
  const need = requiredActions(schedule);
  const done = need.filter((action) => isActed(schedule, action)).length;

  useEffect(() => {
    ref.current?.focus();
  }, [schedule.id]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
      <div className="veil absolute inset-0" />
      <div
        ref={ref}
        id="alarm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="alarm-title"
        aria-describedby="alarm-copy"
        tabIndex={-1}
        className="panel relative flex max-h-dvh w-full max-w-lg flex-col overflow-y-auto p-5 outline-none"
        onKeyDown={(event) => {
          if (event.key === "Escape") event.preventDefault();
        }}
      >
        <div className="flex items-center gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-lg bg-alarm text-alarm-fg" aria-hidden="true">
            <BellRing className="size-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold tracking-widest text-alarm uppercase">{drill ? "Preview" : "Send now"}</p>
            <h2 id="alarm-title" className="font-display text-3xl leading-none font-extrabold tracking-tight break-words">
              {scheduleLabel(schedule)}
            </h2>
          </div>
        </div>
        <p id="alarm-copy" className="mt-4 text-sm leading-relaxed text-muted">
          {drill
            ? "Walk through the alarm. No phone number is attached, so nothing opens."
            : "Open each chat. The alarm stops as soon as the last one is opened."}
        </p>
        <p className="mt-4 rounded-2xl bg-surface-2 px-3 py-3 text-sm break-words whitespace-pre-wrap">{schedule.message}</p>
        {!soundOn ? (
          <button type="button" className="mt-4 h-12 rounded-2xl bg-alarm text-base font-semibold text-alarm-fg" onClick={onSound}>
            Tap to sound the alarm
          </button>
        ) : null}
        <p className="mt-4 text-sm font-medium tabular-nums">
          {done} of {need.length} opened
        </p>
        <ul className="mt-2 flex flex-col gap-3">
          {contacts.map((contact) => (
            <li key={contact.id} className="rounded-2xl border border-border px-3 py-3">
              <p className="font-medium">{contact.name && contact.name !== contact.phone ? contact.name : contact.phone || "Preview"}</p>
              {contact.phone && contact.name !== contact.phone ? (
                <p className="text-sm text-muted tabular-nums">{contact.phone}</p>
              ) : null}
              <div className="mt-3 flex flex-col gap-2">
                {requiredActions({ channel: schedule.channel, contactIds: [contact.id] }).map((action) => (
                  <ChannelButton
                    key={action.channel}
                    action={action}
                    contact={contact}
                    message={schedule.message}
                    done={isActed(schedule, action)}
                    drill={drill}
                    onMark={() => onMark(action)}
                  />
                ))}
              </div>
            </li>
          ))}
        </ul>
        {drill ? (
          <button type="button" className="mt-2 h-11 text-sm font-medium text-muted" onClick={() => onSnooze(0)}>
            Close preview
          </button>
        ) : (
          <div className="mt-3">
            <p className="text-sm text-muted">Not now — the alarm comes back, and it is not marked sent.</p>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {[
                [5 * 60 * 1000, "5 min"],
                [15 * 60 * 1000, "15 min"],
                [60 * 60 * 1000, "1 hour"],
              ].map(([ms, label]) => (
                <button key={label} type="button" className="h-11 rounded-xl border border-border text-sm font-semibold" onClick={() => onSnooze(Number(ms))}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function ChannelButton({
  action,
  contact,
  message,
  done,
  drill,
  onMark,
}: {
  action: Acted;
  contact: Contact;
  message: string;
  done: boolean;
  drill: boolean;
  onMark: () => void;
}) {
  const label = action.channel === "whatsapp" ? "WhatsApp" : "Messages";
  const Icon = action.channel === "whatsapp" ? MessageCircle : MessageSquare;
  const [copied, setCopied] = useState(false);
  const className = cn(
    "press flex h-12 items-center justify-center gap-2 rounded-xl text-sm font-semibold",
    done ? "bg-surface-2 text-muted" : "bg-fg text-bg",
  );
  if (drill || !contact.phone) {
    return (
      <button type="button" className={className} onClick={onMark} disabled={done}>
        <Icon className="size-4" />
        {done ? `${label} opened` : `Mark ${label} opened`}
      </button>
    );
  }
  const href = action.channel === "whatsapp" ? whatsappHref(contact.phone, message) : smsHref(contact.phone, message);
  function launchChat(event: { preventDefault: () => void }) {
    event.preventDefault();
    if (!done) onMark();
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(message).then(
        () => setCopied(true),
        () => setCopied(true),
      );
    } else {
      setCopied(true);
    }
    void openExternal(href);
  }
  return (
    <div>
      <a className={className} href={href} rel="noreferrer" onClick={launchChat}>
        {done ? <Check className="size-4" /> : <Icon className="size-4" />}
        {done ? `Open ${label} again` : `Open ${label}`}
      </a>
      {copied ? (
        <p className="mt-2 text-sm text-muted">
          {action.channel === "sms"
            ? "Text copied. Paste it if Messages did not open."
            : "Message copied. Paste it if WhatsApp did not open."}
        </p>
      ) : null}
    </div>
  );
}
