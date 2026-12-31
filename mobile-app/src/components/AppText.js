import React from 'react';
import { Text as RNText, TextInput as RNTextInput, StyleSheet } from 'react-native';
import { useTheme } from './ThemeContext';
import { useOpenKeyboard } from './openKeyboard';

// The app's Text and TextInput: React Native's own, with a limit on how far the phone's font size setting can
// enlarge them. Text still grows for people who set a bigger font, up to Android's "Largest" (1.3x); the extra
// accessibility sizes above it (up to 2x on some phones) are held at 1.3x, so rows and cards keep their layout.
// Every screen imports Text / TextInput from here instead of 'react-native' (React 19 no longer applies
// Text.defaultProps, so a one-line global default isn't possible). A screen can still pass its own
// maxFontSizeMultiplier, or allowFontScaling={false}, on a single Text.
export const MAX_FONT_SCALE = 1.3;

// Dark theme: the deep purples (RIZO #4A148C and the violets / indigos the screens use for selected tabs, links,
// numbers and labels) can't be read on the dark background, so text in one of them is shown in the light purple
// theme.primaryDeep (#A78BFA — the Attendance month picker's colour). Light theme is unchanged. A badge that keeps a
// light background in dark theme must get a dark background too (see the screens), or its text would be light on light.
export const DARK_PURPLES = new Set([
  '#4A148C', '#2E1065', '#3B0764', '#4C1D95', '#581C87', '#5B21B6', '#6B21A8', '#7E22CE', '#6D28D9', '#7C3AED',
  '#8B5CF6', '#9333EA', '#312E81', '#3730A3', '#4338CA', '#4F46E5', '#6C5CE7', '#662D91', '#8E44AD',
]);

/** The colour to show for `color` in dark theme: light purple for a deep purple, otherwise unchanged */
export const readableOnDark = (color, light = '#A78BFA') => {
  if (typeof color !== 'string' || color[0] !== '#' || (color.length !== 7 && color.length !== 9)) return color;
  const base = color.slice(0, 7).toUpperCase();
  return DARK_PURPLES.has(base) ? light + color.slice(7) : color;
};

/** An icon's colour: in dark theme a deep purple becomes the light purple, like text does */
export const iconColor = (color, theme) => (theme && theme.isDark ? readableOnDark(color, theme.primaryDeep) : color);

// ── Badges, tinted buttons and icon squares in dark theme ──
// In light theme they are a light background (pale green, pink, lavender ...) with their colour on it. In dark theme
// that light box stood out like a white card, so the box becomes a dark tint of its own colour (tintBg) and the text /
// icon on it a light enough version of the colour (white on the purple ones).
export const PURPLE_SOFT_DARK = '#7C3AED33';
const isHex = (c) => typeof c === 'string' && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(c);
const isPurple = (c) => isHex(c) && DARK_PURPLES.has(c.slice(0, 7).toUpperCase());
const rgbOf = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const luminance = (rgb) => {
  const f = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
};
const towardWhite = (rgb, t) => `#${rgb.map((v) => Math.round(v + (255 - v) * t).toString(16).padStart(2, '0')).join('').toUpperCase()}`;

/** `color` light enough to read on a dark tint / card: dark colours are mixed with white, bright ones kept */
export const lightOnDark = (color) => {
  if (!isHex(color)) return color;
  const rgb = rgbOf(color);
  const L = luminance(rgb);
  if (L >= 0.3) return color.slice(0, 7);
  return towardWhite(rgb, L < 0.1 ? 0.62 : L < 0.2 ? 0.48 : 0.32);
};

/** Background of a badge / tinted button / icon square drawn in `color`: `lightBg` in light theme, a tint of `color` in dark */
export const tintBg = (color, theme, lightBg) => {
  if (!theme || !theme.isDark || !isHex(color)) return lightBg;
  return isPurple(color) ? PURPLE_SOFT_DARK : `${color.slice(0, 7)}26`;
};
/** Its border: `lightBorder` in light theme, a stronger tint of `color` in dark */
export const tintBorder = (color, theme, lightBorder) => (
  theme && theme.isDark && isHex(color) ? `${isPurple(color) ? '#7C3AED' : color.slice(0, 7)}55` : lightBorder
);
/** Same as tintBg with the text colour first (the badges were written this way) */
export const badgeBg = (textColor, bg, theme) => tintBg(textColor, theme, bg);

