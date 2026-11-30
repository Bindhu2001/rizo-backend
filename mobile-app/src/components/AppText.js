import React from 'react';
import { Text as RNText, TextInput as RNTextInput } from 'react-native';
import { useTheme } from './ThemeContext';

// The app's Text and TextInput: React Native's own, with a limit on how far the phone's font size setting can
// enlarge them. Text still grows for people who set a bigger font, up to Android's "Largest" (1.3x); the extra
// accessibility sizes above it (up to 2x on some phones) are held at 1.3x, so rows and cards keep their layout.
// Every screen imports Text / TextInput from here instead of 'react-native' (React 19 no longer applies
// Text.defaultProps, so a one-line global default isn't possible). A screen can still pass its own
// maxFontSizeMultiplier, or allowFontScaling={false}, on a single Text.
export const MAX_FONT_SCALE = 1.3;

// A required field's label ends in " *" ("Reason *", or {label}{required ? ' *' : ''}): that star is shown in red
// (theme.danger), the rest of the label keeps its colour. Only a single star at the very end, after a space or as
// its own last piece, so other text with a star in it is left alone.
const REQUIRED_STAR = /^([\s\S]*\s)\*$/;
const redStar = (children, color) => {
  const list = React.Children.toArray(children);
  const last = list[list.length - 1];
  if (typeof last !== 'string') return children;
  let before;
  if (last === '*' && list.length > 1 && typeof list[list.length - 2] === 'string' && !list[list.length - 2].endsWith('*')) before = '';
  else if (REQUIRED_STAR.test(last) && !last.endsWith('**')) before = last.slice(0, -1);
  else return children;
  return [...list.slice(0, -1), before, <RNText key="required-star" style={{ color }}>*</RNText>].filter((c) => c !== '');
};

export const Text = React.forwardRef(({ children, ...props }, ref) => {
  const theme = useTheme();
  return (
    <RNText maxFontSizeMultiplier={MAX_FONT_SCALE} {...props} ref={ref}>
      {redStar(children, theme?.danger || '#EF4444')}
    </RNText>
  );
});
Text.displayName = 'Text';

export const TextInput = React.forwardRef((props, ref) => (
  <RNTextInput maxFontSizeMultiplier={MAX_FONT_SCALE} {...props} ref={ref} />
));
TextInput.displayName = 'TextInput';
