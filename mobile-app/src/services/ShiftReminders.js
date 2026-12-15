import axios from 'axios';
import * as Notifications from 'expo-notifications';
import * as Network from 'expo-network';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { format } from 'date-fns';
import { API_ENDPOINTS } from '../constants/Config';
import { getPunchesBetween } from './LocalDB';
import { assignShiftDates } from './ShiftDate';
import { fetchServerDay, getCachedServerPunches, mergePunches } from './AllPunches';
import { ShiftRemindersApi } from './RevampApi';
import { rizoNewFor } from './CompanyFeatures';

// Shift punch reminders (10 min before/after shift start and end) and the short-hours alert.
// Schedule comes from the shift_schedule API, cached for offline use.
//
// Punch reminders, Rizo-new companies (2026-12-14): the SERVER sends them (rizo-revamp lib/shiftReminders.ts). The
// phone works out the times and sends its plan; when each one is due the server checks that day's punches from every
// source and pushes it only if it still applies — so a biometric / web punch answers it even with the app closed
// (on the phone, only a wake-up push could cancel one, and a closed app or a device punch that never woke it
// left "Not checked in yet" showing after a punch). The phone schedules them itself only when the server can't
// (other companies, no push token, server not set up) — as before.
// edited by Bindhu 15-12-2026: the short-hours alert goes to the server too — sent only if no punch came after the
// ones the phone worked its minutes out from (see the end of refreshShiftReminders).

export const REMINDERS_ENABLED_KEY = 'punch_reminders_enabled';
const SCHEDULE_CACHE_KEY = (userId) => `shift_schedule_${userId}`;
const SHORT_STATE_KEY = (userId) => `shift_short_state_${userId}`;
// When the server last took this user's plan and said it sends the reminders (ms). A plan that can't be sent
// (offline, server busy) leaves the server's last one in place: trusted for SERVER_PLAN_TRUST_MS, so the phone
// doesn't add its own copies next to the server's pushes.
const SERVER_PLAN_KEY = (userId) => `shift_server_plan_${userId}`;
const SERVER_PLAN_TRUST_MS = 24 * 60 * 60 * 1000;
// edited by Bindhu 28-11-2026: was 3 hours — a shift exception / leave / roster change made after the last fetch kept
// the old reminders for up to 3 h. 15 min matches the background task's interval; app open asks at once (forceFetch).
const SCHEDULE_MAX_AGE_MS = 15 * 60 * 1000;
// end
const REMINDER_OFFSET_MS = 10 * 60 * 1000;
// Punches this far before shift start / after shift end still belong to that shift
const WINDOW_PAD_MS = 4 * 60 * 60 * 1000;
// A check-out before shift end may be a break — the short-hours alert waits until after the shift
const SHORT_ALERT_DELAY_MS = 15 * 60 * 1000;
// edited by Bindhu 15-12-2026: a short-hours alert due sooner than this the phone shows itself (the server sends
// only ones still to come, and checks once a minute)
const SERVER_SHORT_LEAD_MS = 60 * 1000;
const SHORT_TITLE = '📝 Short hours today';
// end
const REMINDER_PREFIX = 'shift-r-';
const SHORT_PREFIX = 'shift-short-';
const REMIND_DAY_TYPES = new Set(['WORKING', 'HALF_DAY', 'HALF_DAY_LEAVE']);

const isoDay = (d) => format(d, 'yyyy-MM-dd');
const fmtTime = (d) => format(d, 'h:mm a');
const fmtMins = (mins) => {
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return m ? `${h}h ${m}m` : `${h}h`;
};

export const isRemindersEnabled = async () => {
  try { return (await AsyncStorage.getItem(REMINDERS_ENABLED_KEY)) !== 'false'; } catch (_) { return true; }
};

// This phone's Expo push token, asked once per app run (it doesn't change while the app runs)
let phoneTokenJob = null;
const phonePushToken = () => {
  if (!phoneTokenJob) {
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    phoneTokenJob = Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined)
      .then((t) => t?.data || null)
      .catch(() => { phoneTokenJob = null; return null; });
  }
  return phoneTokenJob;
};

