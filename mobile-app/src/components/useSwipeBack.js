import { useEffect } from 'react';
import { Platform } from 'react-native';
import { useNavigation, usePreventRemove } from '@react-navigation/native';

// iPhone swipe-back on a page that is showing an inner view (Apply Leave, Leave History, Apply Expense, a sign-up
// step...): go back to the page's main view, as Android's back button does (each screen's BackHandler), instead of
// closing the whole page (user 2026-12-15: swiping back from Apply Leave went to Requests, not Leaves).
//
// active: the inner view is showing (the same condition as the screen's BackHandler). onBack: show the main view.
// to: the pageKey of the view onBack shows (components/InnerPages.js draws it under the page while it is dragged).
//
// edited by Bindhu 15-12-2026: the iPhone's own swipe still closed the whole screen first (the menu showed) and only
// then came back to the main view (user 2026-12-15). So while an inner view is showing the phone's own swipe is
// turned off for the screen, and the screen's InnerPages does the swipe itself: pass what this returns as its
// swipeBack. Android gets the same swipe (user: same on Android); its back button / back gesture stays with the
// screen's BackHandler.
//
// Only a back (a pop or goBack from code) is turned into onBack. Anything else that closes the page — Back to Home on
// the offline screen (popTo), sign-out / session end (reset), replace — still goes ahead.
const BACK_ACTIONS = ['POP', 'GO_BACK'];

export const useSwipeBackToMainView = (active, onBack, to) => {
  const navigation = useNavigation();
  const on = !!active;
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    navigation.setOptions({ gestureEnabled: !on });
  }, [navigation, on]);
  usePreventRemove(Platform.OS === 'ios' && on, ({ data }) => {
    if (BACK_ACTIONS.includes(data?.action?.type)) {
      onBack();
      return;
    }
    navigation.dispatch(data.action);
  });
  return on && to != null ? { onBack, to } : null;
};

export default useSwipeBackToMainView;
