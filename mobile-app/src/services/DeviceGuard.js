import { AppState } from 'react-native';
import { getLoggedUser } from './LocalDB';
import { checkDevice, lastDeviceCheck } from './EmployeeSync';
import { isSigningOut } from './SignOut';

// One phone per login (added by Bindhu 21-12-2026; user 2026-12-21: after Reset Mobile Device the first phone stayed
// signed in, next to the new one, until it was refreshed). Anything done in the app asks the server whether this
// phone's device ID is still the one saved for the login; if not, the phone is signed out (services/EmployeeSync.js):
//   - any touch, anywhere (a tap, a swipe)      -> onUserAction, at most every ACTION_GAP_MS
//   - opening any page                          -> onPageOpened, at most every PAGE_GAP_MS
//   - the website's Reset Device (silent push)  -> onDeviceReset, at once
//   - the app open and nobody touching it       -> every IDLE_MS
// A touch inside the gap is not lost: one check runs when the gap ends. Offline or no answer = nothing happens, and
// the next action asks again. Not on the signed-out pages (the sign-in itself saves the device ID).

const ACTION_GAP_MS = 10 * 1000;
const PAGE_GAP_MS = 3 * 1000;
const IDLE_MS = 30 * 1000;
const SIGNED_OUT_SCREENS = ['Splash', 'Welcome', 'Login', 'Signup', 'ForgotPassword'];

let navigationRef = null; // App.js's ref (null while only a background task runs: the session is just cleared)
let running = null;
let again = null; // timer of the check waiting for the gap to end

const currentScreen = () => {
  try { return navigationRef?.current?.getCurrentRoute?.()?.name || null; } catch (_) { return null; }
};

/** Asks the server now. A call while one is running joins it. Never throws. */
export const checkDeviceNow = () => {
  if (running) return running;
  if (isSigningOut() || SIGNED_OUT_SCREENS.includes(currentScreen())) return Promise.resolve();
  if (again) { clearTimeout(again); again = null; }
  running = (async () => {
    try {
      const user = await getLoggedUser();
      if (user?.user_id) await checkDevice(user, navigationRef);
    } catch (e) {
      console.log('[DeviceGuard] check failed:', e?.message);
    } finally {
      running = null;
    }
  })();
  return running;
};

/** The website reset the device: an answer already on its way may be from before that, so it is asked again after it */
export const onDeviceReset = () => (running ? running.then(checkDeviceNow) : checkDeviceNow());

const checkAfterGap = (gap) => {
  if (again) return;
  const wait = running ? gap : lastDeviceCheck.at + gap - Date.now();
  if (wait <= 0) { checkDeviceNow(); return; }
  again = setTimeout(() => { again = null; checkDeviceNow(); }, wait);
};

export const onUserAction = () => checkAfterGap(ACTION_GAP_MS);

export const onPageOpened = () => {
  // A check waiting for the longer touch gap gives way to the page's own, shorter one
  if (again) { clearTimeout(again); again = null; }
  checkAfterGap(PAGE_GAP_MS);
};

/** Once, from App.js. Returns the stop function. */
export const startDeviceGuard = (ref) => {
  navigationRef = ref;
  const timer = setInterval(() => {
    if (AppState.currentState === 'active' && Date.now() - lastDeviceCheck.at >= IDLE_MS - 1000) checkDeviceNow();
  }, IDLE_MS);
  return () => {
    clearInterval(timer);
    if (again) { clearTimeout(again); again = null; }
  };
};
