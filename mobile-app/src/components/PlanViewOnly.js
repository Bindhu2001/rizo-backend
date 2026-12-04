import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Eye } from 'lucide-react-native';
import { Text, tintBg } from './AppText';
import { moderateScale } from './Theme';
import { useTheme } from './ThemeContext';
import { useMenuAccess, planBlock } from '../services/MenuAccess';

// An item the company's plan doesn't give, under plan control View only (services/MenuAccess.js 'view-only'):
// the screen opens and the employee sees their records, but Apply / Submit / Approve answer VIEW_ONLY_MESSAGE.

/** True when this item (any of `keys`) is view only for this user */
export const usePlanViewOnly = (userId, ...keys) => {
  const menus = useMenuAccess(userId);
  return keys.some((k) => planBlock(menus, k) === 'view');
};

/** The strip at the top of a view-only screen */
export const ViewOnlyBar = ({ visible, style }) => {
  const theme = useTheme();
  if (!visible) return null;
  return (
    <View style={[s.bar, { backgroundColor: tintBg('#F59E0B', theme, '#FFFBEB'), borderColor: theme.isDark ? '#F59E0B55' : '#FDE68A' }, style]} testID="plan-view-only-bar">
      <Eye color="#D97706" size={18} />
      <Text style={[s.text, { color: theme.isDark ? '#FCD34D' : '#92400E' }]}>
        View only: this is not in your plan, so you can see your records but can't apply or approve. Please contact HR.
      </Text>
    </View>
  );
};

const s = StyleSheet.create({
  bar: {
    flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: moderateScale(14),
    paddingVertical: moderateScale(10), paddingHorizontal: moderateScale(12), marginHorizontal: moderateScale(16), marginBottom: moderateScale(10),
  },
  text: { flex: 1, marginLeft: moderateScale(10), fontSize: moderateScale(12.5), fontWeight: '700', lineHeight: moderateScale(17) },
});
