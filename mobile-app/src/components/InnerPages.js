import React, { useLayoutEffect, useReducer, useRef } from 'react';
import { Animated, Easing, PanResponder, StyleSheet, View, useWindowDimensions } from 'react-native';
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
//
// swipeBack: { onBack, to } from useSwipeBackToMainView (components/useSwipeBack.js) while an inner page is open.
// A swipe from the left edge then drags the page to the right with the finger and shows the page it goes back to
// (to: that page's pageKey) under it, as it last looked; let go past half way (or with a flick) and onBack shows that
// page, else the page slides back. On iPhone this replaces the phone's own swipe-back, which closed the whole screen
// first and only then came back to the main page (user 2026-12-15). On Android the same, where the phone gives the
// app the edge swipe (button navigation); with gesture navigation Android's own back runs onBack (the screen's
// BackHandler) and the page slides back as above.

const SLIDE_MS = 320;
const UNDER_SHIFT = 0.3; // the page underneath moves this much of the width, like the iPhone's own page slide
const EDGE_STRIP = 16; // a back swipe starts on this strip at the left edge (left of the back arrows)
const STUCK_MS = 600; // onBack did not change the page: bring the page back

const InnerPages = ({ pageKey, depth = 0, swipeBack, children }) => {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const [, rerender] = useReducer((n) => n + 1, 0);
  const key = String(pageKey);
  const shown = useRef({ key, depth, el: children });
  const move = useRef(null); // { from, back, progress, inX, outX, started } while sliding
  const swipe = useRef(null); // { from, to, drag, inX, outX, ending, done } while a back swipe is on screen
  const seen = useRef(new Map()); // each page as it last looked: the page under a back swipe
  const live = useRef({});
  live.current = { swipeBack, width, key };

  if (swipe.current && swipe.current.from !== key) {
    // The swipe ended on the page it went back to (already on screen: no slide), or the screen changed page itself
    if (swipe.current.done) shown.current = { key, depth, el: children };
    swipe.current = null;
  }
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
  seen.current.set(key, children);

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

  const pan = useRef(null);
  if (!pan.current) {
    let startX = 0; // where the finger first touched: the page stays under the finger, not 10 px behind it
    let movedAt = 0; // last finger move: a finger held still before letting go is no flick (vx keeps the last speed)
    const endSwipe = (g) => {
      const sw = swipe.current;
      if (!sw || sw.ending) return;
      sw.ending = true;
      const dx = g ? Math.max(0, g.moveX - startX) : 0;
      const vx = g && Date.now() - movedAt < 100 ? g.vx : 0;
      const goBack = !!g && dx + vx * 300 > sw.width / 2;
      const left = goBack ? sw.width - dx : dx; // distance still to go
      Animated.timing(sw.drag, {
        toValue: goBack ? sw.width : 0,
        duration: Math.max(120, Math.round((SLIDE_MS * left) / sw.width)),
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start(() => {
        if (swipe.current !== sw) return;
        if (!goBack) {
          swipe.current = null;
          rerender();
          return;
        }
        sw.done = true;
        sw.onBack();
        setTimeout(() => {
          if (swipe.current !== sw) return;
          swipe.current = null; // the page did not change: show it again
          rerender();
        }, STUCK_MS);
      });
    };
    pan.current = PanResponder.create({
      // edited by Bindhu 18-12-2026: only on the thin strip at the left edge (EDGE_STRIP, drawn over the page while a
      // swipe back is possible) — it used to watch every drag on the whole page, and the forms (Apply Leave...)
      // sometimes didn't scroll (user 2026-12-18). Every drag outside the strip is the page's own.
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, g) => {
        if (!live.current.swipeBack || move.current || swipe.current) return false;
        startX = g.moveX - g.dx;
        return g.dx > 8 && g.dx > Math.abs(g.dy);
      },
      onPanResponderGrant: () => {
        const { swipeBack: sb, width: w, key: k } = live.current;
        if (!sb) return;
        const drag = new Animated.Value(0);
        swipe.current = {
          from: k,
          to: String(sb.to),
          onBack: sb.onBack,
          width: w,
          drag,
          ending: false,
          done: false,
          outX: drag.interpolate({ inputRange: [0, w], outputRange: [0, w], extrapolate: 'clamp' }),
          inX: drag.interpolate({ inputRange: [0, w], outputRange: [-w * UNDER_SHIFT, 0], extrapolate: 'clamp' }),
        };
        rerender();
      },
      onPanResponderMove: (_, g) => {
        const sw = swipe.current;
        if (sw && !sw.ending) {
          movedAt = Date.now();
          sw.drag.setValue(Math.max(0, g.moveX - startX));
        }
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderRelease: (_, g) => endSwipe(g),
      onPanResponderTerminate: () => endSwipe(null),
    });
  }

  const page = (k, el, x, leaving) => (
    <Animated.View
      key={k}
      pointerEvents={leaving ? 'none' : 'auto'}
      style={[StyleSheet.absoluteFill, { backgroundColor: theme.bg }, x ? { transform: [{ translateX: x }] } : null]}
    >
      {el}
    </Animated.View>
  );
  const root = (content) => (
    <View style={[s.root, { backgroundColor: theme.bg }]}>
      {content}
      {/* The swipe-back strip: only while a swipe back is possible, only this thin edge */}
      {/* collapsable={false}: Android drops a view that draws nothing, and then the strip would never get the swipe */}
      {!!swipeBack && <View style={s.edgeStrip} collapsable={false} {...pan.current.panHandlers} />}
    </View>
  );

  const m = move.current;
  const sw = swipe.current;
  if (!m && sw) {
    // The page it goes back to underneath (keyed as itself, so it stays as it is once it is the page), this one on top
    return root([page(sw.to, seen.current.get(sw.to) ?? null, sw.inX, true), page(key, children, sw.outX, true)]);
  }
  if (!m) return root(page(key, children, null, false));
  const incoming = page(key, children, m.inX, false);
  const leaving = page(m.from.key, m.from.el, m.outX, true);
  // The moving page is on top: the new one going forward, the leaving one going back
  return root(m.back ? [incoming, leaving] : [leaving, incoming]);
};

const s = StyleSheet.create({
  root: { flex: 1, overflow: 'hidden' },
  edgeStrip: { position: 'absolute', left: 0, top: 0, bottom: 0, width: EDGE_STRIP },
});

export default InnerPages;
