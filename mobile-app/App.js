import React, { useEffect, useState, useContext, createContext } from 'react';

export const OfflineBarContext = createContext(false);
import { View, Text, ActivityIndicator, Platform, useWindowDimensions, Easing, BackHandler } from 'react-native';
import { NavigationContainer, DefaultTheme } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Home, Clock, Calendar, FileText, User, Send, CheckCircle } from 'lucide-react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

// Screens
import HomeScreen from './src/screens/HomeScreen';
import AttendanceScreen from './src/screens/AttendanceScreen';
import LeaveScreen from './src/screens/LeaveScreen';
import ExpenseScreen from './src/screens/ExpenseScreen';
import VisitsScreen from './src/screens/VisitsScreen';
import NotificationsScreen from './src/screens/NotificationsScreen';
import ProfileScreen from './src/screens/ProfileScreen';
import SalaryScreen from './src/screens/SalaryScreen';
import LoginScreen from './src/screens/LoginScreen';
import SignupScreen from './src/screens/SignupScreen';
import ForgotPasswordScreen from './src/screens/ForgotPasswordScreen';
import WelcomeScreen from './src/screens/WelcomeScreen';
import SplashScreen from './src/screens/SplashScreen';
import AttendanceRegScreen from './src/screens/AttendanceRegScreen';
import RegularisationApprovalScreen from './src/screens/RegularisationApprovalScreen';
import LeaveApprovalScreen from './src/screens/LeaveApprovalScreen';
import HrConnectScreen from './src/screens/HrConnectScreen';
import HrQueryThreadScreen from './src/screens/HrQueryThreadScreen';
import EventsListScreen from './src/screens/EventsListScreen';
import AnnouncementsScreen from './src/screens/AnnouncementsScreen';
import MyTeamScreen from './src/screens/MyTeamScreen';
import RequestsScreen from './src/screens/RequestsScreen';
import ApprovalsScreen from './src/screens/ApprovalsScreen';
import EssLeaveApprovalScreen from './src/screens/EssLeaveApprovalScreen';
import EssExpenseApprovalScreen from './src/screens/EssExpenseApprovalScreen';
import EssAdvanceLoanApprovalScreen from './src/screens/EssAdvanceLoanApprovalScreen';
import EssAdvanceLoanScreen from './src/screens/EssAdvanceLoanScreen';
import EssResignationScreen from './src/screens/EssResignationScreen';
import JoiningChecklistScreen from './src/screens/JoiningChecklistScreen';
import HrFloatingButton from './src/components/HrFloatingButton';
import { useMenuAccess, planLock, planBlock, menusKnown, currentMenus } from './src/services/MenuAccess';
import PlanLockScreen from './src/components/PlanLockScreen';
import TermsScreen from './src/components/TermsScreen';
import { useTermsDue, termsDueNow } from './src/services/TermsConsent';
import { useRizoNew } from './src/services/CompanyFeatures';

import OfflineBanner, { OfflineStatusContext, OfflinePageLayout, tabBackToHome, tabOpenFromHome } from './src/components/OfflineBanner';
import { installTapRecorder } from './src/services/TapRecorder';
import { startAuditTrail, setAuditScreen, auditSignOut } from './src/services/AuditTrail';
import { tabBarHeight, tabBarBottomPad } from './src/components/tabBarLayout';
import { MAX_FONT_SCALE } from './src/components/AppText';
import { SHADOWS, LARGE_SCREEN_BREAKPOINT, LARGE_SCREEN_CAPPED_WIDTH, moderateScale } from './src/components/Theme';
import { ThemeProvider, useTheme } from './src/components/ThemeContext';
import { initDB, getLoggedUser, clearUserSession } from './src/services/LocalDB';
import * as SQLite from 'expo-sqlite';
import NotificationManager from './src/services/NotificationManager';
import { signOutApp, SigningOutCover } from './src/services/SignOut';
import { startDeviceGuard, onDeviceReset, onUserAction, onPageOpened } from './src/services/DeviceGuard';
import { onAppTouched } from './src/services/SystemSheet';
import * as Notifications from 'expo-notifications';

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

// Every screen in this app is designed for phone-width layouts. On a tablet
// (iPad), rather than stretching that phone design across the full screen,
// cap the content to a phone-like width and center it — the same visual
// result iOS gives non-tablet-optimized apps natively, but under our own
// control so the surrounding fill matches the current theme. Theme.js's
// moderateScale/wp/hp helpers clamp to this same width so components size
// correctly for the capped container, not the device's full width.