/** An icon on a tinted badge / button / icon square: white on the purple ones, a light version of its colour otherwise */
export const iconOnTint = (color, theme) => {
  if (!theme || !theme.isDark || !isHex(color)) return color;
  return isPurple(color) ? '#FFFFFF' : lightOnDark(color);
};
export const iconOnPurple = iconOnTint;

// ── Light theme ──
// The pale grey of small labels, dates, inactive tabs and placeholders (#9CA3AF and the like) was hard to read on
// white; light theme shows it as the darker grey #6B7280 (the muted grey still looks lighter than normal text).
export const LIGHT_MUTED = '#6B7280';
const LIGHT_FAINT_GREYS = new Set(['#9CA3AF', '#9E9E9E', '#A0A0A0', '#999999', '#AAAAAA', '#A1A1AA']);
const toHex = (rgb) => `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase()}`;

/** `color` deep enough to read on white / a pale badge: a darker shade of the same colour (light theme) */
export const darkOnLight = (color, maxL = 0.15) => {
  if (!isHex(color)) return color;
  const rgb = rgbOf(color);
  if (luminance(rgb) <= maxL) return color.slice(0, 7);
  let f = 1;
  let out = rgb;
  while (f > 0.2 && luminance(out) > maxL) { f -= 0.04; out = rgb.map((v) => v * f); }
  return toHex(out);
};

const darkFix = (style, theme, onTint) => {
  if (!theme || !style) return style;
  const flat = StyleSheet.flatten(style);
  if (!flat || !flat.color) return style;
  let fixed = flat.color;
  if (theme.isDark) {
    fixed = onTint ? iconOnTint(flat.color, theme) : readableOnDark(flat.color, theme.primaryDeep);
  } else if (isHex(flat.color)) {
    const base = flat.color.slice(0, 7).toUpperCase();
    if (LIGHT_FAINT_GREYS.has(base)) fixed = LIGHT_MUTED + flat.color.slice(7);
    // text on a pale badge (tinted in dark theme): a deeper shade of its colour; white text on a solid badge stays
    else if (onTint && luminance(rgbOf(flat.color)) < 0.5) fixed = darkOnLight(flat.color);
  }
  return fixed === flat.color ? style : [style, { color: fixed }];
};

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

// onLightBg: the text sits on a card that stays light in dark theme too — keep its colour as it is.
// onTint (or onPurple): the text sits on a tinted badge / button (tintBg) — in dark theme white on the purple ones,
// a light version of its colour on the others; in light theme a deeper shade of its colour on the pale badge.
export const Text = React.forwardRef(({ onLightBg, onPurple, onTint, children, ...props }, ref) => {
  const theme = useTheme();
  return (
    <RNText maxFontSizeMultiplier={MAX_FONT_SCALE} {...props} style={onLightBg ? props.style : darkFix(props.style, theme, onTint || onPurple)} ref={ref}>
      {redStar(children, theme?.danger || '#EF4444')}
    </RNText>
  );
});
Text.displayName = 'Text';

// Light theme: a pale grey placeholder is shown in the darker muted grey, like the text above
export const TextInput = React.forwardRef(({ placeholderTextColor, onPress, ...props }, ref) => {
  const theme = useTheme();
  // edited by Bindhu 31-12-2026: a tapped field always gets its keyboard (openKeyboard.js)
  const field = React.useRef(null);
  React.useImperativeHandle(ref, () => field.current, []);
  const openKeyboard = useOpenKeyboard();
  const tapped = (e) => { onPress?.(e); if (props.editable !== false) openKeyboard(field); };
  const ph = !theme?.isDark && isHex(placeholderTextColor) && LIGHT_FAINT_GREYS.has(placeholderTextColor.slice(0, 7).toUpperCase())
    ? LIGHT_MUTED : placeholderTextColor;
  return <RNTextInput maxFontSizeMultiplier={MAX_FONT_SCALE} {...props} onPress={tapped} placeholderTextColor={ph} ref={field} />;
});
TextInput.displayName = 'TextInput';
