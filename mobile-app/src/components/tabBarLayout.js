import { Platform } from 'react-native';

// Size of the bottom tab bar (Home / Requests / Approvals / Profile), from the phone's bottom inset
// (home bar on iPhone, gesture line or 3-button navigation bar on Android).
//
// The bar used to be `64 + inset` high with the whole inset as bottom padding: on an iPhone (inset ~34)
// that left ~34 px of empty strip under the labels, on top of ~12 px of slack. Icons + labels need
// 52 px (12 top padding + 24 icon + label); the bottom padding now only keeps them clear of the home
// bar (inset minus 12, never below 12). Pure functions so they can be tested.
//
// Android with the 3-button navigation bar (back / home / recents, inset ~48): "inset minus 12" put the labels
// into the buttons' strip, so they touched / were cut by it. There the labels sit fully above the buttons.
// The tab library lays a tab out as 5 px padding + a 28 px icon box + the label, more than the 40 px the 52 above
// leaves (minus the 12 top padding): the label hangs ~9 px below its tab (~12 px at the 1.3x font cap, App.js
// tabLabel). Measured 2026-12-01: with "inset + 6" the labels were still 3 px (normal font) / 6 px (1.3x) inside the
// buttons' strip; "inset + 16" keeps them ~4 px above it at 1.3x. iPhone is unchanged.
//
// Android gesture navigation (inset ~16-24, a thin gesture line in the middle of it): "inset minus 12" left the
// labels ending at the very bottom of the screen, on top of the gesture line (seen on a phone 2026-12-04). Now
// "inset + 8": with the ~9-12 px label overhang the labels end ~6 px above the line, at 1.3x too.

export const TAB_BAR_CONTENT_HEIGHT = 52;
export const ANDROID_BUTTON_NAV_MIN_INSET = 40; // gesture navigation is ~16-24, the 3-button bar ~42-48
const ANDROID_BUTTON_NAV_GAP = 16;
const ANDROID_GESTURE_NAV_GAP = 8;

export const tabBarBottomPad = (bottomInset, os = Platform.OS) => {
  const inset = bottomInset || 0;
  if (os === 'android' && inset >= ANDROID_BUTTON_NAV_MIN_INSET) return inset + ANDROID_BUTTON_NAV_GAP;
  if (os === 'android' && inset > 0) return inset + ANDROID_GESTURE_NAV_GAP;
  return Math.max(inset - 12, 12);
};

export const tabBarHeight = (bottomInset, os = Platform.OS) => TAB_BAR_CONTENT_HEIGHT + tabBarBottomPad(bottomInset, os);