/**
 * Sends the punch-reminder plan ([{ date, kind, at, title, body }]; [] = none) to rizo-revamp, which replaces the
 * user's earlier one. true = the server sends these reminders to this phone, so the phone schedules none itself.
 */
const sendServerPlan = async (userId, plan) => {
  try {
    if (!(await rizoNewFor(userId))) return false;
    const pushToken = await phonePushToken();
    if (!pushToken) return false;
    const res = await ShiftRemindersApi.save({
      push_token: pushToken,
      platform: Platform.OS,
      reminders: plan.map((p) => ({ shift_date: p.date, kind: p.kind, fire_at: new Date(p.at).toISOString(), title: p.title, body: p.body })),
    });
    const ready = !!res?.ready;
    if (ready) await AsyncStorage.setItem(SERVER_PLAN_KEY(userId), String(Date.now())).catch(() => {});
    else await AsyncStorage.removeItem(SERVER_PLAN_KEY(userId)).catch(() => {});
    return ready;
  } catch (_) {
    const at = Number(await AsyncStorage.getItem(SERVER_PLAN_KEY(userId)).catch(() => null)) || 0;
    return Date.now() - at < SERVER_PLAN_TRUST_MS;
  }
};

export const setRemindersEnabled = async (enabled, userId) => {
  try { await AsyncStorage.setItem(REMINDERS_ENABLED_KEY, enabled ? 'true' : 'false'); } catch (_) {}
  if (enabled) await refreshShiftReminders(userId, { forceFetch: true });
  else {
    await clearShiftReminders();
    // The server's copies stop too
    if (userId) await sendServerPlan(userId, []);
  }
};

const fetchSchedule = async (userId) => {
  const from = new Date();
  from.setDate(from.getDate() - 1); // yesterday too, for night shifts ending today
  // 14 days (the API's maximum) so the button and reminders keep working through a long spell offline
  const body = { user_id: userId, from_date: isoDay(from), days: 14 };
  const ok = (res) => res?.data && (res.data.success === 1 || res.data.success === true) && Array.isArray(res.data.data?.days);
  let res = await axios.post(API_ENDPOINTS.SHIFT_SCHEDULE, body, { timeout: 8000 }).catch(() => null);
  if (!ok(res)) {
    const qs = `user_id=${encodeURIComponent(userId)}&from_date=${body.from_date}&days=${body.days}`;
    res = await axios.get(`${API_ENDPOINTS.SHIFT_SCHEDULE}?${qs}`, { timeout: 8000 }).catch(() => null);
  }
  return ok(res) ? res.data.data.days : null;
};

const loadSchedule = async (userId, forceFetch) => {
  let cached = null;
  try { cached = JSON.parse(await AsyncStorage.getItem(SCHEDULE_CACHE_KEY(userId)) || 'null'); } catch (_) {}
  // Re-fetched every new day and after 15 minutes (and on app open / every punch sync, via forceFetch)
  const fresh = cached && Date.now() - cached.fetchedAt < SCHEDULE_MAX_AGE_MS
    && isoDay(new Date(cached.fetchedAt)) === isoDay(new Date());
  if (fresh && !forceFetch) return cached.days;

  const net = await Network.getNetworkStateAsync().catch(() => null);
  if (net?.isConnected) {
    const days = await fetchSchedule(userId);
    if (days) {
      try { await AsyncStorage.setItem(SCHEDULE_CACHE_KEY(userId), JSON.stringify({ fetchedAt: Date.now(), days })); } catch (_) {}
      return days;
    }
  }
  return cached?.days || [];
};

// Start/end Date of the whole shift of a schedule row (an exception day's own times included)
const fullShift = (row) => {
  const toDate = (hhmm) => {
    const [y, mo, d] = row.date.split('-').map(Number);
    const [h, mi] = String(hhmm || '').split(':').map(Number);
    if (![y, mo, d, h, mi].every(Number.isFinite)) return null;
    return new Date(y, mo - 1, d, h, mi, 0, 0);
  };
  const start = toDate(row.shift_start);
  let end = toDate(row.shift_end);
  if (!start || !end) return null;
  if (row.crosses_midnight || end <= start) end = new Date(end.getTime() + 24 * 60 * 60 * 1000);
  return { start, end };
};

