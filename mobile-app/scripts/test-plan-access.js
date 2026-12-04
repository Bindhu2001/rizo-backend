// Company plan in the app (services/MenuAccess.js): runs the REAL loadMenuAccess / menuStatus / planBlock / planLock /
// notificationShown with the server calls faked — newapp/allocate_menus (Menu Allocation) and rizo-revamp
// api/mobile/plan-access ({ lock, items }).
// Run: node scripts/test-plan-access.js
const path = require('path');
const Module = require('module');
const assert = require('assert');

const SRC = path.join(__dirname, '..', 'src');
const babel = require(path.join(__dirname, '..', 'node_modules', '@babel', 'core'));

// ---- fakes
const store = new Map();
const server = { menus: {}, menusFail: false, plan: {}, lock: null, planFail: false, rizoNew: {} };
const stubs = {
  react: { useState: () => [null, () => {}], useEffect: () => {} },
  axios: { post: async (_url, body) => {
    if (server.menusFail) throw Object.assign(new Error('Network Error'), { request: {} });
    return { data: { success: 1, data: {}, menus: server.menus[body.user_id] || {} } };
  } },
  '@react-native-async-storage/async-storage': { getItem: async (k) => store.get(k) ?? null, setItem: async (k, v) => { store.set(k, v); } },
  '../constants/Config': { API_ENDPOINTS: { ALLOCATE_MENUS: 'menus' } },
  './RevampApi': { PlanAccessApi: { get: async () => {
    if (server.planFail) throw Object.assign(new Error('Network Error'), { request: {} });
    return { lock: server.lock, items: server.plan };
  } } },
  './CompanyFeatures': { rizoNewFor: async (id) => !!server.rizoNew[id] },
};
const origLoad = Module._load;
Module._load = function (req, parent, ...r) { return req in stubs ? stubs[req] : origLoad.call(this, req, parent, ...r); };
const file = path.join(SRC, 'services', 'MenuAccess.js');
const code = babel.transformFileSync(file, { presets: ['babel-preset-expo'], babelrc: false, configFile: false }).code;
const m = new Module(file, null); m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file)); m._compile(code, file);
const { loadMenuAccess, menuStatus, planBlock, planLock, menusKnown, notificationShown, opens, BLURRED_MESSAGE, BLURRED_NOTE } = m.exports;

// the menus last saved for a user (what every screen's useMenuAccess gets)
const cached = (id) => JSON.parse(store.get(`menu_access_${id}`) || 'null');
const status = (id, key, route = 'X') => menuStatus(cached(id), { key, route });

let passed = 0;
const check = (name, fn) => fn().then(() => { passed += 1; console.log('PASS', name); });

