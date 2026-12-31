import { useCallback } from 'react';
import { Keyboard, Platform } from 'react-native';
import { useInPopup } from './AppModal';

// A tapped field always gets its keyboard, on every page (added by Bindhu 31-12-2026; user 2026-12-31: after a sign-out
// a tap on a field opened no keyboard). A field can count as selected with no keyboard up, and a field already
// selected ignores another focus(), so every further tap did nothing. Here: no keyboard a moment after the tap = the
// field is left and selected again, once per tap.
// Used by the app's TextInput (AppText.js) and by the field boxes (a tap beside the text line).

const CHECK_MS = 600; // the keyboard is up by then
let timer = null; // one for the app: only the last tapped field counts

/** const openKeyboard = useOpenKeyboard();  openKeyboard(ref) */
export const useOpenKeyboard = () => {
  const inPopup = useInPopup();
  return useCallback((ref) => {
    ref.current?.focus();
    clearTimeout(timer);
    // Android doesn't always tell the app about a keyboard over a popup: it would be closed and opened for nothing
    if (Platform.OS === 'android' && inPopup) return;
    timer = setTimeout(() => {
      if (!ref.current?.isFocused?.() || Keyboard.isVisible()) return;
      ref.current.blur();
      timer = setTimeout(() => ref.current?.focus(), 50);
    }, CHECK_MS);
  }, [inPopup]);
};
