// Shift punch reminders sent by the server (rizo-revamp lib/shiftReminders.ts): runs the REAL ShiftReminders.js
// (with the real ShiftDate.js / AllPunches.js) against a fake schedule API, fake server punches and a fake
// POST /api/mobile/shift-reminders, and checks what goes to the server and what the phone schedules itself.
// Run: node --no-warnings scripts/test-shift-reminders-server.js
process.env.TZ = 'Asia/Kolkata';
const path = require('path');
const Module = require('module');
const assert = require('assert');

const APP = path.join(__dirname, '..');
const appReq = Module.createRequire(path.join(APP, 'package.json'));
const babel = appReq('@babel/core');
const compiled = {};
const compile = (file) => (compiled[file] ||= babel.transformFileSync(file, { presets: ['babel-preset-expo'], babelrc: false, configFile: false }).code);

// The bell list: the app's real saveNotificationOnce (LocalDB.js) on a real SQLite database
const newBell = () => {
  const { DatabaseSync } = require('node:sqlite');
  const src = require('fs').readFileSync(path.join(APP, 'src/services/LocalDB.js'), 'utf8').replace(/\r\n/g, '\n');
  const db = new DatabaseSync(':memory:');
  db.exec(src.match(/CREATE TABLE IF NOT EXISTS notifications \([\s\S]*?\);/)[0]);
  const fn = src.match(/export const saveNotificationOnce = (async[\s\S]*?\n};)/)[1];
  const initDB = async () => ({ runAsync: async (sql, args) => db.prepare(sql).run(...args) });
  return {
    save: new Function('initDB', `return ${fn}`)(initDB),
    rows: (user = 'GRTL100011') => db.prepare('SELECT type, title, created_at FROM notifications WHERE user_id = ? ORDER BY created_at').all(user).map((x) => ({ ...x })),
  };
};

const TODAY = '2026-12-15';
const SHIFT = (date) => ({ date, day_type: 'WORKING', shift_start: '09:00', shift_end: '18:00', crosses_midnight: false, half_day_minutes: 0, required_minutes: 0 });

// One app run: { now (IST wall clock), serverPunches [{ LOGDATE, C1 }], rizoNew, reply: 'ready' | 'not-ready' | 'error', enabled }
const run = async ({ now = `${TODAY}T08:00:00`, serverPunches = [], rizoNew = true, reply = 'ready', enabled = true, store = new Map(), days = [SHIFT(TODAY), SHIFT('2026-12-16')], bell = newBell(), allowed = true, replan = true } = {}) => {
  const clock = Date.parse(now);
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...a) { super(...(a.length ? a : [clock])); }
    static now() { return clock; }
  }
  const scheduled = [];
  const posted = [];
  const storage = {
    getItem: async (k) => (store.has(k) ? store.get(k) : null),
    setItem: async (k, v) => { store.set(k, String(v)); },
    removeItem: async (k) => { store.delete(k); },
  };
  if (!enabled) store.set('punch_reminders_enabled', 'false');
  const post = async (url) => {
    if (url === 'sched') return { data: { success: 1, data: { days } } };
    if (url === 'dev') return { data: { success: 1, data: serverPunches } };
    return { data: { success: 1, data: [] } };
  };
  const stubs = {
    axios: { __esModule: true, default: { post, get: post } },
    'expo-network': { getNetworkStateAsync: async () => ({ isConnected: true }) },
    'expo-constants': { __esModule: true, default: { expoConfig: { extra: { eas: { projectId: 'test' } } } } },
    'react-native': { Platform: { OS: 'android' } },
    '@react-native-async-storage/async-storage': { __esModule: true, default: storage },
    'expo-notifications': {
      SchedulableTriggerInputTypes: { DATE: 'date' },
      scheduleNotificationAsync: async (req) => { scheduled.push(req); return req.identifier; },
      getAllScheduledNotificationsAsync: async () => scheduled.map((r) => ({ identifier: r.identifier })),
      cancelScheduledNotificationAsync: async (id) => { const i = scheduled.findIndex((r) => r.identifier === id); if (i >= 0) scheduled.splice(i, 1); },
      getPermissionsAsync: async () => ({ status: allowed ? 'granted' : 'denied' }),
      getExpoPushTokenAsync: async () => ({ data: 'ExponentPushToken[test]' }),
    },
    '../constants/Config': { API_ENDPOINTS: { SHIFT_SCHEDULE: 'sched', DEVICE_ATTENDANCE: 'dev', ATTENDANCE_PUNCHES: 'att' } },
    './LocalDB': { getPunchesBetween: async () => [], saveNotificationOnce: bell.save },
    './CompanyFeatures': { rizoNewFor: async () => rizoNew },
    './RevampApi': {
      ShiftRemindersApi: {
        save: async (body) => {
          posted.push(body);
          if (reply === 'error') throw Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' });
          return { success: true, ready: reply === 'ready' };
        },
      },
    },
  };
  const cache = {};
  const load = (rel) => {
    const file = path.join(APP, 'src/services', rel);
    if (cache[file]) return cache[file].exports;
    const m = (cache[file] = { exports: {} });
    new Function('module', 'exports', 'require', 'console', 'Date', compile(file))(m, m.exports,
      (n) => (n in stubs ? stubs[n] : n.startsWith('./') ? load(`${n.slice(2)}.js`) : appReq(n)), process.env.DBG ? console : { log() {}, error() {}, warn() {} }, FakeDate);
    return m.exports;
  };
  const SR = load('ShiftReminders.js');
  if (replan) await SR.refreshShiftReminders('GRTL100011', { forceFetch: true });
  const sent = posted.length ? posted[posted.length - 1] : null;
  const kinds = (list, date = TODAY) => list.filter((r) => r.shift_date === date).map((r) => r.kind).sort();
  return {
    posted, sent, scheduled, store, SR, bell,
    serverKinds: sent ? kinds(sent.reminders) : null,
    phoneKinds: scheduled.filter((s) => s.identifier.startsWith(`shift-r-${TODAY}`)).map((s) => s.identifier.slice(`shift-r-${TODAY}-`.length)).sort(),
  };
};

