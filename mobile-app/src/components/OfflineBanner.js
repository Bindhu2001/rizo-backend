import React, { useState, useEffect, useContext, useRef } from 'react';
import { View, StyleSheet, Animated, Platform, TouchableOpacity } from 'react-native';
import { Text } from './AppText';
import * as Network from 'expo-network';
import { CommonActions, StackActions } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WifiOff, Home, LogIn } from 'lucide-react-native';
import { COLORS, SHADOWS, moderateScale } from './Theme';
import { useTheme } from './ThemeContext';
import { getLoggedUser } from '../services/LocalDB';
import SyncService from '../services/SyncService';

// edited by Bindhu 15-12-2026: the "No Internet Connection" screen is part of each page now (App.js screenLayout →
// OfflinePageLayout below), so it slides in from the right with the page and out to the right on Back, like any page,
// online or offline (user 2026-12-15). Before, it lay over the whole app and just appeared / vanished at once while
// the page under it slid. OfflineBanner keeps checking the network and shows the red / green bar.

/** 'online' | 'offline' | 'restored' (the green "We are back !" for 2 s), from OfflineBanner (App.js) */
export const OfflineStatusContext = React.createContext('online');

/** Set by App.js's TabNavigator: slide from the open bottom tab back to Home (true if it did) — edited by Bindhu 16-12-2026 */
export const tabBackToHome = { current: null };
/** Set by App.js's TabNavigator: open a bottom tab — offline from Home it slides in from the right (true if it did) */
export const tabOpenFromHome = { current: null };

const BAR_SCREENS = ['HomeTab'];
// edited by Bindhu 18-12-2026: Login and Welcome too — signed out and offline, the Login page shows (no box); tapping
// Login says "You are offline. Please connect to the internet and sign in." (LoginScreen). Before, the box covered it
// and its Back to Home opened Home with nobody signed in.
const SILENT_SCREENS = ['Visits', 'Splash', 'Welcome', 'Login'];
// Signed-out pages that need the internet: the box's button goes back to the Login page, not Home
const SIGNED_OUT_SCREENS = ['Signup', 'ForgotPassword'];

