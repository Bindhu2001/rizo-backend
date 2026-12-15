import * as Location from 'expo-location';
import { getRecentFix, rememberFix } from './PunchPrefetch';

// iPhone location for a customer visit step (Start, Step In, Step Out — screens/VisitsScreen.js).
// Started and stepped in at the same place, the iPhone saved two different points — the fix taken when the app
// opens and iOS's cached one are often 65 m to over 1 km off — so the report showed travel (1.51 km) for a visit
// that never moved (user 2026-12-15). So on iPhone a fix is used only when accurate to GOOD_FIX_M: a recent one
// that is, else the GPS is watched for up to IOS_FIX_WAIT_MS for one that is, else the most accurate fix received
// in that time. The phone's old last-known place is used only when no fix came in at all.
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

export const iosVisitFix = async () => {
  const recent = await getRecentFix();
  if (isGoodFix(recent)) return recent;
  const watched = await bestIosFix();
  if (watched && isGoodFix(watched)) rememberFix(watched); // the next step within 60 s saves the very same point
  // Nothing accurate: the more accurate of what came in
  const candidates = [watched, recent].filter((l) => l?.coords);
  if (candidates.length) return candidates.sort((a, b) => fixError(a) - fixError(b))[0];
  try { return await Location.getLastKnownPositionAsync(); } catch (_) { return null; }
};
