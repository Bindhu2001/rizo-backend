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

const TODAY = '2026-12-15';
const SHIFT = (date) => ({ date, day_type: 'WORKING', shift_start: '09:00', shift_end: '18:00', crosses_midnight: false, half_day_minutes: 0, required_minutes: 0 });

// One app run: { now (IST wall clock), serverPunches [{ LOGDATE, C1 }], rizoNew, reply: 'ready' | 'not-ready' | 'error', enabled }
const run = async ({ now = `${TODAY}T08:00:00`, serverPunches = [], rizoNew = true, reply = 'ready', enabled = true, store = new Map(), days = [SHIFT(TODAY), SHIFT('2026-12-16')] } = {}) => {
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
      getExpoPushTokenAsync: async () => ({ data: 'ExponentPushToken[test]' }),
    },
    '../constants/Config': { API_ENDPOINTS: { SHIFT_SCHEDULE: 'sched', DEVICE_ATTENDANCE: 'dev', ATTENDANCE_PUNCHES: 'att' } },
    './LocalDB': { getPunchesBetween: async () => [] },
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
  await SR.refreshShiftReminders('GRTL100011', { forceFetch: true });
  const sent = posted.length ? posted[posted.length - 1] : null;
  const kinds = (list, date = TODAY) => list.filter((r) => r.shift_date === date).map((r) => r.kind).sort();
  return {
    posted, sent, scheduled, store, SR,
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
};

(async () => {
  let failed = 0;
  for (const [name, fn] of Object.entries(tests)) {
    try { await fn(); console.log('ok  ', name); } catch (e) { failed++; console.log('FAIL', name, '\n     ', e.message); }
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
