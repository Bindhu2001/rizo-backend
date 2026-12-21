import React, { useRef, useState } from 'react';
import { View, StyleSheet, TouchableOpacity } from 'react-native';
import { Text } from './AppText';
import { moderateScale } from './Theme';
import { useTheme } from './ThemeContext';

// A reason or remark on an approval card (added by Bindhu 21-12-2026): its heading, then the text across the whole
// width. On a card it is cut after `lines` lines with "Read more" (a leave reason can be 200 characters, from the
// website once 400); `full` shows all of it at once (the details sheet).
// Whether it is cut: the same text is laid out a second time unseen, uncut, and the two heights are compared — this
// works the same on Android and iPhone and at any phone font size.
const LongTextBox = ({ label, text, lines = 3, full = false, style }) => {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const heights = useRef({ whole: 0, shown: 0 });
  const value = String(text || '').trim();
  if (!value) return null;

  const measured = (key) => (e) => {
    heights.current[key] = e.nativeEvent.layout.height;
    const { whole, shown } = heights.current;
    if (!open && whole && shown) setCut(whole > shown + 2);
  };

  return (
    <View style={[s.box, { backgroundColor: theme.cardSoft, borderColor: theme.border }, style]}>
      <Text style={[s.label, { color: theme.textMuted }]}>{label}</Text>
      <View>
        <Text style={[s.text, { color: theme.text }]} numberOfLines={full || open ? undefined : lines} onLayout={full ? undefined : measured('shown')}>
          {value}
        </Text>
        {!full && (
          <View style={s.unseen} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Text style={s.text} onLayout={measured('whole')}>{value}</Text>
          </View>
        )}
      </View>
      {!full && cut && (
        <TouchableOpacity onPress={() => setOpen((o) => !o)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} style={s.moreBtn} accessibilityRole="button">
          <Text style={[s.more, { color: theme.primaryDeep }]}>{open ? 'Show less' : 'Read more'}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
};

const s = StyleSheet.create({
  box: { overflow: 'hidden', borderRadius: moderateScale(10), borderWidth: 1, padding: moderateScale(10), marginBottom: moderateScale(12) },
  label: { fontSize: moderateScale(12), marginBottom: 4 },
  text: { fontSize: moderateScale(13), lineHeight: moderateScale(19), fontWeight: '500' },
  // No height here: inside a fixed height the phone would cut the copy too, and "Read more" would never show
  unseen: { position: 'absolute', left: 0, right: 0, top: 0, opacity: 0 },
  moreBtn: { alignSelf: 'flex-start', marginTop: 4 },
  more: { fontSize: moderateScale(12.5), fontWeight: '800' },
});

export default LongTextBox;
