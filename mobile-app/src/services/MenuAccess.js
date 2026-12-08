import { useEffect, useState } from 'react';
import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { API_ENDPOINTS } from '../constants/Config';
import { PlanAccessApi } from './RevampApi';
import { rizoNewFor } from './CompanyFeatures';
import { onTermsVersion } from './TermsConsent';

// The Requests / Approvals menus, from newapp/allocate_menus `menus` — the same on both servers (OVH legacy menus,
// DigitalOcean rizo-revamp menus), one state per menu key:
//   Y  = on for this employee
//   N  = switched off for this employee (Menu Allocation), or no team to approve for
//   NA = this company's server has no such menu
// Kept per user in AsyncStorage so the tabs come up the same offline. An older server sends only `data` (the two
// approval menus); every request menu then stays open, as it always has been.
//
// The company's plan (new-server companies only, rizo-revamp api/mobile/plan-access, lib/appPlanAccess.ts), kept
// with the menus under `__plan` = { lock, items }:
//   lock  'no-plan' / 'plan-ended': the whole app shows the "no active plan" screen (components/PlanLockScreen.js),
//         Check In / Out included
//   items by the app's menu keys: 'not-in-plan' locks the item whatever Menu Allocation says (plan control Lock);
//         'view-only' opens it but nothing can be applied / submitted / approved in it (plan control View only);
//         'menu-off' = the employee's Standard Menu has it switched off (My Salary)
// Old-server companies have no `__plan`: Menu Allocation alone, as before.

const cacheKey = (userId) => `menu_access_${userId}`;

let current = { userId: null, menus: null };
const listeners = new Set();

const publish = (userId, menus) => {
  current = { userId, menus };
  listeners.forEach((l) => l(current));
};

const menusOf = (body) => {
  if (body?.menus) return body.menus;
  const data = body?.data || {};
  return {
    'approvals.leave': data['Team Leave Requests'] === 'Y' ? 'Y' : 'N',
    'approvals.regularisation': data['Approve/Reject Regularisation'] === 'Y' ? 'Y' : 'N',
  };
};

export const loadMenuAccess = async (userId) => {
  if (!userId) return;
  if (current.userId !== userId) {
    let cached = null;
    try { cached = JSON.parse((await AsyncStorage.getItem(cacheKey(userId))) || 'null'); } catch (_) {}
    publish(userId, cached);
  }
  // Menus and plan asked side by side; either failing (offline, older server) keeps its last saved answer
  const [menusRes, planRes] = await Promise.allSettled([
    axios.post(API_ENDPOINTS.ALLOCATE_MENUS, { user_id: userId }, { timeout: 12000 }),
    loadPlan(userId),
  ]);
  const before = current.userId === userId ? current.menus : null;
  let menus = before ? { ...before } : null;
  const res = menusRes.status === 'fulfilled' ? menusRes.value : null;
  if (res?.data && (res.data.success == 1 || res.data.success === true)) {
    menus = { ...menusOf(res.data), __plan: before?.__plan };
    // The Terms & Privacy version to have agreed to rides on this reply (services/TermsConsent.js) — no extra call
    onTermsVersion(userId, res.data.terms_version).catch(() => {});
  }
  const plan = planRes.status === 'fulfilled' ? planRes.value : undefined;
  if (plan !== undefined) {
    // On top of known menus: a plan alone would read as "no approval menus" (App.js hides the Approvals tab).
    // A whole-app lock is kept even then — it doesn't need the menus.
    if (menus) menus = { ...menus, __plan: plan };
    else if (plan?.lock) menus = { __plan: plan, __menusUnknown: true };
  }
  if (!menus || JSON.stringify(menus) === JSON.stringify(before)) return;
  publish(userId, menus);
  try { await AsyncStorage.setItem(cacheKey(userId), JSON.stringify(menus)); } catch (_) {}
};

const ITEM_BLOCKS = ['not-in-plan', 'view-only', 'menu-off'];

