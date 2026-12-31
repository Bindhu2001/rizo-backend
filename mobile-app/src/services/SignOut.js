import React, { useEffect, useState } from 'react';
import { View, ActivityIndicator, StyleSheet } from 'react-native';
import { clearUserSession } from './LocalDB';
import NotificationManager from './NotificationManager';
import { auditSignOut } from './AuditTrail';
import { resetPhotos } from './photoSource';
import { forgetLatestDetails } from './EmployeeSync';
import { Text } from '../components/AppText';
import { closePopups, allowPopups } from '../components/AppModal';

// The app's one sign-out (added by Bindhu 18-12-2026): Profile > Sign Out, the sign-out after a password reset, the
// plan-lock screen, the Terms "Disagree", the splash (Terms still to agree, offline) and the device check
// (services/EmployeeSync.js) all come here.
// It runs once however often it is asked for: recording "signed out" and removing the push token can take a few
// seconds, and a second tap meanwhile ran a second sign-out, so the sign-in page slid in twice (user 2026-12-18).
// While it runs a "Signing out…" cover takes every tap (SigningOutCover, in App.js). It ends on the sign-in page as
// the only page (no Back to the old pages). Offline parts fail quietly.

let running = null;
const listeners = new Set();
const publish = (on) => listeners.forEach((l) => l(on));

// The root navigator (Login is there), from any screen's navigation, or the app's navigationRef
const rootOf = (navigation) => {
  let root = navigation?.current || navigation;
  while (root?.getParent?.()) root = root.getParent();
  return root;
};

/**
 * Signs out and opens the sign-in page. A call while one is running joins it (nothing runs twice).
 * notice: why, said on the sign-in page (a forced sign-out: the device was reset / taken over) — 21-12-2026
 * fromSplash: the splash's offline message — the sign-in page fades in, no slide (App.js afterSplash) — 22-12-2026
 */
export const signOutApp = (navigation, userId, notice, fromSplash = false) => {
  if (running) return running;
  publish(true);
  running = (async () => {
    // edited by Bindhu 31-12-2026: the keyboard and any open popup (a form, its month list) close first; on an iPhone a
    // popup still open while the sign-in page came left that page untouchable (components/AppModal.js)
    const popupsClosed = closePopups().catch(() => {});
    try { await auditSignOut(); } catch (_) {}
    try { await NotificationManager.unregisterToken(userId); } catch (_) {}
    try { await clearUserSession(); } catch (_) {}
    // edited by Bindhu 19-12-2026: the saved own photo and latest details go too (the next employee starts fresh)
    try { await resetPhotos(); } catch (_) {}
    forgetLatestDetails();
    await popupsClosed;
    try {
      const params = { ...(notice ? { notice } : {}), ...(fromSplash ? { fromSplash: true } : {}) };
      rootOf(navigation)?.reset?.({ index: 0, routes: [{ name: 'Login', params: Object.keys(params).length ? params : undefined }] });
    } catch (e) {
      console.log('[SignOut] open Login failed:', e?.message);
    }
  })().finally(() => {
    // The cover stays until the sign-in page has slid in; its "Signed out" message opens only then (allowPopups)
    setTimeout(() => { running = null; publish(false); allowPopups(); }, 600);
  });
  return running;
};

export const isSigningOut = () => !!running;

/** Full-screen "Signing out…" while a sign-out runs (taps on the page under it are ignored) */
export const SigningOutCover = () => {
  const [on, setOn] = useState(!!running);
  useEffect(() => {
    listeners.add(setOn);
    setOn(!!running);
    return () => { listeners.delete(setOn); };
  }, []);
  if (!on) return null;
  return (
    <View style={s.cover} accessibilityLabel="Signing out">
      <View style={s.box}>
        <ActivityIndicator color="#FFF" size="large" />
        <Text style={s.text}>Signing out…</Text>
      </View>
    </View>
  );
};

const s = StyleSheet.create({
  cover: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'center', alignItems: 'center', zIndex: 9999, elevation: 9999 },
  box: { backgroundColor: 'rgba(17,24,39,0.92)', borderRadius: 18, paddingVertical: 22, paddingHorizontal: 30, alignItems: 'center' },
  text: { color: '#FFF', fontSize: 15, fontWeight: '700', marginTop: 12 },
});
