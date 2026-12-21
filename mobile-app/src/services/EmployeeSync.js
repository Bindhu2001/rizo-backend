import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { API_ENDPOINTS } from '../constants/Config';
import { updateUserProfileLocal, getLoggedUser } from './LocalDB';
import { signOutApp, isSigningOut } from './SignOut';

const DEVICE_IMEI_KEY = 'DEVICE_IMEI';

const safeJson = (s) => { try { return JSON.parse(s); } catch (_) { return null; } };

// edited by Bindhu 18-12-2026: Reset Mobile Device (web Employee > Access) empties the server's device ID; the app
// only signed out on a DIFFERENT ID, so the reset phone stayed signed in (user 2026-12-18, issues 10-12).
// Now an empty server ID also signs out - but only once THIS check has seen the server hold this phone's id
// (deviceBoundKey, set when they match; the first Home open after sign-in does it). Not from the sign-in reply: the
// sign-in and this check can read different databases, and a company whose check never shows the saved id would be
// signed out on every open. So a login whose id this check never shows is never signed out by an empty one.
// One forced sign-out at a time (services/SignOut.js): Home's open + focus checks ran together and opened the sign-in
// page twice.
export const deviceBoundKey = (userId) => `device_bound_${String(userId || '').toUpperCase()}`;
export const DEVICE_BOUND_PREFIX = 'device_bound_';

// edited by Bindhu 19-12-2026: the latest details fetched this run (any screen), so a screen opened later (Profile)
// starts with them instead of the sign-in's copy and doesn't show the old name / photo first (user 2026-12-19)
let latestDetails = null;
const sameUser = (a, b) => String(a || '').toUpperCase() === String(b || '').toUpperCase();
/** The user object with the latest fetched details over it (as it is when none were fetched for this user) */
export const withLatestDetails = (user) => {
  if (!user?.user_id || !latestDetails || !sameUser(latestDetails.user_id, user.user_id)) return user;
  return { ...user, ...latestDetails };
};
/** Sign-out: the next employee starts fresh */
export const forgetLatestDetails = () => { latestDetails = null; };

/** When the server was last asked about this phone (services/DeviceGuard.js spaces its checks by it) */
export const lastDeviceCheck = { at: 0 };

// What the sign-in page says after a forced sign-out — edited by Bindhu 21-12-2026
const RESET_NOTICE = 'Your mobile device was reset by the admin. Please sign in again.';
const OTHER_PHONE_NOTICE = 'Your login is now used on another phone, so you have been signed out here.';

// Signs out when the server no longer holds this phone's ID (another phone's, or emptied by Reset Device).
// data: get_employee_full_details' record. true = signed out (or nobody is signed in any more): stop there.
const signOutIfDeviceLost = async (user, data, navigation) => {
  const deviceImei = await AsyncStorage.getItem(DEVICE_IMEI_KEY);
  const rawImei = data.imei;
  let serverImei = null;
  if (rawImei != null) {
    if (typeof rawImei === 'object' && rawImei.imei_number) {
      serverImei = String(rawImei.imei_number);
    } else if (typeof rawImei === 'string' || typeof rawImei === 'number') {
      serverImei = String(rawImei);
    }
  }
  // The server sent the field, empty: the device was reset (an older server that leaves it out = nothing known)
  const serverEmpty = (typeof rawImei === 'string' && rawImei.trim() === '')
    || (rawImei && typeof rawImei === 'object' && 'imei_number' in rawImei && String(rawImei.imei_number ?? '').trim() === '');
  if (serverImei === '') serverImei = null;

  if (deviceImei && serverImei && deviceImei === serverImei) {
    await AsyncStorage.setItem(deviceBoundKey(user.user_id), '1').catch(() => {});
  }
  const mismatch = !!(deviceImei && serverImei && deviceImei !== serverImei);
  const reset = !!(deviceImei && serverEmpty
    && (await AsyncStorage.getItem(deviceBoundKey(user.user_id)).catch(() => null)) === '1');
  if (!mismatch && !reset) return false;

  // Another check already signing out, or already signed out (a second check coming back late): nothing more
  // The app's one sign-out (services/SignOut.js): a second check meanwhile joins it, so the sign-in page opens
  // once. A check coming back after it finished finds nobody (or someone else) signed in and does nothing.
  if (!isSigningOut()) {
    const signedIn = await getLoggedUser().catch(() => null);
    if (String(signedIn?.user_id || '').toUpperCase() !== String(user.user_id).toUpperCase()) return true;
  }
  console.log(reset ? '[Sync] device reset by admin — forcing logout' : '[Sync] IMEI mismatch — forcing logout');
  await signOutApp(navigation, user.user_id, reset ? RESET_NOTICE : OTHER_PHONE_NOTICE);
  return true;
};