(async () => {
  const ALL_Y = { 'requests.leave': 'Y', 'requests.expenses': 'Y', 'customer-visits': 'Y', 'approvals.leave': 'Y', 'approvals.expense': 'N' };

  await check('Lock: plan without Customer Visit Report -> Client Visit locked "Not in your plan", the rest open', async () => {
    server.menus.GRTL1 = ALL_Y; server.rizoNew.GRTL1 = true;
    server.plan = { 'customer-visits': 'not-in-plan', 'requests.leave': null, salary: null, announcements: null };
    await loadMenuAccess('GRTL1');
    assert.equal(status('GRTL1', 'customer-visits', 'Visits'), 'plan');
    assert.equal(status('GRTL1', 'requests.leave'), 'on');
    assert.equal(planBlock(cached('GRTL1'), 'salary'), null);
    assert.equal(planLock(cached('GRTL1')), null);
    assert.equal(BLURRED_NOTE.plan, 'Not in your plan');
    assert.match(BLURRED_MESSAGE.plan.message, /not in your plan/);
  });

  await check('plan wins over a Menu Allocation tick; a menu switched off stays "off" when the plan allows it', async () => {
    server.plan = { 'requests.expenses': 'not-in-plan' };
    await loadMenuAccess('GRTL1');
    assert.equal(status('GRTL1', 'requests.expenses'), 'plan'); // ticked Y, but not in the plan
    assert.equal(status('GRTL1', 'approvals.expense'), 'off'); // plan allows, Menu Allocation off
    assert.equal(status('GRTL1', 'customer-visits', 'Visits'), 'on'); // the plan now gives it
  });

  await check('View only: the item opens with status "view"; Menu Allocation off still wins', async () => {
    server.plan = { 'requests.leave': 'view-only', 'approvals.expense': 'view-only', attendance: 'view-only', 'hr-connect': 'view-only' };
    await loadMenuAccess('GRTL1');
    assert.equal(status('GRTL1', 'requests.leave'), 'view');
    assert.ok(opens(status('GRTL1', 'requests.leave')));
    assert.equal(status('GRTL1', 'approvals.expense'), 'off'); // switched off for this employee
    assert.equal(planBlock(cached('GRTL1'), 'attendance'), 'view');
    assert.equal(BLURRED_NOTE.view, 'View only · not in your plan');
  });

  await check('My Salary switched off in Standard Menus -> Salary "off"; Attendance (Register) locked by the plan', async () => {
    server.plan = { salary: 'menu-off', attendance: 'not-in-plan' };
    await loadMenuAccess('GRTL1');
    assert.equal(planBlock(cached('GRTL1'), 'salary'), 'off');
    assert.equal(planBlock(cached('GRTL1'), 'attendance'), 'plan');
  });

  await check('no plan / plan ended: the whole app locks (planLock); menus stay as they were', async () => {
    server.plan = {}; server.lock = 'no-plan';
    await loadMenuAccess('GRTL1');
    assert.equal(planLock(cached('GRTL1')), 'no-plan');
    server.lock = 'plan-ended';
    await loadMenuAccess('GRTL1');
    assert.equal(planLock(cached('GRTL1')), 'plan-ended');
    assert.ok(menusKnown(cached('GRTL1')));
  });

  await check('offline: the last lock is kept (menus and plan calls both failing)', async () => {
    server.menusFail = true; server.planFail = true;
    await loadMenuAccess('GRTL1');
    assert.equal(planLock(cached('GRTL1')), 'plan-ended');
    server.menusFail = false;
    await loadMenuAccess('GRTL1'); // menus back, plan still failing: plan kept
    assert.equal(planLock(cached('GRTL1')), 'plan-ended');
    server.planFail = false;
  });

  await check('plan renewed: lock and item locks cleared on the next load ("Check again")', async () => {
    server.lock = null; server.plan = { 'customer-visits': null, 'requests.leave': null, salary: null };
    await loadMenuAccess('GRTL1');
    assert.equal(planLock(cached('GRTL1')), null);
    assert.equal(status('GRTL1', 'requests.leave'), 'on');
    assert.deepEqual(cached('GRTL1').__plan, { lock: null, items: {} });
  });

  await check('old-server company: plan never asked, Menu Allocation alone', async () => {
    server.menus.MPM1 = ALL_Y; server.rizoNew.MPM1 = false;
    server.lock = 'no-plan'; server.plan = { 'customer-visits': 'not-in-plan' };
    await loadMenuAccess('MPM1');
    assert.equal(status('MPM1', 'customer-visits', 'Visits'), 'on');
    assert.equal(planLock(cached('MPM1')), null);
    assert.equal(cached('MPM1').__plan, null);
    server.lock = null;
  });

  await check('first load with Menu Allocation unreachable: item locks wait for the menus, a whole-app lock does not', async () => {
    server.menusFail = true; server.rizoNew.NEW1 = true; server.plan = { 'customer-visits': 'not-in-plan' };
    await loadMenuAccess('NEW1');
    assert.equal(cached('NEW1'), null); // Approvals tab not hidden on a plan alone
    server.rizoNew.NEW2 = true; server.lock = 'no-plan';
    await loadMenuAccess('NEW2');
    assert.equal(planLock(cached('NEW2')), 'no-plan');
    assert.equal(menusKnown(cached('NEW2')), false);
    server.menusFail = false; server.lock = null;
    await loadMenuAccess('NEW1');
    assert.equal(status('NEW1', 'customer-visits', 'Visits'), 'plan');
  });

  await check('Notifications: a locked menu\'s notifications are hidden, view only ones shown, others always', async () => {
    const menus = { __plan: { lock: null, items: { 'requests.leave': 'not-in-plan', 'requests.expenses': 'view-only' } } };
    assert.equal(notificationShown(menus, 'leave_12_APPROVED'), false);
    assert.equal(notificationShown(menus, 'exp_4_REJECTED'), true);
    assert.equal(notificationShown(menus, 'reg_9_APPROVED'), true);
    assert.equal(notificationShown(menus, 'shift_reminder_2026'), true);
    assert.equal(notificationShown(null, 'leave_1_APPROVED'), true);
  });

  console.log(`\n${passed} plan-access checks passed`);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