// The app's navigation (NavigationContainer in AppContent). Here, not inside AppContent, so the bottom tabs' offline
// box (TabNavigator) can use it too — edited by Bindhu 16-12-2026
const navigationRef = React.createRef();

// edited by Bindhu 18-12-2026: a quick double tap on a page's back arrow (during its slide) went Back twice — Leave →
// Requests → Home in one go (user 2026-12-18: "back moves 2 times"). On the app's page stack a Back within
// QUICK_BACK_MS of the one before is ignored, from every source alike (back arrows, Android back, swipe-back).
// Only the page stack's own Back: sign-out (reset), replace, popTo (offline Back to Home) and tab switches go ahead.
// The iPhone's finished swipe-back (and the native header back) reaches here as POP after the page has already gone
// on screen: never ignored (that would leave the screen and the stack out of step), but it counts as the last Back,
// so a quick tap on the next page's back arrow right after it is ignored.
// The time is taken from the stack itself (notePageCount, on every state change: fewer pages = a page left), never
// here: React Navigation's canGoBack() asks this same function, and Android's back button asks it right before going
// back — counting that as a Back would have ignored the real one.
const QUICK_BACK_MS = 450;
let lastBackAt = 0;
let lastPageCount = null;
const notePageCount = (state) => {
  const count = state?.routes?.length;
  if (typeof count !== 'number') return;
  if (lastPageCount != null && count < lastPageCount) lastBackAt = Date.now();
  lastPageCount = count;
};
const ignoreQuickSecondBack = (original) => ({
  getStateForAction(state, action, options) {
    const next = original.getStateForAction(state, action, options);
    // A Back that would go somewhere, right after the last one: handled, nothing changes. Nowhere to go = as before.
    if (action.type === 'GO_BACK' && next !== null && Date.now() - lastBackAt < QUICK_BACK_MS) return state;
    return next;
  },
});

// Back to Home on a tab's offline box (TabNavigator): the tab page slides out to the right and Home comes in from the
// left, as long and as smooth as the pages' own slides (components/InnerPages.js). The slide is always set on the
// tabs, but takes 0 ms (an instant switch, as before) unless `sliding` is on: switching it on through the options or
// Main's params made the tab library drop the leaving page at once (tested 16-12). The duration is read when a switch
// starts (the library copies the config then).
const TAB_SLIDE_MS = 320;

// edited by Bindhu 22-12-2026: the first page after the splash (Home, or Login) fades in, already in the middle — it slid
// in from the right like every other page, and offline / on a slow phone the slide was slow enough to see the page
// stop at the side (user 2026-12-22). Every other page still slides from the right.
const afterSplash = ({ route }) => (route.params?.fromSplash ? { animation: 'fade', animationDuration: 200 } : {});
const tabSlideOptions = (width, sliding) => ({
  transitionSpec: {
    animation: 'timing',
    config: { easing: Easing.out(Easing.cubic), get duration() { return sliding.current ? TAB_SLIDE_MS : 0; } },
  },
  // progress: 0 = the open tab, -1 = a tab left of it, 1 = right of it (Home is the first tab: it comes from the left)
  sceneStyleInterpolator: ({ current }) => ({
    sceneStyle: {
      transform: [{ translateX: current.progress.interpolate({ inputRange: [-1, 0, 1], outputRange: [-width, 0, width] }) }],
    },
  }),
});

// ─── Tab Navigator (Main App) ──────────────────────────────────────────────
const APPROVAL_KEYS = ['approvals.leave', 'approvals.expense', 'approvals.regularisation', 'approvals.advance-loan'];

// Tab names grow with the phone's font size only up to MAX_FONT_SCALE (1.3x), like all other text in the app
// (components/AppText.js). The library's own label had no cap: at the phone's largest font the names grew into the
// Android navigation buttons. `title` keeps the name for screen readers (a label function has no text of its own).
const tabLabel = (title) => ({
  title,
  tabBarLabel: ({ color }) => (
    <Text maxFontSizeMultiplier={MAX_FONT_SCALE} numberOfLines={1} style={{ color, fontSize: moderateScale(10), fontWeight: '700', marginTop: 2 }}>{title}</Text>
  ),
});