// The part of it to work: half-day adjustments (first / second half leave, half week-off)
const shiftWindow = (row) => {
  const whole = fullShift(row);
  if (!whole) return null;
  let { start, end } = whole;
  const halfMs = (Number(row.half_day_minutes) || 0) * 60 * 1000;
  if (halfMs > 0) {
    if (row.day_type === 'HALF_DAY_LEAVE' && row.leave_session === 'FIRST_HALF') {
      start = new Date(start.getTime() + halfMs);
    } else if (row.day_type === 'HALF_DAY' || (row.day_type === 'HALF_DAY_LEAVE' && row.leave_session === 'SECOND_HALF')) {
      end = new Date(start.getTime() + halfMs);
    }
  }
  return { start, end };
};

/**
 * Minutes worked on a shift date, counted as the server's attendance calculation (time_duration_check) does:
 *   include_break + first_in_last_punch   first IN → last punch of any kind
 *   include_break                         first IN → last OUT
 *   neither                               only the IN → OUT sessions: a break is not work
 * strict_monitorings: time before the shift starts / after it ends does not count (the whole shift, also on a half day).
 * punches: that shift date's, in time order ({ type, time }). null = nothing to count. An older server sends no
 * include_break: first IN → last OUT, as before.
 */
export const workedMinutes = (punches, row) => {
  const is = (p, type) => String(p.type).toUpperCase() === type;
  const firstIn = punches.find((p) => is(p, 'IN'));
  const lastAny = row.include_break === 'Y' && row.first_in_last_punch === 'Y';
  const last = lastAny ? punches[punches.length - 1] : [...punches].reverse().find((p) => is(p, 'OUT'));
  if (!firstIn || !last || last.time <= firstIn.time) return null;

  const strict = row.strict_monitorings === 'Y' ? fullShift(row) : null;
  // Whole minutes of one stretch, cut to the shift when strict; null = it starts after the shift ended
  const minutes = (from, to) => {
    let a = from.getTime();
    let b = to.getTime();
    if (strict) {
      if (a > strict.end.getTime()) return null;
      a = Math.max(a, strict.start.getTime());
      b = Math.min(b, strict.end.getTime());
    }
    return Math.trunc((b - a) / 60000);
  };

  if (row.include_break !== 'N') {
    const worked = minutes(firstIn.time, last.time);
    return worked === null || worked < 0 ? null : worked;
  }
  let worked = 0;
  for (let i = 1; i < punches.length; i += 1) {
    const from = punches[i - 1];
    const to = punches[i];
    if (!is(from, 'IN') || !is(to, 'OUT') || from.time < firstIn.time || to.time > last.time) continue;
    const session = minutes(from.time, to.time);
    if (session !== null) worked = Math.max(0, worked + session);
  }
  return worked;
};

const schedule = (identifier, title, body, date, data) =>
  Notifications.scheduleNotificationAsync({
    identifier,
    content: { title, body, sound: 'default', data },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date, channelId: 'default' },
  }).catch((e) => console.log('[ShiftReminders] schedule failed', identifier, e?.message));

const cancelByPrefix = async (prefix) => {
  const all = await Notifications.getAllScheduledNotificationsAsync().catch(() => []);
  await Promise.all(all
    .filter((n) => n.identifier?.startsWith(prefix))
    .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier).catch(() => {})));
};

// The saved schedule only — no network wait, so the punch button never waits on it
// (refreshShiftReminders keeps it up to date in the background)
export const getCachedShiftSchedule = async (userId) => {
  try {
    const cached = JSON.parse(await AsyncStorage.getItem(SCHEDULE_CACHE_KEY(userId)) || 'null');
    return cached?.days || [];
  } catch (_) {
    return [];
  }
};

export const clearShiftReminders = async () => {
  await cancelByPrefix(REMINDER_PREFIX);
  await cancelByPrefix(SHORT_PREFIX);
};

/**
 * Re-plans every shift notification from the schedule + every punch (this phone's, and the server's: biometric,
 * web). Call on app open, after every punch, when the switch is turned on, and from the background task.
 */
