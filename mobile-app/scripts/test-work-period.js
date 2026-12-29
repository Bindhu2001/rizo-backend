// Work period in the app (services/WorkPeriod.js): runs the REAL file with the server call, storage and profile faked.
// Months / date limits from the joining date to the last approved working date, attendance-cycle months.
// Run: node scripts/test-work-period.js
const path = require('path');
const Module = require('module');
const assert = require('assert');

const SRC = path.join(__dirname, '..', 'src');
const babel = require(path.join(__dirname, '..', 'node_modules', '@babel', 'core'));

const store = new Map();
const server = { answer: null, fail: false, rizoNew: {} };
const v1 = { cycles: undefined, fail: false, asked: [] };
// The phone's clock: null = the real one
let clock = null;
const RealDate = Date;
global.Date = class extends RealDate {
  constructor(...a) { super(...(a.length || !clock ? a : [RealDate.parse(clock)])); }
};
const stubs = {
  'react-native': { AppState: { addEventListener: () => ({ remove: () => {} }) } },
  axios: { post: async (url, body) => { v1.asked.push({ url, body }); if (v1.fail) throw new Error('Network Error'); return { data: { success: 1, data: { rizo_new: 0, cycles: v1.cycles } } }; } },
  '../constants/Config': { API_ENDPOINTS: { APP_FEATURES: 'features' } },
  react: { useState: (v) => [v, () => {}], useEffect: () => {}, useRef: (v) => ({ current: v }) },
  '@react-native-async-storage/async-storage': { getItem: async (k) => store.get(k) ?? null, setItem: async (k, v) => { store.set(k, v); } },
  './RevampApi': { WorkPeriodApi: { get: async () => { if (server.fail) throw new Error('Network Error'); return server.answer; } } },
  './CompanyFeatures': { rizoNewFor: async (id) => !!server.rizoNew[id] },
  './LocalDB': { getLocalUser: async () => ({ joining_date: '2026-08-10' }) },
};
const origLoad = Module._load;
Module._load = function (req, parent, ...r) { return req in stubs ? stubs[req] : origLoad.call(this, req, parent, ...r); };
const file = path.join(SRC, 'services', 'WorkPeriod.js');
const code = babel.transformFileSync(file, { presets: ['babel-preset-expo'], babelrc: false, configFile: false }).code;
const m = new Module(file, null); m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file)); m._compile(code, file);
const W = m.exports;

let passed = 0;
const check = async (name, fn) => { await fn(); passed += 1; console.log('PASS', name); };

// A 26th-25th cycle company: joined 10 Aug 2026, resignation approved with last working day 15 Jan 2027
const CYCLE = {
  today: '2026-12-04', joiningDate: '2026-08-10', lastWorkingDate: '2027-01-15',
  months: [
    { month: '2026-12', start: '2026-11-26', end: '2026-12-25' },
    { month: '2026-11', start: '2026-10-26', end: '2026-11-25' },
    { month: '2026-10', start: '2026-09-26', end: '2026-10-25' },
    { month: '2026-09', start: '2026-08-26', end: '2026-09-25' },
    { month: '2026-08', start: '2026-07-26', end: '2026-08-25' },
  ],
};