function TabNavigator({ route, navigation }) {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  // Companies on the new Rizo server (the server says, services/CompanyFeatures.js): no Approvals tab once every approval menu is off for this employee (Menu Allocation).
  // Shown until the menus are known (services/MenuAccess.js — loaded by Home).
  const userId = route.params?.user?.user_id;
  const menus = useMenuAccess(userId);
  const rizoNew = useRizoNew(userId);
  const hideApprovals = rizoNew && menusKnown(menus) && APPROVAL_KEYS.every((k) => menus[k] !== 'Y');
  const termsDue = useTermsDue(userId);

  // edited by Bindhu 16-12-2026: offline, Requests / Approvals / Profile show only the "No Internet Connection" box
  // (inside the tab page, screenLayout below) — no bottom menu (user 2026-12-16). Back to Home there slides the tab
  // page out to the right and Home in from the left, like Back on a page (Attendance) online: the box calls
  // tabBackToHome (components/OfflineBanner.js). Opening them from Home offline slides in from the right (below).
  const offline = useContext(OfflineStatusContext) === 'offline';
  const { width } = useWindowDimensions();
  // The open tab and the tabs' own navigation, from the tabs' focus (screenListeners below). This screen is not drawn
  // again when only the tab changes, so the route can't tell (tested 16-12: it stayed on Home). Refs, not state:
  // drawing the tabs again during the slide makes the tab library drop the leaving page at once (tested 16-12).
  const openTab = React.useRef('HomeTab');
  const tabNav = React.useRef(null);
  const sliding = React.useRef(false);
  const slideTimer = React.useRef(null);
  const offlineNow = React.useRef(offline);
  offlineNow.current = offline;
  // The next tab switch slides (TAB_SLIDE_MS) instead of switching at once
  const startSlide = () => {
    sliding.current = true;
    clearTimeout(slideTimer.current);
    slideTimer.current = setTimeout(() => { sliding.current = false; }, TAB_SLIDE_MS + 100);
  };
  useEffect(() => {
    const slideToHome = () => {
      if (!tabNav.current) return false;
      startSlide();
      tabNav.current.navigate('HomeTab');
      return true;
    };
    // edited by Bindhu 16-12-2026: offline, opening Requests / Approvals / Profile from Home slides the page in from
    // the right (Home leaves to the left), like opening Attendance — the bottom menu (tabPress below) and Home's
    // avatar (HomeScreen.js, tabOpenFromHome). Online it still switches at once.
    const openFromHome = (name) => {
      if (!tabNav.current) return false;
      if (offlineNow.current && openTab.current === 'HomeTab' && name !== 'HomeTab') startSlide();
      tabNav.current.navigate(name);
      return true;
    };
    tabBackToHome.current = slideToHome;
    tabOpenFromHome.current = openFromHome;
    return () => {
      if (tabBackToHome.current === slideToHome) tabBackToHome.current = null;
      if (tabOpenFromHome.current === openFromHome) tabOpenFromHome.current = null;
      clearTimeout(slideTimer.current);
    };
  }, []);

  // Android's back button / back gesture on those three tabs offline: the same slide to Home as Back to Home (user
  // 2026-12-16; it used to jump to Home). Online it stays as it was. Only while the tabs are the open page — on a page
  // opened above them (Attendance...) Back is that page's own.
  useEffect(() => {
    const tabsShown = !(rizoNew && planLock(menus)) && !termsDue; // not the plan lock / Terms screen below
    if (Platform.OS !== 'android' || !offline || !tabsShown) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      // On Home, Home's own back (exits the app) — on a page above the tabs, that page's own
      if (openTab.current === 'HomeTab' || !navigation.isFocused()) return false;
      return !!tabBackToHome.current?.();
    });
    return () => sub.remove();
  }, [offline, navigation, rizoNew, menus, termsDue]);

  // No active plan for the company (none, or ended after grace): the whole app is one lock screen
  const lock = rizoNew ? planLock(menus) : null;
  if (lock || termsDue) { tabNav.current = null; openTab.current = 'HomeTab'; } // no tabs on these screens
  if (lock) return <PlanLockScreen lock={lock} user={route.params?.user} navigation={navigation} />;

  // A Terms & Privacy version this employee hasn't agreed to yet (every company, services/TermsConsent.js)
  if (termsDue) {
    // Disagree = the usual sign-out (as Profile > Sign Out)
    // edited by Bindhu 18-12-2026: the app's one sign-out (services/SignOut.js) — never runs twice
    const signOut = () => signOutApp(navigation, userId);
    return <TermsScreen user={route.params?.user} onSignOut={signOut} initialDoc={termsDue.doc} />;
  }

  return (
    <Tab.Navigator
      screenLayout={({ route: tabRoute, children }) => (
        <OfflinePageLayout route={tabRoute} navigationRef={navigationRef}>{children}</OfflinePageLayout>
      )}
      screenListeners={({ navigation: nav, route: tabRoute }) => ({
        focus: () => { tabNav.current = nav; openTab.current = tabRoute.name; },
        // offline, a tap on Requests / Approvals / Profile from Home slides it in from the right (before the switch)
        tabPress: () => {
          if (offlineNow.current && openTab.current === 'HomeTab' && tabRoute.name !== 'HomeTab') startSlide();
        },
      })}
      screenOptions={({ route: tabRoute }) => ({
        ...tabSlideOptions(width, sliding),
        headerShown: false,
        tabBarActiveTintColor: theme.primaryDeep,
        tabBarInactiveTintColor: theme.isDark ? theme.textMuted : '#6B7280', // light theme: the darker muted grey (the pale one was hard to read)
        tabBarStyle: {
          backgroundColor: theme.tabBarBg,
          borderTopWidth: 0,
          height: tabBarHeight(insets.bottom),
          paddingBottom: tabBarBottomPad(insets.bottom),
          paddingTop: 12,
          borderTopLeftRadius: 30,
          borderTopRightRadius: 30,
          ...SHADOWS.medium,
          elevation: 15,
          // offline, no bottom menu on Requests / Approvals / Profile (only the box with Back to Home)
          ...(offline && tabRoute.name !== 'HomeTab' ? { display: 'none' } : null),
        },
        // edited by Bindhu 28-11-2026: the label scales with the screen and does not grow with the phone's font setting —
        // a quarter of the bar can't hold "Approvals" at the largest system font (it overflowed) // end
        // (Each tab's own label, tabLabel() above, draws the name; these stay as the fallback style.)
        tabBarLabelStyle: {
          fontSize: moderateScale(10),
          fontWeight: '700',
          marginTop: 2,
        },
        tabBarAllowFontScaling: false,
      })}
    >
      <Tab.Screen
        name="HomeTab"
        component={HomeScreen}
        initialParams={{ user: route.params?.user }}
        options={{
          ...tabLabel('Home'),
          tabBarIcon: ({ color }) => <Home color={color} size={24} strokeWidth={2.5} />,
        }}
      />

      <Tab.Screen
        name="RequestsTab"
        component={RequestsScreen}
        initialParams={{ user: route.params?.user }}
        options={{
          ...tabLabel('Requests'),
          tabBarIcon: ({ color }) => <Send color={color} size={24} strokeWidth={2.5} />,
        }}
      />
      {!hideApprovals && (
        <Tab.Screen
          name="ApprovalsTab"
          component={ApprovalsScreen}
          initialParams={{ user: route.params?.user }}
          options={{
            ...tabLabel('Approvals'),
            tabBarIcon: ({ color }) => <CheckCircle color={color} size={24} strokeWidth={2.5} />,
          }}
        />
      )}
      <Tab.Screen
        name="ProfileTab"
        component={ProfileScreen}
        initialParams={{ user: route.params?.user }}
        options={{
          ...tabLabel('Profile'),
          tabBarIcon: ({ color }) => <User color={color} size={24} strokeWidth={2.5} />,
        }}
      />
    </Tab.Navigator>
  );
}

