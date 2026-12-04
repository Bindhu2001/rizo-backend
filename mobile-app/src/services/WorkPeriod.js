import { useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { WorkPeriodApi } from './RevampApi';
import { rizoNewFor } from './CompanyFeatures';
import { getLocalUser } from './LocalDB';

// The dates the employee can work with in the app (user decision 2026-12-04): every month list and date picker runs
// from the joining date to the last approved working date of an approved exit (none = no end), and months are the
// company's attendance cycle (on a 26th-25th cycle "2026-12" is 26 Nov - 25 Dec), as on the website.
//   New-server companies: rizo-revamp api/mobile/work-period (lib/workPeriod.ts), kept per user for offline use.
//   Others (or before the first answer): calendar months back to the joining date in the saved profile, no end.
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
    else {
      let joining = user?.joining_date;
      try { joining = (await getLocalUser(userId))?.joining_date || joining; } catch (_) {}
      publish(calendarPeriod(userId, joining));
    }
  }
  if (!(await rizoNewFor(userId))) return active;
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

/** The period of this user, loaded on first use and updated whenever it reloads */
export const useWorkPeriod = (user) => {
  const userId = user?.user_id;
  const [period, setPeriod] = useState(active && active.userId === userId ? active : null);
  useEffect(() => {
    const listener = (p) => { if (p && p.userId === userId) setPeriod(p); };
    listeners.add(listener);
    if (active && active.userId === userId) setPeriod(active);
    loadWorkPeriod(user);
    return () => { listeners.delete(listener); };
  }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps
  return period;
};

/** A screen's month filter kept on the employee's months: loads the period (the shared month helpers in
 *  components/EssUi.js use it), moves the filter to the current cycle month when the period first arrives, and back to
 *  it if the chosen month is no longer listed. `all` = the filter's "All months" value (left alone). */
export const useMonthInPeriod = (user, month, setMonth, all) => {
  const period = useWorkPeriod(user);
  const seen = useRef(false);
  useEffect(() => {
    if (!period?.months?.length || month === all) return;
    const current = currentPeriodMonth(period);
    if (!seen.current) { seen.current = true; if (month !== current) setMonth(current); return; }
    if (!period.months.some((m) => m.month === month)) setMonth(current);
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