// The plan for this user's company: { lock, items: { key: block } } (only the blocked items), null for an
// old-server company, undefined when it couldn't be asked (keep the saved answer)
const loadPlan = async (userId) => {
  if (!(await rizoNewFor(userId))) return null;
  try {
    const body = await PlanAccessApi.get();
    const items = body?.items;
    if (!items || typeof items !== 'object') return undefined;
    const blocked = {};
    for (const [key, block] of Object.entries(items)) if (ITEM_BLOCKS.includes(block)) blocked[key] = block;
    const lock = body.lock === 'no-plan' || body.lock === 'plan-ended' ? body.lock : null;
    return { lock, items: blocked };
  } catch (_) {
    return undefined;
  }
};

// The menus of this user, updated whenever any screen reloads them (null until known)
export const useMenuAccess = (userId) => {
  const [menus, setMenus] = useState(current.userId === userId ? current.menus : null);
  useEffect(() => {
    const listener = (c) => { if (c.userId === userId) setMenus(c.menus); };
    listeners.add(listener);
    if (current.userId === userId) setMenus(current.menus);
    return () => { listeners.delete(listener); };
  }, [userId]);
  return menus;
};

/** The menus last loaded (for code outside a screen, e.g. opening a notification) */
export const currentMenus = (userId) => (current.userId === userId ? current.menus : null);

/** 'no-plan' / 'plan-ended' while the whole app is locked by the company's plan, else null */
export const planLock = (menus) => {
  const l = menus?.__plan?.lock;
  return l === 'no-plan' || l === 'plan-ended' ? l : null;
};

/** Whether the Approvals tab can be judged from these menus (a lock-only answer has no menus) */
export const menusKnown = (menus) => !!menus && !menus.__menusUnknown;

// What the app does with a menu item: 'on' opens it; 'view' opens it view only (not in the plan, plan control View
// only); 'soon' (no screen in this app version, or not on this server), 'plan' (not in the company's plan) and
// 'off' (switched off for this employee) show it blurred. Not known yet: request menus stay open, approval menus
// wait for the server.
export const menuStatus = (menus, item) => {
  if (!item.route) return 'soon';
  const plan = planBlock(menus, item.key);
  if (plan === 'plan' || plan === 'off') return plan;
  const state = menus?.[item.key];
  if (state === 'N') return 'off';
  if (state === 'NA') return 'soon';
  if (state !== 'Y' && item.key.startsWith('approvals.')) return 'off';
  return plan === 'view' ? 'view' : 'on';
};

/** What the company's plan does to this item: 'plan' (locked), 'view' (opens view only), 'off' (the employee's
 *  Standard Menu has it off), else null. For items that are not menu rows too: the Attendance and Salary tiles,
 *  Client Visit, Announcements, the HR Connect button, Assets & Documents. */
export const planBlock = (menus, key) => {
  const b = menus?.__plan?.items?.[key];
  return b === 'not-in-plan' ? 'plan' : b === 'view-only' ? 'view' : b === 'menu-off' ? 'off' : null;
};

// A saved notification (its ref: leave_<id>_<status>, reg_…, exp_…, ann_<id>) by the menu it belongs to
const NOTIFICATION_MENU = { leave: 'requests.leave', reg: 'requests.regularization', exp: 'requests.expenses', ann: 'announcements' };

/** Whether the Notifications screen lists this notification: not when its menu is locked by the plan (view only
 *  still lists it — it can be read). Anything else (shift reminders, …) always. */
export const notificationShown = (menus, ref) => {
  const key = NOTIFICATION_MENU[String(ref || '').split('_')[0]];
  return !key || planBlock(menus, key) !== 'plan';
};

/** Opens (on or view only) */
export const opens = (status) => status === 'on' || status === 'view';

export const BLURRED_MESSAGE = {
  soon: { title: 'Coming soon', message: 'This will be available in the next version of the app.' },
  off: { title: 'Not enabled', message: 'This menu is not enabled for you. Please contact HR.' },
  plan: { title: 'Not in your plan', message: 'This feature is not in your plan. Please contact HR.' },
};

// The short line under a blurred (or view-only) menu row
export const BLURRED_NOTE = {
  soon: 'Coming in the next version',
  off: 'Not enabled for you',
  plan: 'Not in your plan',
  view: 'View only · not in your plan',
};

// Tapping Apply / Submit / Approve in a view-only item
export const VIEW_ONLY_MESSAGE = {
  title: 'View only',
  message: 'This is not in your plan, so you can only view it. Please contact HR.',
};
