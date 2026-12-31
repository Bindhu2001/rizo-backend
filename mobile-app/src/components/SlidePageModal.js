import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, PanResponder, View, useWindowDimensions } from 'react-native';
import Modal from './AppModal'; // closes by itself at sign-out

// A full-screen page kept in a Modal (Visits: Going to Meet, My Client Visits) that slides in from the right and
// Back slides it out to the right, like every other page (App.js), on Android and iOS. A Modal's own "slide" comes
// up from the bottom and goes down again (user 2026-12-15).
//
// visible: shown or not. Pass the page as children only while visible ({visible && (...)}): while it slides out the
// last page shown stays on it. onRequestClose: Android back button, and a back swipe.
// The page under it stays in view while this one slides (transparent Modal), so the page itself needs a background.
// iPhone: a SafeAreaView inside reads wrong insets while it is off to the side, so take the top / bottom gaps from
// useSafeAreaInsets() (the app-level insets) instead.
//
// edited by Bindhu 15-12-2026: a swipe from the left edge drags the page to the right with the finger (the page under
// it shows); let go past half way (or with a flick) and it closes (onRequestClose), else it slides back. On iPhone the
// phone's own swipe-back cannot reach a page in a Modal, so it did nothing here (user 2026-12-15: inner page → outer
// page with the phone's back everywhere). The same on Android where the phone gives the app the edge swipe (button
// navigation); Android's own back gesture runs onRequestClose as before.

const OPEN_MS = 320;
const CLOSE_MS = 260;
const EDGE_STRIP = 16; // a back swipe starts on this strip at the left edge (left of the back arrows)
const STUCK_MS = 600; // onRequestClose did not close it: bring the page back

const SlidePageModal = ({ visible, onRequestClose, children }) => {
  const { width } = useWindowDimensions();
  const x = useRef(new Animated.Value(width)).current;
  const [shown, setShown] = useState(visible); // still on screen: visible, or sliding out
  const presented = useRef(false); // the Modal is up (onShow): the slide in can start
  const lastPage = useRef(children);
  if (visible && children) lastPage.current = children;
  const live = useRef({});
  live.current = { width, visible, onRequestClose };
  const swiping = useRef(false);
  const swipedOut = useRef(false); // a swipe already took the page off: close without sliding again

  const slideIn = () => {
    Animated.timing(x, { toValue: 0, duration: OPEN_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  };

  useEffect(() => {
    if (visible) {
      setShown(true);
      if (presented.current) slideIn(); // opened again while still sliding out: back from where it is
      return undefined;
    }
    if (!presented.current) { setShown(false); return undefined; }
    let cancelled = false;
    const ms = swipedOut.current ? 0 : CLOSE_MS;
    swipedOut.current = false;
    Animated.timing(x, { toValue: width, duration: ms, easing: Easing.out(Easing.cubic), useNativeDriver: true })
      .start(() => {
        if (cancelled) return;
        presented.current = false;
        setShown(false);
      });
    return () => { cancelled = true; };
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  const pan = useRef(null);
  if (!pan.current) {
    let startX = 0; // where the finger first touched: the page stays under the finger, not 10 px behind it
    let movedAt = 0; // last finger move: a finger held still before letting go is no flick (vx keeps the last speed)
    const endSwipe = (g) => {
      if (!swiping.current) return;
      swiping.current = false;
      const w = live.current.width;
      const dx = g ? Math.max(0, g.moveX - startX) : 0;
      const vx = g && Date.now() - movedAt < 100 ? g.vx : 0;
      const close = !!g && dx + vx * 300 > w / 2;
      Animated.timing(x, {
        toValue: close ? w : 0,
        duration: Math.max(120, Math.round((OPEN_MS * (close ? w - dx : dx)) / w)),
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start(() => {
        if (!close) return;
        swipedOut.current = true;
        if (live.current.onRequestClose) live.current.onRequestClose();
        setTimeout(() => {
          if (!live.current.visible) return;
          swipedOut.current = false; // still open: show it again
          Animated.timing(x, { toValue: 0, duration: OPEN_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
        }, STUCK_MS);
      });
    };
    pan.current = PanResponder.create({
      // edited by Bindhu 18-12-2026: only on the thin strip at the left edge (EDGE_STRIP, drawn over the page) — it
      // used to watch every drag on the whole page, and a page in it sometimes didn't scroll (user 2026-12-18, the
      // Terms text on iOS and Android). Every drag outside the strip is the page's own.
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, g) => {
        if (swiping.current || !live.current.visible || !presented.current) return false;
        startX = g.moveX - g.dx;
        return g.dx > 8 && g.dx > Math.abs(g.dy);
      },
      onPanResponderGrant: () => { swiping.current = true; x.stopAnimation(); },
      onPanResponderMove: (_, g) => {
        if (!swiping.current) return;
        movedAt = Date.now();
        x.setValue(Math.max(0, g.moveX - startX));
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderRelease: (_, g) => endSwipe(g),
      onPanResponderTerminate: () => endSwipe(null),
    });
  }

  if (!visible && !shown) return null;
  return (
    <Modal
      visible
      transparent
      animationType="none"
      onRequestClose={onRequestClose}
      onShow={() => { presented.current = true; x.setValue(width); slideIn(); }}
    >
      <Animated.View style={{ flex: 1, transform: [{ translateX: x }] }}>
        {lastPage.current}
        {/* The swipe-back strip: only this thin edge, never over the page */}
        {/* collapsable={false}: Android drops a view that draws nothing, and then the strip would never get the swipe */}
        <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: EDGE_STRIP }} collapsable={false} {...pan.current.panHandlers} />
      </Animated.View>
    </Modal>
  );
};

export default SlidePageModal;