const ALL = ['end-after', 'end-before', 'start-after', 'start-before'];
const tests = {
  'server ready, no punch yet: all 4 go to the server, the phone schedules none': async () => {
    const r = await run();
    assert.deepStrictEqual(r.serverKinds, ALL);
    assert.deepStrictEqual(r.phoneKinds, []);
    assert.strictEqual(r.sent.push_token, 'ExponentPushToken[test]');
    assert.strictEqual(r.sent.platform, 'android');
    const startAfter = r.sent.reminders.find((x) => x.shift_date === TODAY && x.kind === 'start-after');
    assert.strictEqual(startAfter.fire_at, new Date(`${TODAY}T09:10:00`).toISOString(), '10 min after 9:00 IST');
    assert.match(startAfter.title, /Not checked in yet/);
    assert.deepStrictEqual(r.sent.reminders.filter((x) => x.shift_date === '2026-12-16').map((x) => x.kind).sort(), ALL, 'tomorrow too');
  },
  'biometric check-in the phone has seen: no start reminders, check-out ones to the server': async () => {
    const r = await run({ now: `${TODAY}T09:05:00`, serverPunches: [{ LOGDATE: `${TODAY} 08:58:00`, C1: 'IN' }] });
    assert.deepStrictEqual(r.serverKinds, ['end-after', 'end-before']);
    assert.deepStrictEqual(r.phoneKinds, []);
  },
  'checked out: nothing left for today': async () => {
    const r = await run({ now: `${TODAY}T18:02:00`, serverPunches: [{ LOGDATE: `${TODAY} 08:58:00`, C1: 'IN' }, { LOGDATE: `${TODAY} 18:01:00`, C1: 'OUT' }] });
    assert.deepStrictEqual(r.serverKinds, []);
    assert.deepStrictEqual(r.phoneKinds, []);
  },
  'server not ready: the phone schedules as before (start ones; no check-out nudge before a check-in)': async () => {
    const r = await run({ reply: 'not-ready' });
    assert.deepStrictEqual(r.phoneKinds, ['start-after', 'start-before']);
    assert.strictEqual(r.store.has('shift_server_plan_GRTL100011'), false);
  },
  'server not ready, checked in: the phone schedules the check-out ones': async () => {
    const r = await run({ reply: 'not-ready', now: `${TODAY}T09:05:00`, serverPunches: [{ LOGDATE: `${TODAY} 08:58:00`, C1: 'IN' }] });
    assert.deepStrictEqual(r.phoneKinds, ['end-after', 'end-before']);
  },
  'not a Rizo-new company: no call to the server, phone schedules': async () => {
    const r = await run({ rizoNew: false });
    assert.strictEqual(r.posted.length, 0);
    assert.deepStrictEqual(r.phoneKinds, ['start-after', 'start-before']);
  },
  'upload fails after a recent ready plan: the server one is trusted, no phone copies': async () => {
    const store = new Map();
    await run({ store, now: `${TODAY}T07:00:00` });
    assert.ok(store.get('shift_server_plan_GRTL100011'));
    const r = await run({ store, reply: 'error' });
    assert.deepStrictEqual(r.phoneKinds, []);
  },
  'upload fails with no ready plan in the last 24 h: the phone schedules': async () => {
    const store = new Map([['shift_server_plan_GRTL100011', String(Date.parse(`${TODAY}T08:00:00`) - 25 * 3600 * 1000)]]);
    const r = await run({ store, reply: 'error' });
    assert.deepStrictEqual(r.phoneKinds, ['start-after', 'start-before']);
  },
  'reminders switched off: an empty plan goes to the server, nothing on the phone': async () => {
    const r = await run({ enabled: false });
    assert.strictEqual(r.posted.length, 1);
    assert.deepStrictEqual(r.sent.reminders, []);
    assert.deepStrictEqual(r.scheduled, []);
  },
  // The bell list (31-12-2026)
  "the phone's own reminders carry the server's ref": async () => {
    const r = await run({ reply: 'not-ready' });
    assert.strictEqual(r.scheduled.find((s) => s.identifier === `shift-r-${TODAY}-start-before`).content.data.ref, `shift_${TODAY}_start-before`);
    assert.deepStrictEqual(r.bell.rows(), [], 'none has popped up yet');
  },
  'popped up and swiped away, app opened at 11: both listed with the time they popped up, once': async () => {
    const store = new Map(); const bell = newBell();
    await run({ store, bell, reply: 'not-ready' });
    const later = await run({ store, bell, now: `${TODAY}T11:00:00`, replan: false });
    await Promise.all([1, 2, 3].map(() => later.SR.saveShownReminders('GRTL100011')));
    await run({ store, bell, reply: 'not-ready', now: `${TODAY}T11:01:00` });
    assert.deepStrictEqual(bell.rows().map((x) => [x.type, x.created_at]), [
      [`shift_${TODAY}_start-before`, new Date(`${TODAY}T08:50:00`).toISOString()],
      [`shift_${TODAY}_start-after`, new Date(`${TODAY}T09:10:00`).toISOString()],
    ]);
  },
  'checked in at 8:55: only the 8:50 reminder is listed, not the cancelled 9:10 one': async () => {
    const store = new Map(); const bell = newBell();
    await run({ store, bell, reply: 'not-ready' });
    const punch = { serverPunches: [{ LOGDATE: `${TODAY} 08:55:00`, C1: 'IN' }], reply: 'not-ready', store, bell };
    await run({ ...punch, now: `${TODAY}T08:56:00` });
    await run({ ...punch, now: `${TODAY}T11:00:00` });
    assert.deepStrictEqual(bell.rows().map((x) => x.type), [`shift_${TODAY}_start-before`]);
  },
  'already listed from the server push: not a second time': async () => {
    const store = new Map(); const bell = newBell();
    await run({ store, bell, reply: 'not-ready' });
    await bell.save({ userId: 'GRTL100011', title: 'x', message: 'x', type: `shift_${TODAY}_start-before` });
    await run({ store, bell, reply: 'not-ready', now: `${TODAY}T08:55:00` });
    assert.strictEqual(bell.rows().length, 1);
  },
  'short hours made by the phone: listed once': async () => {
    const store = new Map(); const bell = newBell();
    const short = { store, bell, reply: 'not-ready', days: [{ ...SHIFT(TODAY), required_minutes: 480 }], serverPunches: [{ LOGDATE: `${TODAY} 09:00:00`, C1: 'IN' }, { LOGDATE: `${TODAY} 12:00:00`, C1: 'OUT' }] };
    await run({ ...short, now: `${TODAY}T12:30:00` });
    await run({ ...short, now: `${TODAY}T13:00:00` });
    assert.deepStrictEqual(bell.rows(), []);
    await run({ ...short, now: `${TODAY}T18:30:00` });
    await run({ ...short, now: `${TODAY}T19:00:00` });
    assert.deepStrictEqual(bell.rows().map((x) => [x.type, x.created_at]), [[`shift_${TODAY}_short`, new Date(`${TODAY}T18:15:00`).toISOString()]]);
  },
  'server sends them, or notifications not allowed: the phone lists none itself': async () => {
    for (const o of [{ reply: 'ready' }, { reply: 'not-ready', allowed: false }]) {
      const store = new Map(); const bell = newBell();
      await run({ store, bell, ...o });
      await run({ store, bell, ...o, now: `${TODAY}T11:00:00` });
      assert.deepStrictEqual(bell.rows(), []);
    }
  },
  'signed out at 9:00: the 8:50 one stays in that list, nothing is left for the next person': async () => {
    const store = new Map(); const bell = newBell();
    await run({ store, bell, reply: 'not-ready' });
    const out = await run({ store, bell, now: `${TODAY}T09:00:00`, replan: false });
    await out.SR.clearShiftReminders('GRTL100011');
    assert.deepStrictEqual(bell.rows().map((x) => x.type), [`shift_${TODAY}_start-before`]);
    assert.strictEqual(store.has('shift_phone_plan_GRTL100011'), false);
  },
};

(async () => {
  let failed = 0;
  for (const [name, fn] of Object.entries(tests)) {
    try { await fn(); console.log('ok  ', name); } catch (e) { failed++; console.log('FAIL', name, '\n     ', e.message); }
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
