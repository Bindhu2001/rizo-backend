import React, { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, TouchableOpacity, AppState, Linking, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { BellOff } from 'lucide-react-native';
import { Text, tintBg } from './AppText';
import { moderateScale } from './Theme';
import { useTheme } from './ThemeContext';

// Home: this phone does not let the app show notifications, so punch reminders, approvals and announcements never
// appear — said here with a button to turn them on (added by Bindhu 21-12-2026; before, nothing told the employee).
// Looked at again whenever the app comes back to the front, so it goes away once they are turned on in Settings.

const permission = async () => {
  try {
    const p = await Notifications.getPermissionsAsync();
    const quiet = p?.ios?.status === Notifications.IosAuthorizationStatus?.PROVISIONAL; // iPhone "Deliver Quietly"
    if (!p?.granted && !quiet) return { off: true, canAsk: p?.canAskAgain !== false };
    if (Platform.OS === 'android') {
      // The app is allowed, but its notification category was switched off in the phone's settings
      const channel = await Notifications.getNotificationChannelAsync('default');
      if (channel && channel.importance === Notifications.AndroidImportance.NONE) return { off: true, canAsk: false };
    }
  } catch (_) { /* not known: say nothing */ }
  return { off: false, canAsk: false };
};

const NotificationsOffBar = () => {
  const theme = useTheme();
  const [off, setOff] = useState(false);

  const check = useCallback(() => { permission().then((p) => setOff(p.off)); }, []);
  useEffect(() => {
    // Not at once: on the very first start the phone's own "Allow notifications?" question is still open
    const first = setTimeout(check, 3000);
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') check(); });
    return () => { clearTimeout(first); sub.remove(); };
  }, [check]);

  const turnOn = async () => {
    const p = await permission();
    if (p.off && p.canAsk) {
      // The phone still allows the question; once it has been refused for good only Settings can turn them on
      const res = await Notifications.requestPermissionsAsync().catch(() => null);
      if (!res?.granted && res?.canAskAgain === false) Linking.openSettings().catch(() => {});
    } else if (p.off) {
      Linking.openSettings().catch(() => {});
    }
    check();
  };

  if (!off) return null;
  const ink = theme.isDark ? '#FCD34D' : '#92400E';
  return (
    <View style={[s.bar, { backgroundColor: tintBg('#F59E0B', theme, '#FFFBEB'), borderColor: theme.isDark ? '#F59E0B55' : '#FDE68A' }]} testID="notifications-off-bar">
      <BellOff color="#D97706" size={18} />
      <Text style={[s.text, { color: ink }]}>Notifications are off. You will not get punch reminders.</Text>
      <TouchableOpacity style={s.button} onPress={turnOn} accessibilityRole="button" accessibilityLabel="Turn on notifications">
        <Text style={s.buttonText} numberOfLines={1}>Turn on</Text>
      </TouchableOpacity>
    </View>
  );
};

const s = StyleSheet.create({
  bar: {
    flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: moderateScale(14),
    paddingVertical: moderateScale(10), paddingHorizontal: moderateScale(12), marginBottom: moderateScale(16),
  },
  text: { flex: 1, marginHorizontal: moderateScale(10), fontSize: moderateScale(12.5), fontWeight: '700', lineHeight: moderateScale(17) },
  button: { backgroundColor: '#B45309', borderRadius: moderateScale(10), paddingVertical: moderateScale(8), paddingHorizontal: moderateScale(12) },
  buttonText: { color: '#FFF', fontSize: moderateScale(12.5), fontWeight: '800' },
});

export default NotificationsOffBar;
