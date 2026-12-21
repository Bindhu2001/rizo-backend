import React, { useEffect, useRef, useState } from 'react';
import {
  View, StyleSheet, TouchableOpacity, ActivityIndicator, ScrollView, Animated, Easing, PanResponder, BackHandler,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Network from 'expo-network';
import { ShieldCheck, Square, SquareCheckBig, X } from 'lucide-react-native';
import { Text, tintBg } from './AppText';
import CustomAlert from './CustomAlert';
import { moderateScale, SHADOWS, COLORS } from './Theme';
import { useTheme } from './ThemeContext';
import { fetchTermsDocument, acceptTerms, dismissTermsForNow, OFFLINE_SIGN_IN } from '../services/TermsConsent';

// The whole app until the employee agrees to the current Terms & Conditions + Privacy Policy
// (services/TermsConsent.js): the short "we collect this data" notice, links to the full texts, an unticked
// "I have read and agree" box, Disagree (= sign out) and Agree (enabled once ticked). The texts come from the server
// (platform admin console), so changing them needs no new app version. If the server can't be reached the employee
// is let in and asked again on a later app open.
// onSignOut: the app's usual sign-out (App.js), run on Disagree and on closing the offline note after Agree.
// initialDoc: the text, already loaded when the server was asked before the screen opened (services/TermsConsent.js
// checkTerms) - shown at once, no loading. edited by Bindhu 15-12-2026

// The phone itself has no internet (same rule as components/OfflineBanner.js)
const isOffline = async () => {
  try {
    const state = await Network.getNetworkStateAsync();
    return !state.isConnected || !state.isInternetReachable;
  } catch (_) {
    return false;
  }
};

const TermsScreen = ({ user, onSignOut, initialDoc }) => {
  const theme = useTheme();
  const userId = user?.user_id;
  const [doc, setDoc] = useState(initialDoc || null);
  const [loading, setLoading] = useState(!initialDoc);
  const [ticked, setTicked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [full, setFull] = useState(null); // 'terms' | 'privacy'
  const [alertCfg, setAlertCfg] = useState(null);
  const offlineSignOut = useRef(false); // the offline note is up: closing it signs out

  const load = async () => {
    setLoading(true);
    try {
      const d = await fetchTermsDocument(userId);
      if (d) setDoc(d); // null = already agreed on the server: the screen closes by itself
    } catch (_) {
      dismissTermsForNow(userId);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { if (!initialDoc) load(); }, [userId]);

  const signOut = () => onSignOut?.();

  const disagree = () => setAlertCfg({
    type: 'warning',
    title: 'Sign out?',
    message: 'If you don’t agree to the Terms & Conditions and Privacy Policy, you will be signed out and can’t use the app.',
    buttons: [
      { text: 'Go back', style: 'cancel' },
      { text: 'Sign Out', style: 'destructive', onPress: signOut },
    ],
  });

  const agree = async () => {
    if (!ticked || saving || !doc) return;
    setSaving(true);
    try {
      const result = await acceptTerms(userId, doc.version);
      if (result === 'outdated') {
        setTicked(false);
        await load();
        setAlertCfg({ type: 'info', title: 'Updated', message: 'The terms were just updated. Please read the new version.' });
      }
    } catch (e) {
      // edited by Bindhu 21-12-2026: offline, OK (or Android back) on the note signs out to the Login page, like the
      // splash does (user 2026-12-21; before, it only closed the note and the employee stayed here). A slow or
      // unreachable server while the phone is online is not "offline": "Couldn't save", and they stay to try again.
      const noConnection = !!e?.isAxiosError && !e?.response;
      if (noConnection && await isOffline()) {
        offlineSignOut.current = true;
        setAlertCfg({ type: 'error', title: '', message: OFFLINE_SIGN_IN });
      } else {
        setAlertCfg({ type: 'error', title: 'Couldn’t save', message: 'Please try again.' });
      }
    } finally {
      setSaving(false);
    }
  };

  const closeAlert = () => {
    setAlertCfg(null);
    if (!offlineSignOut.current) return;
    offlineSignOut.current = false;
    signOut();
  };

  const fullTitle = full === 'privacy' ? 'Privacy Policy' : 'Terms & Conditions';
  const fullText = full === 'privacy' ? doc?.privacy : doc?.terms;
  const Box = ticked ? SquareCheckBig : Square;

  return (
    <View style={[s.container, { backgroundColor: theme.bg }]}>
    <SafeAreaView style={[s.container, { backgroundColor: theme.bg }]} edges={['top', 'left', 'right', 'bottom']} testID="terms-screen">
      <ScrollView contentContainerStyle={s.middle} showsVerticalScrollIndicator={false}>
        <View style={[s.card, { backgroundColor: theme.card }]}>
          <View style={[s.iconBox, { backgroundColor: tintBg(theme.primaryDeep, theme, '#F3E8FB') }]}>
            <ShieldCheck color={theme.primaryDeep} size={36} />
          </View>
          {loading && !doc ? (
            <ActivityIndicator color={theme.primaryDeep} style={{ marginVertical: moderateScale(30) }} />
          ) : doc ? (
            <>
              <Text style={[s.title, { color: theme.text }]}>{doc.notice_title || 'Your data & privacy'}</Text>
              <Text style={[s.notice, { color: theme.textLight }]}>{doc.notice}</Text>

              <View style={s.links}>
                <Text style={[s.readFull, { color: theme.textMuted }]}>Read full: </Text>
                <TouchableOpacity onPress={() => setFull('terms')} accessibilityLabel="Read Terms and Conditions">
                  <Text style={[s.link, { color: theme.primaryDeep }]}>Terms & Conditions</Text>
                </TouchableOpacity>
                <Text style={[s.readFull, { color: theme.textMuted }]}>  |  </Text>
                <TouchableOpacity onPress={() => setFull('privacy')} accessibilityLabel="Read Privacy Policy">
                  <Text style={[s.link, { color: theme.primaryDeep }]}>Privacy Policy</Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                style={s.tickRow}
                onPress={() => setTicked((t) => !t)}
                activeOpacity={0.7}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: ticked }}
                testID="terms-tick"
              >
                <Box color={ticked ? theme.primaryDeep : theme.textMuted} size={24} />
                <Text style={[s.tickText, { color: theme.text }]}>I have read and agree to the Terms & Conditions and Privacy Policy</Text>
              </TouchableOpacity>

              <View style={s.buttons}>
                <TouchableOpacity style={[s.secondary, { borderColor: theme.border }]} onPress={disagree} activeOpacity={0.85} testID="terms-disagree">
                  <Text style={[s.secondaryText, { color: theme.primaryDeep }]}>Disagree</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[s.primary, { backgroundColor: COLORS.primaryDeep, opacity: ticked ? 1 : 0.45 }]}
                  onPress={agree}
                  disabled={!ticked || saving}
                  activeOpacity={0.85}
                  testID="terms-agree"
                >
                  {saving ? <ActivityIndicator color="#FFF" /> : <Text style={s.primaryText}>Agree</Text>}
                </TouchableOpacity>
              </View>
            </>
          ) : null}
        </View>
      </ScrollView>

      </SafeAreaView>

      {/* The full text slides in from the right like the other pages (FullTextPage below) */}
      <FullTextPage
        open={!!full}
        title={fullTitle}
        text={fullText}
        onClose={() => setFull(null)}
        theme={theme}
      />

      <CustomAlert config={alertCfg} onClose={closeAlert} />
    </View>
  );
};

