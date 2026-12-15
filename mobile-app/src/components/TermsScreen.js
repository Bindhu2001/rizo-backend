import React, { useEffect, useState } from 'react';
import { View, StyleSheet, TouchableOpacity, ActivityIndicator, ScrollView, Platform } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import SlidePageModal from './SlidePageModal';
import { ShieldCheck, Square, SquareCheckBig, X } from 'lucide-react-native';
import { Text, tintBg } from './AppText';
import CustomAlert from './CustomAlert';
import { moderateScale, SHADOWS, COLORS } from './Theme';
import { useTheme } from './ThemeContext';
import { fetchTermsDocument, acceptTerms, dismissTermsForNow } from '../services/TermsConsent';

// The whole app until the employee agrees to the current Terms & Conditions + Privacy Policy
// (services/TermsConsent.js): the short "we collect this data" notice, links to the full texts, an unticked
// "I have read and agree" box, Disagree (= sign out) and Agree (enabled once ticked). The texts come from the server
// (platform admin console), so changing them needs no new app version. If the server can't be reached the employee
// is let in and asked again on a later app open.
// onSignOut: the app's usual sign-out (App.js), run on Disagree.
// initialDoc: the text, already loaded when the server was asked before the screen opened (services/TermsConsent.js
// checkTerms) - shown at once, no loading. edited by Bindhu 15-12-2026

const TermsScreen = ({ user, onSignOut, initialDoc }) => {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const userId = user?.user_id;
  const [doc, setDoc] = useState(initialDoc || null);
  const [loading, setLoading] = useState(!initialDoc);
  const [ticked, setTicked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [full, setFull] = useState(null); // 'terms' | 'privacy'
  const [alertCfg, setAlertCfg] = useState(null);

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
    } catch (_) {
      setAlertCfg({
        type: 'error',
        title: 'Couldn’t save',
        message: 'Please check your internet connection and try again.',
        buttons: [
          { text: 'Later', style: 'cancel', onPress: () => dismissTermsForNow(userId) },
          { text: 'Try again', onPress: () => setTimeout(agree, 300) },
        ],
      });
    } finally {
      setSaving(false);
    }
  };

  const fullTitle = full === 'privacy' ? 'Privacy Policy' : 'Terms & Conditions';
  const fullText = full === 'privacy' ? doc?.privacy : doc?.terms;
  const Box = ticked ? SquareCheckBig : Square;

  return (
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

      {/* The full text slides in from the right like the other pages, not up from the bottom
          (components/SlidePageModal.js; edited by Bindhu 15-12-2026) */}
      <SlidePageModal visible={!!full} onRequestClose={() => setFull(null)}>
        {/* iOS: inside a sliding Modal the SafeAreaView reads a 0 top inset (title on the clock row, close button under
            the status bar), so the top/bottom gaps come from the app-level insets, as on the Visits screens. */}
        {!!full && (
        <SafeAreaView
          style={[s.container, { backgroundColor: theme.bg }, Platform.OS === 'ios' && { paddingTop: insets.top, paddingBottom: insets.bottom }]}
          edges={Platform.OS === 'ios' ? ['left', 'right'] : ['top', 'left', 'right', 'bottom']}
        >
          <View style={[s.fullHeader, { borderBottomColor: theme.border }]}>
            <Text style={[s.fullTitle, { color: theme.text }]}>{fullTitle}</Text>
            <TouchableOpacity onPress={() => setFull(null)} accessibilityLabel="Close" hitSlop={12}>
              <X color={theme.text} size={24} />
            </TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={s.fullBody}>
            <Text style={[s.fullText, { color: theme.text }]}>{fullText}</Text>
            {/* At the end of the text (not pinned to the screen bottom, where a short screen could cut it off) */}
            <TouchableOpacity style={[s.fullClose, { backgroundColor: COLORS.primaryDeep }]} onPress={() => setFull(null)} activeOpacity={0.85}>
              <Text style={s.primaryText}>Close</Text>
            </TouchableOpacity>
          </ScrollView>
        </SafeAreaView>
        )}
      </SlidePageModal>

      <CustomAlert config={alertCfg} onClose={() => setAlertCfg(null)} />
    </SafeAreaView>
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
  fullClose: { borderRadius: moderateScale(16), paddingVertical: moderateScale(14), alignItems: 'center', marginTop: moderateScale(24), marginBottom: moderateScale(12) },
});

export default TermsScreen;
