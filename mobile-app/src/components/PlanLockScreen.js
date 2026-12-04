import React, { useEffect, useState } from 'react';
import { View, StyleSheet, TouchableOpacity, ActivityIndicator, AppState, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Lock, CalendarX } from 'lucide-react-native';
import { Text, tintBg } from './AppText';
import CustomAlert from './CustomAlert';
import { moderateScale, SHADOWS, COLORS } from './Theme'; // main button deep purple in both themes, like the app's other buttons
import { useTheme } from './ThemeContext';
import { loadMenuAccess } from '../services/MenuAccess';
import { clearUserSession } from '../services/LocalDB';
import NotificationManager from '../services/NotificationManager';
import { auditSignOut } from '../services/AuditTrail';

// The whole app while the company has no active plan (services/MenuAccess.js planLock): no plan at all, or the
// plan / trial and its grace are over. Nothing else opens — Check In / Out included. The employee stays signed in;
// the plan is asked again on "Check again" and whenever the app comes back to the front, and the app opens by
// itself once the company's plan is active (no new sign-in).

const TEXT = {
  'no-plan': {
    title: 'No active plan',
    message: 'Your company doesn’t have an active plan, so the app is locked. Please contact HR.',
    note: 'You stay signed in. The app opens again as soon as your company’s plan is active.',
  },
  'plan-ended': {
    title: 'Plan ended',
    message: 'Your company’s plan has ended, so the app is locked. Please contact HR.',
    note: 'You stay signed in. The app opens again as soon as your company renews the plan.',
  },
};

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Morning,' : h < 17 ? 'Afternoon,' : 'Evening,';
};

const PlanLockScreen = ({ lock, user, navigation }) => {
  const theme = useTheme();
  const [checking, setChecking] = useState(false);
  const [alertCfg, setAlertCfg] = useState(null);
  const t = TEXT[lock] || TEXT['no-plan'];
  const ended = lock === 'plan-ended';

  const check = async () => {
    setChecking(true);
    try { await loadMenuAccess(user?.user_id); } finally { setChecking(false); }
  };

  // Asked on opening and each time the app comes back to the front
  useEffect(() => {
    loadMenuAccess(user?.user_id);
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') loadMenuAccess(user?.user_id); });
    return () => sub.remove();
  }, [user?.user_id]);

  const logout = () => setAlertCfg({
    type: 'warning', title: 'Sign Out', message: 'Are you sure you want to sign out from your account?',
    buttons: [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign Out', style: 'destructive', onPress: async () => {
        await auditSignOut();
        await NotificationManager.unregisterToken(user?.user_id);
        await clearUserSession();
        navigation.replace('Login');
      } },
    ],
  });

  const Icon = ended ? CalendarX : Lock;
  const tone = ended ? '#DC2626' : theme.primaryDeep;
  return (
    <SafeAreaView style={[s.container, { backgroundColor: theme.bg }]} edges={['top', 'left', 'right', 'bottom']} testID="plan-lock-screen">
      <View style={s.header}>
        <Text style={[s.hi, { color: theme.textLight }]}>{greeting()}</Text>
        <Text style={[s.name, { color: theme.text }]} numberOfLines={1}>{user?.employee_name || user?.name || ''}</Text>
      </View>
      {/* Scrolls on a short screen (small phone, landscape, large text) so the buttons are never cut off */}
      <ScrollView contentContainerStyle={s.middle} showsVerticalScrollIndicator={false}>
        <View style={[s.card, { backgroundColor: theme.card }]}>
          <View style={[s.iconBox, { backgroundColor: tintBg(tone, theme, ended ? '#FDECEC' : '#F3E8FB') }]}>
            <Icon color={tone} size={38} />
          </View>
          <Text style={[s.title, { color: theme.text }]}>{t.title}</Text>
          <Text style={[s.message, { color: theme.textLight }]}>{t.message}</Text>
          <TouchableOpacity style={[s.primary, { backgroundColor: COLORS.primaryDeep }]} onPress={check} disabled={checking} activeOpacity={0.85} accessibilityLabel="Check again">
            {checking ? <ActivityIndicator color="#FFF" /> : <Text style={s.primaryText}>Check again</Text>}
          </TouchableOpacity>
          <TouchableOpacity style={[s.secondary, { borderColor: theme.border }]} onPress={logout} activeOpacity={0.85} accessibilityLabel="Logout">
            <Text style={[s.secondaryText, { color: theme.primaryDeep }]}>Logout</Text>
          </TouchableOpacity>
          <Text style={[s.note, { color: theme.textMuted }]}>{t.note}</Text>
        </View>
      </ScrollView>
      <CustomAlert config={alertCfg} onClose={() => setAlertCfg(null)} />
    </SafeAreaView>
  );
};

const s = StyleSheet.create({
  container: { flex: 1 },
  header: { paddingHorizontal: moderateScale(20), paddingTop: moderateScale(12) },
  hi: { fontSize: moderateScale(13), fontWeight: '600' },
  name: { fontSize: moderateScale(24), fontWeight: '900', marginTop: moderateScale(2) },
  middle: { flexGrow: 1, justifyContent: 'center', padding: moderateScale(20) },
  card: { width: '100%', maxWidth: 480, alignSelf: 'center', borderRadius: moderateScale(24), paddingVertical: moderateScale(30), paddingHorizontal: moderateScale(22), alignItems: 'center', ...SHADOWS.light },
  iconBox: { width: moderateScale(80), height: moderateScale(80), borderRadius: moderateScale(24), alignItems: 'center', justifyContent: 'center', marginBottom: moderateScale(18) },
  title: { fontSize: moderateScale(21), fontWeight: '900', textAlign: 'center' },
  message: { fontSize: moderateScale(14.5), fontWeight: '600', textAlign: 'center', lineHeight: moderateScale(21), marginTop: moderateScale(8) },
  primary: { alignSelf: 'stretch', borderRadius: moderateScale(16), paddingVertical: moderateScale(14), alignItems: 'center', marginTop: moderateScale(24) },
  primaryText: { color: '#FFF', fontSize: moderateScale(15.5), fontWeight: '800' },
  secondary: { alignSelf: 'stretch', borderRadius: moderateScale(16), paddingVertical: moderateScale(13), alignItems: 'center', marginTop: moderateScale(12), borderWidth: 1.5 },
  secondaryText: { fontSize: moderateScale(15.5), fontWeight: '800' },
  note: { fontSize: moderateScale(12), fontWeight: '600', textAlign: 'center', lineHeight: moderateScale(17), marginTop: moderateScale(14) },
});

export default PlanLockScreen;
