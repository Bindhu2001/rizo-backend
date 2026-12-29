import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { API_ENDPOINTS } from '../constants/Config';
import { WorkPeriodApi } from './RevampApi';
import { rizoNewFor } from './CompanyFeatures';
import { getLocalUser } from './LocalDB';

// The dates the employee can work with in the app (user decision 2026-12-04): every month list and date picker runs
// from the joining date to the last approved working date of an approved exit (none = no end), and months are the
// company's attendance cycle (on a 26th-25th cycle "2026-12" is 26 Nov - 25 Dec), as on the website.
//   New-server companies: rizo-revamp api/mobile/work-period (lib/workPeriod.ts), kept per user for offline use.
//   Others: the cycle months from v1 newapp/app_features (cycles=1), back to the joining date in the saved profile, no
//     end. No answer yet, or an API without them = calendar months.
// A new cycle starting while the app is open: asked again when the app comes back to the front and when an attendance
// screen is opened (refreshIfNewCycle); a filter still on the old current month moves on (monthAfterPeriod).
// A day outside the period shows status NA (Attendance history, Regularisation Log).
//
// period = { userId, today, joiningDate, lastWorkingDate, months: [{ month: 'YYYY-MM', start, end }] (newest first) }

const MAX_MONTHS = 24;
const cacheKey = (userId) => `work_period_${userId}`;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

let active = null;
const listeners = new Set();
const publish = (period) => { active = period; listeners.forEach((l) => l(period)); };

/** The signed-in employee's period (null until known) — for helpers outside a screen (components/EssUi.js) */
export const getActivePeriod = () => active;

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => ymd(new Date());