// edited by Bindhu 18-12-2026: the full Terms / Privacy text sometimes didn't scroll (user 2026-12-18). It was in a
// sliding Modal (SlidePageModal) whose swipe-back listened to drags over the whole page. Now it is a page laid over
// the agree screen (no Modal window): only a thin strip at the left edge listens for the swipe-back, so every drag on
// the text scrolls it. Close, X, Android back and the swipe from the left edge still close it, sliding out to the right.
const EDGE_STRIP = 18;
const FULL_OPEN_MS = 320;
const FULL_CLOSE_MS = 260;

const FullTextPage = ({ open, title, text, onClose, theme }) => {
  const { width } = useWindowDimensions();
  const x = useRef(new Animated.Value(width)).current;
  const [shown, setShown] = useState(open); // on screen: open, or sliding out
  const last = useRef({ title, text });
  if (open) last.current = { title, text };
  const live = useRef({});
  live.current = { width, onClose };

  useEffect(() => {
    if (open) {
      setShown(true);
      Animated.timing(x, { toValue: 0, duration: FULL_OPEN_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
      return undefined;
    }
    let cancelled = false;
    Animated.timing(x, { toValue: width, duration: FULL_CLOSE_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true })
      .start(() => { if (!cancelled) setShown(false); });
    return () => { cancelled = true; };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Android back button / back gesture: close the text, not the agree screen
  useEffect(() => {
    if (!open) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { live.current.onClose?.(); return true; });
    return () => sub.remove();
  }, [open]);

  const pan = useRef(null);
  if (!pan.current) {
    pan.current = PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, g) => g.dx > 8 && g.dx > Math.abs(g.dy),
      onPanResponderGrant: () => { x.stopAnimation(); },
      onPanResponderMove: (_, g) => { x.setValue(Math.max(0, g.dx)); },
      onPanResponderTerminationRequest: () => false,
      onPanResponderRelease: (_, g) => {
        const w = live.current.width;
        if (g.dx + g.vx * 300 > w / 2) {
          live.current.onClose?.(); // slides the rest of the way out (effect above)
        } else {
          Animated.timing(x, { toValue: 0, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
        }
      },
      onPanResponderTerminate: () => {
        Animated.timing(x, { toValue: 0, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
      },
    });
  }

  if (!open && !shown) return null;
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: theme.bg, transform: [{ translateX: x }] }]}>
      <SafeAreaView style={[s.container, { backgroundColor: theme.bg }]} edges={['top', 'left', 'right', 'bottom']}>
        <View style={[s.fullHeader, { borderBottomColor: theme.border }]}>
          <Text style={[s.fullTitle, { color: theme.text }]}>{last.current.title}</Text>
          <TouchableOpacity onPress={onClose} accessibilityLabel="Close" hitSlop={12}>
            <X color={theme.text} size={24} />
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={s.fullBody}>
          <Text style={[s.fullText, { color: theme.text }]}>{last.current.text}</Text>
          {/* At the end of the text (not pinned to the screen bottom, where a short screen could cut it off) */}
          <TouchableOpacity style={[s.fullClose, { backgroundColor: COLORS.primaryDeep }]} onPress={onClose} activeOpacity={0.85}>
            <Text style={s.primaryText}>Close</Text>
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
      {/* The swipe-back strip: only this thin edge, never over the text */}
      {/* collapsable={false}: Android drops a view that draws nothing, and then the strip would never get the swipe */}
      <View style={s.edgeStrip} collapsable={false} {...pan.current.panHandlers} />
    </Animated.View>
  );
};