(async () => {
  await check('new-server company: the server answer is used and saved for offline', async () => {
    server.rizoNew.GRTL1 = true; server.answer = CYCLE;
    const p = await W.loadWorkPeriod({ user_id: 'GRTL1' });
    assert.equal(p.months.length, 5);
    assert.equal(W.currentPeriodMonth(p), '2026-12');
    assert.ok(store.get('work_period_GRTL1'));
    assert.equal(W.getActivePeriod().userId, 'GRTL1');
  });

  await check('attendance cycle: 26 Nov is in December, 25 Nov in November', async () => {
    const p = W.getActivePeriod();
    assert.equal(W.cycleMonthOf('2026-11-26', p), '2026-12');
    assert.equal(W.cycleMonthOf('2026-11-25 18:00:00', p), '2026-11');
    assert.equal(W.cycleMonthOf('2026-07-01', p), null); // not one of the employee's months
  });

  await check('NA days: before joining and after the last working date', async () => {
    const p = W.getActivePeriod();
    assert.equal(W.outsidePeriod('2026-08-09', p), true);
    assert.equal(W.outsidePeriod('2026-08-10', p), false);
    assert.equal(W.outsidePeriod('2027-01-15', p), false);
    assert.equal(W.outsidePeriod('2027-01-16', p), true);
    assert.equal(W.outsidePeriod('', p), false);
  });

  await check('date pickers and month selects stay inside the period', async () => {
    const p = W.getActivePeriod();
    assert.deepEqual(W.dateLimits(p), { minDate: '2026-08-10', maxDate: '2027-01-15' });
    assert.equal(W.monthAllowed('2026-07', p), false);
    assert.equal(W.monthAllowed('2026-08', p), true);
    assert.equal(W.monthAllowed('2027-01', p), true);
    assert.equal(W.monthAllowed('2027-02', p), false);
    assert.deepEqual(W.monthOptions(p).map((o) => o.label), ['December 2026', 'November 2026', 'October 2026', 'September 2026', 'August 2026']);
  });

  await check('offline: the saved answer is kept', async () => {
    server.fail = true;
    const p = await W.loadWorkPeriod({ user_id: 'GRTL1' });
    assert.equal(p.lastWorkingDate, '2027-01-15');
    server.fail = false;
  });

  await check('no approved exit: no end limit', async () => {
    server.answer = { ...CYCLE, lastWorkingDate: null };
    const p = await W.loadWorkPeriod({ user_id: 'GRTL1' });
    assert.equal(W.dateLimits(p).maxDate, undefined);
    assert.equal(W.outsidePeriod('2030-01-01', p), false);
    assert.equal(W.monthAllowed('2028-05', p), true);
  });

  await check('old-server company: calendar months back to the joining month from the saved profile', async () => {
    server.rizoNew.MPM1 = false;
    const p = await W.loadWorkPeriod({ user_id: 'MPM1' });
    assert.equal(p.joiningDate, '2026-08-10');
    assert.equal(p.lastWorkingDate, null);
    const last = p.months[p.months.length - 1];
    assert.ok(last.month >= '2026-08', `oldest listed month ${last.month} is not before joining`);
    assert.equal(p.months[0].start.slice(8), '01'); // calendar months
  });

  await check('a bad server answer is ignored (calendar months kept)', async () => {
    server.rizoNew.NEW2 = true; server.answer = { months: [{ month: 'x' }] };
    const p = await W.loadWorkPeriod({ user_id: 'NEW2' });
    assert.ok(p.months.length > 0 && /^\d{4}-\d{2}$/.test(p.months[0].month));
  });

  // Old-server company on a 26th-25th cycle; the API's list starts at next calendar month, as attendanceCycleMonths
  const OLD = [
    { month: '2027-01', start: '2026-12-26', end: '2027-01-25' },
    ...CYCLE.months,
    { month: '2026-07', start: '2026-06-26', end: '2026-07-25' },
  ];
  await check('old-server company: cycle months from the API, from today back to joining', async () => {
    v1.cycles = OLD;
    clock = '2026-12-25T10:00:00';
    let p = await W.loadWorkPeriod({ user_id: 'OLDA1' });
    assert.deepEqual(v1.asked[v1.asked.length - 1], { url: 'features', body: { user_id: 'OLDA1', cycles: 1 } });
    assert.deepEqual(p.months.map((x) => x.month), ['2026-12', '2026-11', '2026-10', '2026-09', '2026-08']);
    assert.ok(store.get('work_period_OLDA1'));
    // App left open: nothing is asked again on the 25th, January comes on the 26th
    const asked = v1.asked.length;
    await W.refreshIfNewCycle({ user_id: 'OLDA1' });
    assert.equal(v1.asked.length, asked);
    clock = '2026-12-26T00:05:00';
    await W.refreshIfNewCycle({ user_id: 'OLDA1' });
    p = W.getActivePeriod();
    assert.equal(W.currentPeriodMonth(p), '2027-01');
  });

  await check('the filter moves to a new cycle, but a chosen older month stays', async () => {
    const p = W.getActivePeriod();
    assert.equal(W.monthAfterPeriod(p, null, '2026-12'), '2027-01'); // first load
    assert.equal(W.monthAfterPeriod(p, '2026-12', '2026-12'), '2027-01');
    assert.equal(W.monthAfterPeriod(p, '2026-12', '2026-10'), '2026-10');
    assert.equal(W.monthAfterPeriod(p, '2026-12', '2025-01'), '2027-01'); // no longer listed
  });

  await check('Home asks for the cycle month of the shift date', async () => {
    assert.equal(await W.attendanceMonthOf('OLDA1', '2026-12-25'), '2026-12');
    assert.equal(await W.attendanceMonthOf('OLDA1', '2026-12-26'), '2027-01');
    // Another user's saved period (not loaded in this run), its newest cycle just over
    store.set('work_period_SAVED1', JSON.stringify({ ...CYCLE, userId: 'SAVED1' }));
    assert.equal(await W.attendanceMonthOf('SAVED1', '2026-12-25'), '2026-12');
    assert.equal(await W.attendanceMonthOf('SAVED1', '2026-12-27'), '2027-01');
    assert.equal(await W.attendanceMonthOf('NOBODY', '2026-12-27'), '2026-12'); // unknown: calendar month
  });

  await check('old-server company: API without cycles or offline', async () => {
    clock = '2027-01-26T09:00:00'; v1.fail = true;
    const p = await W.loadWorkPeriod({ user_id: 'OLDA1' });
    assert.equal(W.currentPeriodMonth(p), '2027-01'); // saved list over: calendar months, as before
    v1.fail = false; v1.cycles = undefined; clock = '2026-12-27T09:00:00';
    const q = await W.loadWorkPeriod({ user_id: 'OLDB1' });
    assert.equal(q.months[0].start, '2026-12-01');
    clock = null;
  });

  await check('isoDay reads DD-MM-YYYY and skips empty dates', async () => {
    assert.equal(W.isoDay('15-01-2027'), '2027-01-15');
    assert.equal(W.isoDay('0000-00-00'), '');
  });

  console.log(`\n${passed} work-period checks passed`);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