/** 'YYYY-MM-DD' from 'YYYY-MM-DD…', 'DD-MM-YYYY' or 'DD/MM/YYYY'; '' for anything else */
export const isoDay = (v) => {
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[1] === '0000' ? '' : `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
};

/** Calendar months, newest first, from this month back to the joining month (at most MAX_MONTHS) */
export const calendarPeriod = (userId, joiningDate) => {
  const now = new Date();
  const join = isoDay(joiningDate);
  const months = [];
  for (let i = 0; i < MAX_MONTHS; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const month = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    const end = ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0));
    if (join && end < join) break;
    months.push({ month, start: `${month}-01`, end });
  }
  return { userId, today: todayStr(), joiningDate: join || null, lastWorkingDate: null, months };
};

/** The period from the company's cycle months [{ month, start, end }] (newest first): from the cycle holding today back
 *  to the joining one. null when they can't be used. */
const cyclePeriod = (userId, joiningDate, cycles) => {
  const today = todayStr();
  const join = isoDay(joiningDate);
  const months = (Array.isArray(cycles) ? cycles : [])
    .filter((c) => c && isoDay(c.start) && isoDay(c.end) && c.start <= today && (!join || c.end >= join))
    .slice(0, MAX_MONTHS)
    .map((c) => ({ month: String(c.month), start: isoDay(c.start), end: isoDay(c.end) }));
  const period = { userId, today, joiningDate: join || null, lastWorkingDate: null, months };
  return valid(period) ? period : null;
};

const savedJoiningDate = async (user) => {
  try { return (await getLocalUser(user.user_id))?.joining_date || user.joining_date; } catch (_) { return user.joining_date; }
};

// Today is past the newest listed month, and the employee still works then
const isOver = (p) => {
  const end = p?.months?.[0]?.end;
  return !!end && end < todayStr() && !(p.lastWorkingDate && p.lastWorkingDate <= end);
};

const valid = (p) => p && Array.isArray(p.months) && p.months.length > 0
  && p.months.every((m) => /^\d{4}-\d{2}$/.test(m.month) && isoDay(m.start) && isoDay(m.end));

/** Loads (or refreshes) the period of this user and publishes it; the saved answer when offline */
export const loadWorkPeriod = async (user) => {
  const userId = user?.user_id;
  if (!userId) return null;
  if (!active || active.userId !== userId) {
    let saved = null;
    try { saved = JSON.parse((await AsyncStorage.getItem(cacheKey(userId))) || 'null'); } catch (_) {}
    if (valid(saved)) publish(saved);
    else publish(calendarPeriod(userId, await savedJoiningDate(user)));
  }
  if (!(await rizoNewFor(userId))) {
    const joining = await savedJoiningDate(user);
    let period = null;
    try {
      const res = await axios.post(API_ENDPOINTS.APP_FEATURES, { user_id: String(userId).trim(), cycles: 1 }, { timeout: 10000 });
      period = cyclePeriod(userId, joining, res.data?.data?.cycles);
    } catch (_) { /* offline: keep what we have */ }
    if (period) {
      publish(period);
      try { await AsyncStorage.setItem(cacheKey(userId), JSON.stringify(period)); } catch (_) {}
    } else if (isOver(active)) publish(calendarPeriod(userId, joining));
    return active;
  }
  try {
    const body = await WorkPeriodApi.get();
    const period = {
      userId,
      today: isoDay(body?.today) || todayStr(),
      joiningDate: isoDay(body?.joiningDate) || null,
      lastWorkingDate: isoDay(body?.lastWorkingDate) || null,
      months: Array.isArray(body?.months) ? body.months : [],
    };
    if (valid(period)) {
      publish(period);
      try { await AsyncStorage.setItem(cacheKey(userId), JSON.stringify(period)); } catch (_) {}
    }
  } catch (_) { /* offline / older server: keep what we have */ }
  return active;
};

/** Loads the period again when its newest month is over (a new cycle started while the app stayed open) */
let refreshing = null;
export const refreshIfNewCycle = (user) => {
  if (!user?.user_id || !active || active.userId !== user.user_id || !isOver(active)) return Promise.resolve();
  if (!refreshing) refreshing = loadWorkPeriod(user).catch(() => {}).finally(() => { refreshing = null; });
  return refreshing;
};

/** The period of this user, loaded on first use and updated whenever it reloads */
export const useWorkPeriod = (user) => {
  const userId = user?.user_id;
  const [period, setPeriod] = useState(active && active.userId === userId ? active : null);
  useEffect(() => {
    const listener = (p) => { if (p && p.userId === userId) setPeriod(p); };
    listeners.add(listener);
    if (active && active.userId === userId) setPeriod(active);
    loadWorkPeriod(user);
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') refreshIfNewCycle(user); });
    return () => { listeners.delete(listener); sub.remove(); };
  }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps
  return period;
};

/** The month a filter shows after the period (re)loads: the current one when the filter was still on the previous current
 *  month (prev; null = first load) or its month is no longer listed; an older month the employee chose stays. */
export const monthAfterPeriod = (period, prev, shown) => {
  const current = currentPeriodMonth(period);
  if (!prev || shown === prev || !period.months.some((m) => m.month === shown)) return current;
  return shown;
};

/** A screen's month filter kept on the employee's months: loads the period (the shared month helpers in
 *  components/EssUi.js use it) and moves the filter to the current cycle month when the period first arrives, when a new
 *  cycle starts, and when the chosen month is no longer listed (monthAfterPeriod). `all` = the filter's "All months" value (left alone). */
export const useMonthInPeriod = (user, month, setMonth, all) => {
  const period = useWorkPeriod(user);
  const newest = useRef(null);
  useEffect(() => {
    if (!period?.months?.length || month === all) return;
    const next = monthAfterPeriod(period, newest.current, month);
    newest.current = currentPeriodMonth(period);
    if (next !== month) setMonth(next);
  }, [period]); // eslint-disable-line react-hooks/exhaustive-deps
  return period;
};

/** True when the day is before joining or after the last working date (both as known) */
export const outsidePeriod = (date, period) => {
  const d = isoDay(date);
  if (!d || !period) return false;
  return (!!period.joiningDate && d < period.joiningDate) || (!!period.lastWorkingDate && d > period.lastWorkingDate);
};

/** The cycle month ('YYYY-MM') a day belongs to, or null when it isn't in the listed months */
export const cycleMonthOf = (date, period) => {
  const d = isoDay(date);
  if (!d || !period) return null;
  const hit = (period.months || []).find((m) => m.start <= d && d <= m.end);
  return hit ? hit.month : null;
};

/** The month to ask the attendance API for, to get this day ('YYYY-MM-DD'): its cycle month. A day after the newest known
 *  cycle (the period not reloaded yet) is in the next one; period unknown = the calendar month. */
export const attendanceMonthOf = async (userId, day) => {
  let period = active && active.userId === userId ? active : null;
  if (!period) {
    try { period = JSON.parse((await AsyncStorage.getItem(cacheKey(userId))) || 'null'); } catch (_) {}
    if (!valid(period)) period = null;
  }
  const listed = cycleMonthOf(day, period);
  if (listed) return listed;
  const newest = period?.months?.[0];
  if (newest && day > newest.end) {
    const [y, m] = newest.month.split('-').map(Number);
    const next = `${m === 12 ? y + 1 : y}-${pad(m === 12 ? 1 : m + 1)}`;
    // More than a cycle behind (saved long ago): the calendar month is the better guess
    return next >= day.slice(0, 7) ? next : day.slice(0, 7);
  }
  return day.slice(0, 7);
};

export const monthLabel = (month, short = false) => {
  const [y, m] = String(month).split('-').map(Number);
  const name = MONTHS[(m || 1) - 1] || '';
  return `${short ? name.slice(0, 3) : name} ${y}`;
};

/** [{ value: 'YYYY-MM', label: 'December 2026' }], newest first */
export const monthOptions = (period, short = false) => (period?.months || []).map((m) => ({ value: m.month, label: monthLabel(m.month, short) }));

/** The current month of the period (the cycle holding today, or the last worked one) */
export const currentPeriodMonth = (period) => period?.months?.[0]?.month || null;

/** Date picker limits: { minDate, maxDate } ('YYYY-MM-DD' or undefined) — joining date, last working date */
export const dateLimits = (period) => ({
  minDate: period?.joiningDate || undefined,
  maxDate: period?.lastWorkingDate || undefined,
});

/** A month ('YYYY-MM', e.g. an advance's affected month) is allowed: from the joining month to the last working month */
export const monthAllowed = (month, period) => {
  if (!period || !/^\d{4}-\d{2}$/.test(String(month))) return true;
  const first = period.joiningDate ? period.joiningDate.slice(0, 7) : null;
  const last = period.lastWorkingDate ? period.lastWorkingDate.slice(0, 7) : null;
  return (!first || month >= first) && (!last || month <= last);
};