// The full-page "No Internet Connection" box with Back to Home. fadeIn: the connection was lost while the page was
// open (fades in); a page opened while offline has it from the start, so it slides in with the page.
const OfflineBlocker = ({ navigationRef, fadeIn, signedOut }) => {
  const theme = useTheme();
  const fadeAnim = useRef(new Animated.Value(fadeIn ? 0 : 1)).current;
  useEffect(() => {
    if (fadeIn) Animated.timing(fadeAnim, { toValue: 1, duration: 400, useNativeDriver: true }).start();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    // edited by Bindhu 18-12-2026: a solid background (was 98% — the page behind showed through, mostly in dark theme)
    <Animated.View style={[styles.blockerContainer, { opacity: fadeAnim, backgroundColor: theme.isDark ? '#0F172A' : '#F9FAFB' }]}>
      <View style={[styles.blockerCard, { backgroundColor: theme.card }]}>
        <View style={[styles.iconCircle, { backgroundColor: theme.isDark ? '#4C1D24' : '#FEF2F2' }]}>
          <WifiOff color={COLORS.danger} size={48} strokeWidth={1.5} />
        </View>
        <Text style={[styles.blockerTitle, { color: theme.text }]}>No Internet Connection</Text>
        <Text style={[styles.blockerSub, { color: theme.textLight }]}>This page requires an active internet connection to function properly.</Text>
        <TouchableOpacity
          style={styles.homeButton}
          onPress={async () => {
            // Sign-up / Forgot Password (nobody signed in): back to the Login page, sliding back like Back
            if (signedOut) {
              const nav = navigationRef?.current;
              const routes = nav?.getRootState?.()?.routes || [];
              if (routes.some((r) => r.name === 'Login')) nav.dispatch(StackActions.popTo('Login'));
              else nav?.dispatch(CommonActions.reset({ index: 0, routes: [{ name: 'Login' }] }));
              return;
            }
            // Go back to the Home that is already open: close the pages above it and switch to the Home
            // tab. Rebuilding Home (the reset below) shows its loading screen again, slow on Android.
            // merge keeps Main's { user }; the new `screen` param makes the tabs switch to Home.
            const nav = navigationRef?.current;
            const routes = nav?.getRootState?.()?.routes || [];
            const mainOpen = routes.some((r) => r.name === 'Main');
            if (mainOpen) {
              // edited by Bindhu 16-12-2026: Back to Home moves like Back online (user 2026-12-16): the page slides
              // out to the right and Home comes back from the left. On a page (Attendance, Leave...) that is the
              // stack's own Back slide (App.js); on a bottom tab (Requests / Approvals / Profile) tabBackToHome has
              // App.js's TabNavigator make the same slide while it switches to the Home tab. (Before 16-12 the page
              // left to the left, and a tab just switched with no movement.)
              const top = routes[routes.length - 1];
              const onTab = !top || top.name === 'Main';
              if (onTab && tabBackToHome.current?.()) return; // the tabs slide to Home themselves (App.js)
              nav.dispatch(StackActions.popTo('Main', { screen: 'HomeTab' }, { merge: true }));
              return;
            }
            // Home not open (should not happen after login): build it as before
            try {
              const user = await getLoggedUser();
              navigationRef?.current?.dispatch(
                CommonActions.reset({
                  index: 0,
                  routes: [{ name: 'Main', params: { user: user || undefined, screen: 'HomeTab' } }],
                })
              );
            } catch (_) {
              navigationRef?.current?.dispatch(
                CommonActions.reset({ index: 0, routes: [{ name: 'Main', params: { screen: 'HomeTab' } }] })
              );
            }
          }}
        >
          {signedOut ? <LogIn size={14} color="#FFF" strokeWidth={2.5} /> : <Home size={14} color="#FFF" strokeWidth={2.5} />}
          <Text style={styles.homeButtonText}>{signedOut ? 'Back to Login' : 'Back to Home'}</Text>
        </TouchableOpacity>
      </View>
    </Animated.View>
  );
};

/**
 * Every page of the app's stack is wrapped in this (App.js screenLayout): offline, the page carries its own
 * "No Internet Connection" box (not Home, Visits, Splash - as before), so the box moves with the page.
 * edited by Bindhu 16-12-2026: the bottom tabs (Requests / Approvals / Profile) are wrapped one by one too (App.js
 * TabNavigator screenLayout), so Back to Home can slide the tab page away with its box; the stack's Main page
 * itself (all the tabs and the bottom menu) carries no box any more.
 */
export const OfflinePageLayout = ({ route, navigationRef, children }) => {
  const status = useContext(OfflineStatusContext);
  const screen = route?.name;
  const blocked = status === 'offline' && screen !== 'Main' && !BAR_SCREENS.includes(screen) && !SILENT_SCREENS.includes(screen);
  // The connection was lost just now (not: this page was opened, or a bottom tab switched, while offline)
  const lastStatus = useRef(status);
  const lostNow = status === 'offline' && lastStatus.current !== 'offline';
  lastStatus.current = status;
  return (
    <View style={styles.page}>
      {children}
      {blocked && <OfflineBlocker navigationRef={navigationRef} fadeIn={lostNow} signedOut={SIGNED_OUT_SCREENS.includes(screen)} />}
    </View>
  );
};

// edited by Bindhu 21-12-2026: offline only when a second look a moment later says so too. A phone going from Wi-Fi to
// mobile data, or just woken up, has no network for an instant: one such look covered the whole page with the box until
// the next look, 3 s later (user 2026-12-21: "sometimes flickering").
const OFFLINE_RECHECK_MS = 1000;
const looksOffline = async () => {
  const state = await Network.getNetworkStateAsync();
  return !state.isConnected || !state.isInternetReachable;
};

const OfflineBanner = ({ currentRoute, onBarVisibleChange, onStatusChange }) => {
  const [status, setStatus] = useState('online'); // 'online', 'offline', 'restored'
  const insets = useSafeAreaInsets();
  const slideAnim = React.useRef(new Animated.Value(-100)).current;
  const restoredTimer = useRef(null); // "We are back !" going away; stopped when the internet is lost again
  useEffect(() => () => clearTimeout(restoredTimer.current), []);

  useEffect(() => { onStatusChange?.(status); }, [status]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const isBar = BAR_SCREENS.includes(currentRoute);
    const isSilent = SILENT_SCREENS.includes(currentRoute);
    onBarVisibleChange?.(status !== 'online' && isBar && !isSilent);
  }, [status, currentRoute]);

  useEffect(() => {
    let stopped = false;
    let checking = false;
    const checkNetwork = async () => {
      if (checking) return;
      checking = true;
      try {
        let isActuallyOffline = await looksOffline();
        if (isActuallyOffline && status !== 'offline') {
          await new Promise((resolve) => setTimeout(resolve, OFFLINE_RECHECK_MS));
          isActuallyOffline = await looksOffline();
        }
        if (stopped) return;

        if (isActuallyOffline && status !== 'offline') {
          clearTimeout(restoredTimer.current);
          setStatus('offline');
          // Banner animation
          Animated.spring(slideAnim, {
            toValue: 0,
            useNativeDriver: true,
            tension: 50,
            friction: 8
          }).start();
          // (the page's own "No Internet Connection" box fades in by itself: OfflinePageLayout)
        } else if (!isActuallyOffline && status === 'offline') {
          setStatus('restored');
          SyncService.syncAll().catch(() => {});
          clearTimeout(restoredTimer.current);
          restoredTimer.current = setTimeout(() => {
            Animated.timing(slideAnim, {
              toValue: -100,
              duration: 500,
              useNativeDriver: true,
            }).start(() => setStatus((now) => (now === 'restored' ? 'online' : now))); // lost again meanwhile: stays offline
          }, 2000);
        }
      } catch (e) {
        console.log('Network check error', e);
      } finally {
        checking = false;
      }
    };

    checkNetwork();
    const interval = setInterval(checkNetwork, 3000);
    return () => { stopped = true; clearInterval(interval); };
  }, [status]);

  if (status === 'online') return null;

  // Visits and Splash: show nothing
  if (SILENT_SCREENS.includes(currentRoute)) return null;

  const isRestored = status === 'restored';
  const isBarScreen = BAR_SCREENS.includes(currentRoute);

  // 1. Full Screen Blocker UI (all pages except Home/Visits/Splash): drawn inside each page now (OfflinePageLayout)
  if (!isBarScreen && status === 'offline') return null;

  // 2. Full-width Bar Banner UI (Home only)
  return (
    <Animated.View
      style={[
        styles.barBanner,
        {
          transform: [{ translateY: slideAnim }],
          top: insets.top,
          backgroundColor: isRestored ? '#10B981' : '#E53935',
        }
      ]}
    >
      <Text style={styles.barText}>
        {isRestored ? 'We are back !' : 'Connection Lost. Trying to reconnect...'}
      </Text>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  // Blocker Styles
  page: { flex: 1 },
  blockerContainer: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(249, 250, 251, 0.98)',
    zIndex: 10000,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 30,
  },
  blockerCard: {
    backgroundColor: '#FFF',
    borderRadius: 32,
    padding: 32,
    width: '100%',
    alignItems: 'center',
    ...SHADOWS.medium,
  },
  iconCircle: {
    width: 100,
    height: 100,
    borderRadius: 50,
    backgroundColor: '#FEF2F2',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 24,
  },
  blockerTitle: {
    fontSize: moderateScale(22),
    fontWeight: '900',
    color: COLORS.text,
    marginBottom: 12,
    textAlign: 'center',
  },
  blockerSub: {
    fontSize: moderateScale(14),
    color: COLORS.textLight,
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 24,
  },
  homeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.primaryDeep,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    gap: 6,
  },
  homeButtonText: {
    color: '#FFF',
    fontSize: moderateScale(12),
    fontWeight: '700',
  },

  // Bar Banner Styles
  barBanner: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 9999,
  },
  barText: {
    color: '#FFFFFF',
    fontSize: moderateScale(12),
    fontWeight: '600',
    letterSpacing: 0.1,
  },
});

export default OfflineBanner;