const s = StyleSheet.create({
  container: { flex: 1 },
  middle: { flexGrow: 1, justifyContent: 'center', padding: moderateScale(20) },
  card: { width: '100%', maxWidth: 480, alignSelf: 'center', borderRadius: moderateScale(24), paddingVertical: moderateScale(26), paddingHorizontal: moderateScale(22), ...SHADOWS.light },
  iconBox: { width: moderateScale(72), height: moderateScale(72), borderRadius: moderateScale(22), alignItems: 'center', justifyContent: 'center', marginBottom: moderateScale(16), alignSelf: 'center' },
  title: { fontSize: moderateScale(20), fontWeight: '900', textAlign: 'center' },
  notice: { fontSize: moderateScale(14), fontWeight: '600', lineHeight: moderateScale(21), marginTop: moderateScale(12) },
  links: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginTop: moderateScale(16) },
  readFull: { fontSize: moderateScale(13), fontWeight: '600' },
  link: { fontSize: moderateScale(13), fontWeight: '800', textDecorationLine: 'underline' },
  tickRow: { flexDirection: 'row', alignItems: 'flex-start', marginTop: moderateScale(20), paddingVertical: moderateScale(4) },
  tickText: { flex: 1, fontSize: moderateScale(14), fontWeight: '700', lineHeight: moderateScale(20), marginLeft: moderateScale(10) },
  buttons: { flexDirection: 'row', marginTop: moderateScale(22) },
  primary: { flex: 1, borderRadius: moderateScale(16), paddingVertical: moderateScale(14), alignItems: 'center', marginLeft: moderateScale(6) },
  primaryText: { color: '#FFF', fontSize: moderateScale(15.5), fontWeight: '800' },
  secondary: { flex: 1, borderRadius: moderateScale(16), paddingVertical: moderateScale(13), alignItems: 'center', borderWidth: 1.5, marginRight: moderateScale(6) },
  secondaryText: { fontSize: moderateScale(15.5), fontWeight: '800' },
  fullHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: moderateScale(20), paddingVertical: moderateScale(14), borderBottomWidth: 1 },
  fullTitle: { fontSize: moderateScale(18), fontWeight: '900' },
  fullBody: { padding: moderateScale(20) },
  fullText: { fontSize: moderateScale(14), lineHeight: moderateScale(21), fontWeight: '500' },
  edgeStrip: { position: 'absolute', left: 0, top: 0, bottom: 0, width: EDGE_STRIP },
  fullClose: { borderRadius: moderateScale(16), paddingVertical: moderateScale(14), alignItems: 'center', marginTop: moderateScale(24), marginBottom: moderateScale(12) },
});

export default TermsScreen;