export const refreshShiftReminders = async (userId, { forceFetch = false } = {}) => {
  if (!userId) return;
  try {
    if (!(await isRemindersEnabled())) { await clearShiftReminders(); await sendServerPlan(userId, []); return; }

    const days = await loadSchedule(userId, forceFetch);
    const now = Date.now();
    const windows = days
      .filter((row) => REMIND_DAY_TYPES.has(row.day_type))
      .map((row) => ({ row, w: shiftWindow(row) }))
      .filter(({ w }) => w && w.end.getTime() + WINDOW_PAD_MS > now);

    const earliest = windows.length ? Math.min(...windows.map(({ w }) => w.start.getTime())) - WINDOW_PAD_MS : now;
    const localPunches = await getPunchesBetween(userId, new Date(earliest).toISOString(), new Date(now + 60000).toISOString())
      .catch(() => []);
    // A punch counts wherever it was made (services/AllPunches.js): ask the server for the shift dates already
    // under way — a biometric / web check-in answers the "not checked in" reminders too. Offline: the saved copy.
    const started = windows.filter(({ w }) => w.start.getTime() - WINDOW_PAD_MS <= now).map(({ row }) => row.date);
    await Promise.all([...new Set(started)].map((d) => fetchServerDay(userId, d)));
    const punches = mergePunches(localPunches, await getCachedServerPunches(userId));
    // Grouped by shift date the way the server's punch trigger does (night shifts included)
    const assigned = assignShiftDates(punches, days);

    let shortState = {};
    try { shortState = JSON.parse(await AsyncStorage.getItem(SHORT_STATE_KEY(userId)) || '{}'); } catch (_) {}
    const nextShortState = {};

    await cancelByPrefix(REMINDER_PREFIX);

    // edited by Bindhu 28-11-2026: a short-hours alert still waiting for a date that is no longer a working day (a shift
    // exception / week off, holiday or leave added since) is cancelled — the loop below only visits working days
    const workingDates = new Set(windows.map(({ row }) => row.date));
    for (const [date, st] of Object.entries(shortState)) {
      if (!workingDates.has(date) && st && st.fireAt > now) {
        await Notifications.cancelScheduledNotificationAsync(`${SHORT_PREFIX}${date}`).catch(() => {});
      }
    }
    // end

    // The punch reminders still to come: { date, kind, at, title, body, onPhone }. onPhone: the phone would schedule
    // it itself (it knows enough from the punches it has); the server gets every one and checks the punches when due.
    const plan = [];
    // Short-hours days: { date, worked, required, fireAt, stamp } — scheduled once the plan is sent (below)
    const shortDays = [];

    for (const { row, w } of windows) {
      const startMs = w.start.getTime();
      const endMs = w.end.getTime();
      const inWindow = assigned.filter((p) => p.shiftDate === row.date);
      const firstIn = inWindow.find((p) => p.type === 'IN');
      const last = inWindow[inWindow.length - 1];
      const checkedIn = !!firstIn;
      const checkedOut = checkedIn && last?.type === 'OUT';
      const startLabel = fmtTime(w.start);
      const endLabel = fmtTime(w.end);
      const add = (kind, at, title, body, onPhone) => {
        if (at > now) plan.push({ date: row.date, kind, at, title, body, onPhone });
      };

      if (!checkedIn) {
        add('start-before', startMs - REMINDER_OFFSET_MS, '⏰ Shift starts soon', `Your shift starts at ${startLabel}. Don't forget to check in.`, true);
        add('start-after', startMs + REMINDER_OFFSET_MS, '🔔 Not checked in yet', `Your shift started at ${startLabel}. Please check in now.`, true);
      }
      if (!checkedOut) {
        // Check-out reminders only once checked in — no "check out" nudge on a day never started. The phone may not
        // know of a biometric check-in yet: the server (which checks the punches when each is due) gets them anyway.
        add('end-before', endMs - REMINDER_OFFSET_MS, '🕔 Shift ends soon', `Your shift ends at ${endLabel}. Don't forget to check out.`, checkedIn);
        add('end-after', endMs + REMINDER_OFFSET_MS, '🚪 Not checked out yet', `Your shift ended at ${endLabel}. Please check out now.`, checkedIn);
      }

      // Short hours: minutes worked (the server's rule, see workedMinutes) below the day's Full Day minutes. Not while
      // still checked in — "Not checked out yet" covers that — unless the shift counts to the last punch of any kind.
      const required = Number(row.required_minutes) || 0;
      const shortId = `${SHORT_PREFIX}${row.date}`;
      const lastAnyPunch = row.include_break === 'Y' && row.first_in_last_punch === 'Y';
      const workedMins = checkedOut || (checkedIn && lastAnyPunch) ? workedMinutes(inWindow, row) : null;
      if (workedMins !== null && required > 0) {
        if (workedMins < required) {
          // edited by Bindhu 15-12-2026: scheduled after the plan is sent — the server may send it (see below).
          // stamp: the last punch these minutes were worked out from (local time)
          shortDays.push({
            date: row.date, worked: workedMins, required, fireAt: endMs + SHORT_ALERT_DELAY_MS,
            stamp: format(last.time, 'yyyyMMddHHmmss'),
          });
          // end
          continue;
        }
      }
      // Not (or no longer) short — e.g. checked back in after a break
      if (shortState[row.date] && shortState[row.date].fireAt > now) {
        await Notifications.cancelScheduledNotificationAsync(shortId).catch(() => {});
      } else if (shortState[row.date]) {
        nextShortState[row.date] = shortState[row.date]; // already shown — keep so it never repeats
      }
    }

    // edited by Bindhu 15-12-2026: "Short hours today" goes to the server too (Rizo-new companies), as
    // short-<last punch yyyyMMddHHmmss>. When due, the server sends it only if no punch came after that one — a
    // biometric / web punch back from a break, with the app closed, used to leave the old figure to show. One due
    // within a minute (the phone only now learned of the short day) the phone shows itself: its punches are fresh.
    const shortText = (s) => `You worked ${fmtMins(s.worked)} today; ${fmtMins(s.required)} is required. Tap to apply for regularisation.`;
    const laterShorts = shortDays.filter((s) => s.fireAt > now + SERVER_SHORT_LEAD_MS);
    for (const s of laterShorts) {
      plan.push({ date: s.date, kind: `short-${s.stamp}`, at: s.fireAt, title: SHORT_TITLE, body: shortText(s), onPhone: false });
    }
    // end

    // The server sends them (Rizo-new companies); otherwise the phone schedules the ones it knows apply, as before
    const serverSends = await sendServerPlan(userId, plan);
    if (!serverSends) {
      for (const p of plan) {
        if (p.onPhone) await schedule(`${REMINDER_PREFIX}${p.date}-${p.kind}`, p.title, p.body, new Date(p.at), { type: 'SHIFT_REMINDER' });
      }
    }

    // edited by Bindhu 15-12-2026: the short-hours alerts — on the phone as before, unless the server sends it
    const shortOnPhone = async (s) => {
      const shortId = `${SHORT_PREFIX}${s.date}`;
      const prev = shortState[s.date];
      // Already scheduled or shown for these punches — but one the server was to send, still to come, is the phone's
      // to schedule now (the server no longer has it)
      if (prev && prev.worked === s.worked && !(prev.server && prev.fireAt > now)) {
        nextShortState[s.date] = prev;
        return;
      }
      const fireAt = Math.max(now + 2000, s.fireAt);
      await Notifications.cancelScheduledNotificationAsync(shortId).catch(() => {});
      await schedule(shortId, SHORT_TITLE, shortText(s), new Date(fireAt), { type: 'SHORT_HOURS', date: s.date });
      nextShortState[s.date] = { worked: s.worked, fireAt };
    };
    for (const s of shortDays) {
      if (serverSends && laterShorts.includes(s)) {
        // The server sends it: a copy this phone scheduled earlier goes
        await Notifications.cancelScheduledNotificationAsync(`${SHORT_PREFIX}${s.date}`).catch(() => {});
        nextShortState[s.date] = { worked: s.worked, fireAt: s.fireAt, server: true };
      } else {
        await shortOnPhone(s);
      }
    }
    try { await AsyncStorage.setItem(SHORT_STATE_KEY(userId), JSON.stringify(nextShortState)); } catch (_) {}
    // end
  } catch (e) {
    console.log('[ShiftReminders] refresh failed', e?.message);
  }
};
