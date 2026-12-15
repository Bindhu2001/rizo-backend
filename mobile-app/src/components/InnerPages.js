import React, { useLayoutEffect, useReducer, useRef } from 'react';
import { Animated, Easing, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useTheme } from './ThemeContext';

// edited by Bindhu 15-12-2026
// The pages inside a screen (Apply Leave, Leave History, a Profile section, a sign-up step, the success page...) move
// like the app's own pages (App.js, user 2026-12-15): a deeper page slides in from the right over the one before;
// going back, the page slides out to the right and the one under it comes back from the left. The same on Android
// and iOS. Before, these pages just switched with no movement.
//
// pageKey: which inner page is showing. depth: how deep it is (the screen's main view = 0); a smaller depth than the
// page before = going back.
// The page that is leaving stays on screen (as it last looked, not tappable) until the slide ends.

const SLIDE_MS = 320;
const UNDER_SHIFT = 0.3; // the page underneath moves this much of the width, like the iPhone's own page slide

const InnerPages = ({ pageKey, depth = 0, children }) => {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const [, rerender] = useReducer((n) => n + 1, 0);
  const key = String(pageKey);
  const shown = useRef({ key, depth, el: children });
  const move = useRef(null); // { from, back, progress, inX, outX, started } while sliding

  if (shown.current.key !== key) {
    const back = depth < shown.current.depth;
    const progress = new Animated.Value(0);
    move.current = {
      from: shown.current,
      back,
      progress,
      started: false,
      inX: progress.interpolate({ inputRange: [0, 1], outputRange: back ? [-width * UNDER_SHIFT, 0] : [width, 0] }),
      outX: progress.interpolate({ inputRange: [0, 1], outputRange: back ? [0, width] : [0, -width * UNDER_SHIFT] }),
    };
  }
  shown.current = { key, depth, el: children };

  useLayoutEffect(() => {
    const m = move.current;
    if (!m || m.started) return;
    m.started = true;
    Animated.timing(m.progress, { toValue: 1, duration: SLIDE_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true })
      .start(() => {
        if (move.current !== m) return; // another page was opened meanwhile
        move.current = null;
        rerender();
      });
  }, [key]);

  const page = (k, el, x, leaving) => (
    <Animated.View
      key={k}
      pointerEvents={leaving ? 'none' : 'auto'}
      style={[StyleSheet.absoluteFill, { backgroundColor: theme.bg }, x ? { transform: [{ translateX: x }] } : null]}
    >
      {el}
    </Animated.View>
  );

  const m = move.current;
  if (!m) return <View style={[s.root, { backgroundColor: theme.bg }]}>{page(key, children, null, false)}</View>;
  const incoming = page(key, children, m.inX, false);
  const leaving = page(m.from.key, m.from.el, m.outX, true);
  // The moving page is on top: the new one going forward, the leaving one going back
  return <View style={[s.root, { backgroundColor: theme.bg }]}>{m.back ? [incoming, leaving] : [leaving, incoming]}</View>;
};

const s = StyleSheet.create({
  root: { flex: 1, overflow: 'hidden' },
});

export default InnerPages;
