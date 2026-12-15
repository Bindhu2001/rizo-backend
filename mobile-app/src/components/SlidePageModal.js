import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Modal, useWindowDimensions } from 'react-native';

// A full-screen page kept in a Modal (Visits: Going to Meet, My Client Visits) that slides in from the right and
// Back slides it out to the right, like every other page (App.js), on Android and iOS. A Modal's own "slide" comes
// up from the bottom and goes down again (user 2026-12-15).
//
// visible: shown or not. Pass the page as children only while visible ({visible && (...)}): while it slides out the
// last page shown stays on it. onRequestClose: Android back button.
// The page under it stays in view while this one slides (transparent Modal), so the page itself needs a background.
// iPhone: a SafeAreaView inside reads wrong insets while it is off to the side, so take the top / bottom gaps from
// useSafeAreaInsets() (the app-level insets) instead.

const OPEN_MS = 320;
const CLOSE_MS = 260;

const SlidePageModal = ({ visible, onRequestClose, children }) => {
  const { width } = useWindowDimensions();
  const x = useRef(new Animated.Value(width)).current;
  const [shown, setShown] = useState(visible); // still on screen: visible, or sliding out
  const presented = useRef(false); // the Modal is up (onShow): the slide in can start
  const lastPage = useRef(children);
  if (visible && children) lastPage.current = children;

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
    Animated.timing(x, { toValue: width, duration: CLOSE_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true })
      .start(() => {
        if (cancelled) return;
        presented.current = false;
        setShown(false);
      });
    return () => { cancelled = true; };
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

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
      </Animated.View>
    </Modal>
  );
};

export default SlidePageModal;
