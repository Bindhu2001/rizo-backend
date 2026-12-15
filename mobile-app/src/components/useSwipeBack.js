import { Platform } from 'react-native';
import { useNavigation, usePreventRemove } from '@react-navigation/native';

// iPhone swipe-back on a page that is showing an inner view (Apply Leave, Leave History, Apply Expense, a sign-up
// step...): go back to the page's main view, as Android's back button does (each screen's BackHandler), instead of
// closing the whole page (user 2026-12-15: swiping back from Apply Leave went to Requests, not Leaves).
//
// active: the inner view is showing (the same condition as the screen's BackHandler). onBack: show the main view.
// Only a back (the swipe, a pop or goBack) is turned into onBack. Anything else that closes the page — Back to Home on
// the offline screen (popTo), sign-out / session end (reset), replace — still goes ahead.
// Android: nothing here, its back button is handled by the screen's BackHandler as before.
const BACK_ACTIONS = ['POP', 'GO_BACK'];

export const useSwipeBackToMainView = (active, onBack) => {
  const navigation = useNavigation();
  usePreventRemove(Platform.OS === 'ios' && !!active, ({ data }) => {
    if (BACK_ACTIONS.includes(data?.action?.type)) {
      onBack();
      return;
    }
    navigation.dispatch(data.action);
  });
};

export default useSwipeBackToMainView;