// ─── Inner app tree — has access to useTheme (it's inside ThemeProvider) ───
function AppContent() {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const isLargeScreen = width >= LARGE_SCREEN_BREAKPOINT;
  const [currentRoute, setCurrentRoute] = useState('Splash');
  const [offlineBarVisible, setOfflineBarVisible] = useState(false);
  const [networkStatus, setNetworkStatus] = useState('online'); // from OfflineBanner: 'online' | 'offline' | 'restored'

  // edited by Bindhu 21-12-2026: the navigation's own background (behind every page and tab) in the theme's colour — it
  // was light grey in dark theme too and flashed while a page opened
  const navTheme = React.useMemo(() => ({ ...DefaultTheme, colors: { ...DefaultTheme.colors, background: theme.bg } }), [theme.bg]);

  const lastNotifResponse = Notifications.useLastNotificationResponse();

  // Short-hours alert → Regularisation, HR query → its thread, announcement → Announcements,
  // shift reminder → just opens the app,
  // anything else → Notifications.
  // On a cold start the tap arrives while Splash is still up, so wait until it has moved on.
  const openFromNotification = async (response) => {
    const type = response?.notification?.request?.content?.data?.type;
    for (let i = 0; i < 20; i++) {
      const route = navigationRef.current?.getCurrentRoute?.()?.name;
      if (navigationRef.current?.isReady?.() && route && route !== 'Splash') break;
      await new Promise((r) => setTimeout(r, 300));
    }
    try {
      const data = response?.notification?.request?.content?.data || {};
      // The company has no active plan: the lock screen stays, no screen opens behind it
      const signedIn = await getLoggedUser().catch(() => null);
      const menus = signedIn?.user_id ? currentMenus(signedIn.user_id) : null;
      if (planLock(menus)) return;
      // The Terms & Privacy agree screen is up: nothing opens behind it
      if (termsDueNow(signedIn?.user_id)) return;
      // A screen the plan locks doesn't open from its notification
      const locked = (key) => planBlock(menus, key) === 'plan';
      if (type === 'SHORT_HOURS' && locked('requests.regularization')) return;
      if (type === 'HR_QUERY' && locked('hr-connect')) return;
      if (type === 'ANNOUNCEMENT' && locked('announcements')) return;
      if (type === 'SHORT_HOURS') {
        const user = await getLoggedUser();
        if (user?.user_id) navigationRef.current?.navigate('AttendanceReg', { user, initialTab: 'LOG' });
      } else if (type === 'HR_QUERY' && data.id) {
        // HR replied / changed status in rizo-revamp → open that Connect to HR thread
        const user = await getLoggedUser();
        if (user?.user_id) navigationRef.current?.navigate('HrQueryThread', { user, id: Number(data.id) });
      } else if (type === 'ANNOUNCEMENT') {
        // New company announcement → open it in Announcements
        const user = await getLoggedUser();
        if (user?.user_id) navigationRef.current?.navigate('Announcements', { user, openId: Number(data.id) || null });
      } else if (type === 'SHIFT_REMINDER') {
        // Just open the app — it lands on Home after Splash. Navigating to 'Main'
        // with new params would replace its { user } params.
      } else {
        navigationRef.current?.navigate('Notifications');
      }
    } catch (_) {}
  };

  useEffect(() => {
    if (!lastNotifResponse) return;
    // The tap that started the app: it has left the phone's notification bar, so it goes into the bell list from here
    NotificationManager.recordPush(lastNotifResponse.notification);
    openFromNotification(lastNotifResponse);
  }, [lastNotifResponse]);

  useEffect(() => {
    const receivedSub = Notifications.addNotificationReceivedListener((notification) => {
      // edited by Bindhu 28-11-2026: SCHEDULE_SYNC (a shift exception / leave / roster change) re-plans the reminders
      // the same way as a biometric / web punch (PUNCH_SYNC) — onPunchSync fetches the schedule again // end
      const pushType = notification?.request?.content?.data?.type;
      if (pushType === 'PUNCH_SYNC' || pushType === 'SCHEDULE_SYNC') {
        NotificationManager.onPunchSync().catch(() => {});
        return;
      }
      // edited by Bindhu 21-12-2026: the admin reset this employee's device — checked at once, wherever the app is
      if (pushType === 'DEVICE_RESET') { onDeviceReset(); return; }
      NotificationManager.recordPush(notification);
    });
    const responseSub = Notifications.addNotificationResponseReceivedListener((response) => {
      NotificationManager.recordPush(response?.notification);
      openFromNotification(response);
    });
    return () => {
      receivedSub.remove();
      responseSub.remove();
    };
  }, []);

  useEffect(() => startDeviceGuard(navigationRef), []);

  const content = (
    <OfflineStatusContext.Provider value={networkStatus}>
    <OfflineBarContext.Provider value={offlineBarVisible}>
      <NavigationContainer
        ref={navigationRef}
        theme={navTheme}
        onStateChange={(state) => {
          notePageCount(state); // a page left: the quick second Back is ignored (ignoreQuickSecondBack)
          const route = state?.routes[state.index];
          let currentName = route?.name;
          let currentState = route?.state;
          while (currentState) {
            const nestedRoute = currentState.routes[currentState.index];
            currentName = nestedRoute.name;
            currentState = nestedRoute.state;
          }
          setCurrentRoute(currentName);
          onPageOpened(); // still this login's phone? (services/DeviceGuard.js)
          setAuditScreen(currentName); // audit trail: "opened <screen>" (services/AuditTrail.js)
        }}
      >
        <Stack.Navigator
          initialRouteName="Splash"
          UNSTABLE_router={ignoreQuickSecondBack}
          // Every page slides in from the right and Back slides it out to the right, the same on Android and iOS
          // (user 2026-12-15; Android used to zoom). ios_from_right is the iPhone's own push (unchanged there, swipe-back
          // kept) and the same slide on Android.
          // edited by Bindhu 16-12-2026: the offline screen's Back to Home is a Back too — the page leaves to the right
          // and Home comes back from the left, as online (user 2026-12-16). It used to leave to the left (homeFromRight).
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: theme.bg },
            animation: 'ios_from_right',
          }}
          // Offline, each page carries its own "No Internet Connection" box, so the box slides in and out with the
          // page like the page itself (components/OfflineBanner.js; edited by Bindhu 15-12-2026)
          screenLayout={({ route, children }) => (
            <OfflinePageLayout route={route} navigationRef={navigationRef}>{children}</OfflinePageLayout>
          )}
        >
          <Stack.Screen name="Splash" component={SplashScreen} />
          <Stack.Screen name="Welcome" component={WelcomeScreen} />
          <Stack.Screen name="Login" component={LoginScreen} options={afterSplash} />
          <Stack.Screen name="Signup" component={SignupScreen} />
          <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
          <Stack.Screen name="Main" component={TabNavigator} options={afterSplash} />
          <Stack.Screen name="Attendance" component={AttendanceScreen} />
          <Stack.Screen name="Leave" component={LeaveScreen} />
          <Stack.Screen name="Expense" component={ExpenseScreen} />
          <Stack.Screen name="Visits" component={VisitsScreen} />
          <Stack.Screen name="Notifications" component={NotificationsScreen} />
          <Stack.Screen name="Profile" component={ProfileScreen} />
          <Stack.Screen name="Salary" component={SalaryScreen} />
          <Stack.Screen name="AttendanceReg" component={AttendanceRegScreen} />
          <Stack.Screen name="RegularisationApproval" component={RegularisationApprovalScreen} />
          <Stack.Screen name="LeaveApproval" component={LeaveApprovalScreen} />
          <Stack.Screen name="HrConnect" component={HrConnectScreen} />
          <Stack.Screen name="HrQueryThread" component={HrQueryThreadScreen} />
          <Stack.Screen name="EventsList" component={EventsListScreen} />
          <Stack.Screen name="Announcements" component={AnnouncementsScreen} />
          <Stack.Screen name="MyTeam" component={MyTeamScreen} />
          <Stack.Screen name="EssLeaveApproval" component={EssLeaveApprovalScreen} />
          <Stack.Screen name="EssExpenseApproval" component={EssExpenseApprovalScreen} />
          <Stack.Screen name="EssAdvanceLoanApproval" component={EssAdvanceLoanApprovalScreen} />
          <Stack.Screen name="EssAdvanceLoan" component={EssAdvanceLoanScreen} />
          <Stack.Screen name="EssResignation" component={EssResignationScreen} />
          <Stack.Screen name="JoiningChecklist" component={JoiningChecklistScreen} />
        </Stack.Navigator>
      </NavigationContainer>
      <HrFloatingButton currentRoute={currentRoute} navigationRef={navigationRef} />
      <OfflineBanner currentRoute={currentRoute} onBarVisibleChange={setOfflineBarVisible} onStatusChange={setNetworkStatus} />
      <SigningOutCover />
    </OfflineBarContext.Provider>
    </OfflineStatusContext.Provider>
  );

  // edited by Bindhu 21-12-2026: every touch in the app (a tap, a swipe, on any page) asks whether this is still the
  // login's phone (services/DeviceGuard.js). Only listened to on its way down: the pages get every touch as before.
  const guarded = (
    <View style={{ flex: 1, backgroundColor: theme.bg }} collapsable={false} onTouchStartCapture={() => { onAppTouched(); onUserAction(); }}>{content}</View>
  );

  if (!isLargeScreen) return guarded;

  // Tablet: cap to a phone-like width and center it, rather than stretching
  // every phone-designed screen across the full iPad width.
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg, alignItems: 'center' }}>
      <View style={{ flex: 1, width: '100%', maxWidth: LARGE_SCREEN_CAPPED_WIDTH }}>
        {guarded}
      </View>
    </View>
  );
}

// ─── Root App ──────────────────────────────────────────────────────────────
// Audit trail (Rizo-new companies (the server decides: $doCompanyCodes)): every tap and field is recorded from here on (services/TapRecorder.js)
installTapRecorder();

export default function App() {
  useEffect(() => {
    NotificationManager.setup();
    startAuditTrail();
  }, []);

  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AppContent />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