/** Only the device check, for services/DeviceGuard.js: nothing on the phone is updated. No answer = nothing happens. */
export const checkDevice = async (user, navigation) => {
  if (!user?.user_id) return;
  lastDeviceCheck.at = Date.now();
  const url = `${API_ENDPOINTS.GET_EMPLOYEE_FULL_DETAILS}?user_id=${encodeURIComponent(user.user_id)}`;
  try {
    const res = await axios.post(url, null, { timeout: 8000 });
    const body = typeof res.data === 'string' ? safeJson(res.data) : res.data;
    if (!(body?.success == 1 || body?.success === 'true') || !body?.data || typeof body.data !== 'object') return;
    await signOutIfDeviceLost(user, body.data, navigation);
  } catch (e) {
    console.log('[Sync] device check: no answer:', e.message);
  }
};

// Fetches the latest employee record from the server.
// Always returns full profile data (name, designation, etc.).
// If skipImeiCheck is false (default), also validates the IMEI:
//   - If IMEI mismatches → clears session and redirects to Login.
//
// Returns:
//   updated user object on success (even if IMEI check is skipped)
//   null on network failure
//   null after triggering a forced logout on IMEI mismatch
export const syncEmployeeDetails = async (user, navigation, skipImeiCheck = false) => {
  if (!user?.user_id) {
    console.log('[Sync] aborted — no user_id on input');
    return null;
  }
  const url = `${API_ENDPOINTS.GET_EMPLOYEE_FULL_DETAILS}?user_id=${encodeURIComponent(user.user_id)}`;
  console.log('[Sync] POST', url);
  if (!skipImeiCheck) lastDeviceCheck.at = Date.now();
  try {
    const res = await axios.post(url, null, { timeout: 8000 });
    console.log('[Sync] HTTP', res.status, 'for', user.user_id);
    const body = typeof res.data === 'string' ? safeJson(res.data) : res.data;
    const s = body?.success ?? body?.status;
    const ok = s === 1 || s === true || s === '1' || s === 'true';
    // Accept body.data OR fall back to body itself if name lives at the root.
    const data = (body?.data && typeof body.data === 'object') ? body.data
                 : (body?.name ? body : null);
    if (!ok || !data) {
      console.log('[Sync] get_employee_full_details rejected', {
        success: s,
        message: body?.message,
        keys: body ? Object.keys(body).slice(0, 10) : null,
        raw: typeof res.data === 'string' ? res.data.slice(0, 300) : JSON.stringify(res.data).slice(0, 300),
      });
      return null;
    }
    console.log('[Sync] got details for', user.user_id, '→ name:', data.name, '| designation:', data.designation, '| joining:', data.joining_date);

    // ── IMEI check (only when not skipped, e.g. on HomeScreen) ──────────────
    if (!skipImeiCheck && await signOutIfDeviceLost(user, data, navigation)) return null;

    // ── Build updated user object ────────────────────────────────────────────
    const updatedUser = {
      ...user,
      ...data,
      name: data.name || user.name,
      employee_name: data.name || data.employee_name || user.employee_name,
    };
    // Only the profile fields (never the password or session fields of the user object)
    const { imei: _imei, password: _pw, ...details } = data;
    latestDetails = { ...details, user_id: user.user_id, name: updatedUser.name, employee_name: updatedUser.employee_name };

    // Persist to local SQLite so offline and other screens get fresh data
    try {
      await updateUserProfileLocal(user.user_id, updatedUser);
    } catch (e) {
      console.log('[Sync] Local DB update skipped:', e.message);
    }

    return updatedUser;
  } catch (e) {
    console.log('[Sync] Network error:', e.message);
    return null;
  }
};

