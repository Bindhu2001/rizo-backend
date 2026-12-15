import * as Location from 'expo-location';
import { getRecentFix, rememberFix } from './PunchPrefetch';

// iPhone location for a customer visit step (Start, Step In, Step Out — screens/VisitsScreen.js).
// Started and stepped in at the same place, the iPhone saved two different points — the fix taken when the app
// opens and iOS's cached one are often 65 m to over 1 km off — so the report showed travel (1.51 km) for a visit
// that never moved (user 2026-12-15). So on iPhone the GPS is watched for up to IOS_FIX_WAIT_MS for a fix accurate to
// GOOD_FIX_M, else the most accurate fix received in that time (or a recent one, if more accurate). The phone's old
// last-known place is used only when no fix came in at all.
// Android keeps its own way (its fused location is accurate straight away).

export const GOOD_FIX_M = 50;
export const IOS_FIX_WAIT_MS = 10000;

export const isGoodFix = (loc) => Number.isFinite(loc?.coords?.accuracy) && loc.coords.accuracy <= GOOD_FIX_M;
const fixError = (loc) => (Number.isFinite(loc?.coords?.accuracy) ? loc.coords.accuracy : Infinity);

// Watches the GPS until a fix is accurate to GOOD_FIX_M or IOS_FIX_WAIT_MS passes: that fix, the most accurate one
// received, or null when none came.
export const bestIosFix = () => new Promise((resolve) => {
  let best = null;
  let sub = null;
  let done = false;
  let timer = null;
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    try { if (sub) sub.remove(); } catch (_) {}
    resolve(best);
  };
  timer = setTimeout(finish, IOS_FIX_WAIT_MS);
  Location.watchPositionAsync(
    { accuracy: Location.Accuracy.Highest, timeInterval: 1000, distanceInterval: 0 },
    (loc) => {
      if (!loc?.coords) return;
      if (!best || fixError(loc) < fixError(best)) best = loc;
      if (isGoodFix(loc)) finish();
    },
  ).then((s) => {
    sub = s;
    if (done) { try { s.remove(); } catch (_) {} }
  }).catch(() => finish());
});

// edited by Bindhu 15-12-2026: every step takes its own fresh fix, as on Android. A recent accurate fix (up to 60 s
// old) was used again, so a step made within a minute of the last saved the very same point and a real small move
// (20 m) showed 0 km (user 2026-12-15). The website now shows a move under 100 m as its straight-line distance
// without asking Google, so GPS drift at one spot no longer becomes a 1.51 km road distance.
export const iosVisitFix = async () => {
  const recent = await getRecentFix(); // only a fallback now, when the GPS gives nothing accurate
  const watched = await bestIosFix();
  if (watched && isGoodFix(watched)) {
    rememberFix(watched); // a punch made just after can still use it
    return watched;
  }
  // Nothing accurate: the more accurate of what came in
  const candidates = [watched, recent].filter((l) => l?.coords);
  if (candidates.length) return candidates.sort((a, b) => fixError(a) - fixError(b))[0];
  try { return await Location.getLastKnownPositionAsync(); } catch (_) { return null; }
};
