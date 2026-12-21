import React, { useRef, useState, useEffect, useContext, useCallback } from 'react';
import { OfflineBarContext } from '../../App';
import {
  View, StyleSheet, TouchableOpacity, ScrollView,
  Image, Animated, Easing, Modal, ActivityIndicator, Dimensions, LayoutAnimation, UIManager, Platform, RefreshControl, BackHandler, AppState
} from 'react-native';
import { Text, PURPLE_SOFT_DARK, iconColor, tintBg } from '../components/AppText';
import CustomAlert from '../components/CustomAlert';
import { tabOpenFromHome } from '../components/OfflineBanner';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  Clock, MapPin, Bell, Briefcase, DollarSign, FileText,
  Calendar as CalendarIcon, Gift, Power, Fingerprint, History, Navigation, CloudOff,
  CheckCircle, ClipboardList, ChevronRight, ChevronDown, ChevronUp, Camera, Timer, Lock
} from 'lucide-react-native';
import axios from 'axios';
import { format } from 'date-fns';
import * as Location from 'expo-location';
import * as Network from 'expo-network';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { COLORS, SIZES, SHADOWS, moderateScale } from '../components/Theme';
import SwipeToPunch from '../components/SwipeToPunch';
import ShiftConfirmModal from '../components/ShiftConfirmModal';
import { recordAudit } from '../services/AuditTrail';
import CalendarWidget from '../components/CalendarWidget';
import TeamTile from '../components/TeamTile';
import NotificationsOffBar from '../components/NotificationsOffBar';
import LocationDisclosureModal from '../components/LocationDisclosureModal';
import SelfieCameraModal from '../components/SelfieCameraModal';
import { keepSelfiePhoto, queuePunchSelfie, SELFIE_PUNCH_TYPE, selfieNeededFor, cachedSelfieRequired } from '../services/PunchSelfie';
import { API_ENDPOINTS, IMAGE_ROOT } from '../constants/Config';
import { useProfilePhoto, retryPhoto } from '../services/photoSource';
import {
  savePunchLocal, getPunchesBetween, updatePunchLocation,
  getPendingCount, getPendingSyncCount, initDB, getPunchConfig
} from '../services/LocalDB';
import { loadPunchConfig, getRecentFix, rememberFix, warmUpLocation } from '../services/PunchPrefetch';
import SyncService from '../services/SyncService';
import NotificationManager from '../services/NotificationManager';
import { refreshShiftReminders, getCachedShiftSchedule } from '../services/ShiftReminders';
import { nextPunch, SHIFT_DATE_LOOKBACK_MS } from '../services/ShiftDate';
import { syncEmployeeDetails } from '../services/EmployeeSync';
import { loadMenuAccess, useMenuAccess, menuStatus, planBlock, opens, BLURRED_MESSAGE, BLURRED_NOTE } from '../services/MenuAccess';
import { useWorkPeriod } from '../services/WorkPeriod';
import { fetchServerDay, getCachedServerDay, getCachedServerPunches, mergePunches } from '../services/AllPunches';
import { onServerPunch } from '../services/ServerPunchEvents';
import { useTheme } from '../components/ThemeContext';

const PLACEHOLDER_AVATAR = require('../../assets/signup/placeholdermen.jpeg');

// Enable LayoutAnimation on Android
if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const API_URL = API_ENDPOINTS.ATTENDANCE;
// Retry interval while punches or customer visits are waiting to sync
const PUNCH_SYNC_RETRY_MS = 30000;
const HOME_RECHECK_MS = 60 * 1000; // Home on screen: the server's punches asked again this often (edited by Bindhu 15-12-2026)
// Office-check GPS fix reused for the punch if the user confirms within this
const VERIFIED_LOC_MAX_AGE_MS = 2 * 60 * 1000;
const SWIPE_TRACK_HEIGHT = moderateScale(68);

const HomeScreen = ({ navigation, route }) => {
  const theme = useTheme();
  const [user, setUser] = useState(route?.params?.user);
  // The profile photo path that failed to load → the placeholder instead of a blank circle
  const [avatarFailed, setAvatarFailed] = useState(null);
  // The photo the website shows; a website photo (/uploads/...) loads with the app's login token
  // edited by Bindhu 19-12-2026: the copy saved on the phone, shown at once (services/photoSource.js useProfilePhoto)
  const homePhoto = useProfilePhoto(user?.profile_pic);
  // Always keep a ref to the latest user so focus-listener closures never go stale
  const userRef = useRef(route?.params?.user);
  useEffect(() => { userRef.current = user; }, [user]);

  const [loading, setLoading] = useState(true);
  const [punching, setPunching] = useState(false);
  const [punchingType, setPunchingType] = useState(null); // 'IN' | 'OUT' — action actually in flight
  const [checkingPunch, setCheckingPunch] = useState(false); // swipe done, punch-allowed check running
  const [isPunchedIn, setIsPunchedIn] = useState(false);
  const [status, setStatus] = useState({ lastType: 'NONE', todayHistory: [] });
  const [locationName, setLocationName] = useState('Fetching location...');
  const [showConfirmOut, setShowConfirmOut] = useState(false);
  const [showShiftConfirm, setShowShiftConfirm] = useState(false);
  // "Mobile with selfie": whether the punch being confirmed needs one, and the direction the camera is open for
  const selfieNeeded = useRef(false);
  const [selfieFor, setSelfieFor] = useState(null);
  // This employee punches with a selfie → a "Take selfie" button instead of the swipe
  const [selfieMode, setSelfieMode] = useState(false);
  const [shiftConfirmType, setShiftConfirmType] = useState('IN');
  const [offlineCount, setOfflineCount] = useState(0);
  const lastActionTime = useRef(0);
  const lastLocationFetch = useRef(0);
  // GPS fix from the 100 m office check, reused for the punch itself
  const verifiedPunchLoc = useRef(null);
  const fetchStatusRequestId = useRef(0);

  const [eventsOpen, setEventsOpen] = useState(false);
  const [swipeDragging, setSwipeDragging] = useState(false); // Check In / Out button being dragged

  // Block Android back button only when HomeScreen is the focused screen. Placed after eventsOpen is declared:
  // above it, the dependency list read eventsOpen before it existed (a crash wherever const isn't rewritten to var).
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (navigation.isFocused()) {
        if (eventsOpen) {
          setEventsOpen(false);
          return true;
        }
        BackHandler.exitApp();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [navigation, eventsOpen]);
  const [cancelTrigger, setCancelTrigger] = useState(0);
  const punchLock = useRef(false); // set the moment a punch starts (state would lag a double tap)
  const punchTimer = useRef(null); // { swiped, shown } timestamps for the [PunchTiming] logs
  const [punchMessage, setPunchMessage] = useState('');
  const [msgIndex, setMsgIndex] = useState(0);
  const msgFade = useRef(new Animated.Value(1)).current;
  const [punchInTime, setPunchInTime] = useState(null);
  const [punchInAddress, setPunchInAddress] = useState('');
  // Worked time of the button's shift date: finished IN→OUT sessions from its punches, and the day's duration as the
  // Attendance screen shows it (attendance_punches; null = not known for this shift date)
  const [closedMins, setClosedMins] = useState(0);
  const [serverDurationMins, setServerDurationMins] = useState(null);
  const [, setClockTick] = useState(0);
  // edited by Bindhu 28-11-2026: no "Checking…" lock at app open. The button shows at once from the phone + saved server
  // punches; the server is asked in the background. serverCheck: { promise, mustWait } of that ask — mustWait when the
  // saved copy was old, so a swipe waits for it (services/AllPunches.js). punchedInRef: the latest Check In / Out.
  const serverCheck = useRef(null);
  const punchedInRef = useRef(false);
  // end
  // edited by Bindhu 28-11-2026: the next punch only 1 minute after the last one — from ANY source (this phone,
  // biometric, web: the merged punches, services/AllPunches.js). lastPunchAt: newest punch time (ms); cooldownMs: left.
  const [lastPunchAt, setLastPunchAt] = useState(null);
  const lastPunchAtRef = useRef(null);
  const [cooldownMs, setCooldownMs] = useState(0);
  // Where the last punch (in or out) was made — the gray button's second line during that minute
  const [lastPunchAddress, setLastPunchAddress] = useState('');
  // end
  const [roles, setRoles] = useState({
    is_employee_hierarchy: user?.is_hierarchy == 1 || user?.is_hierarchy === true || user?.is_hierarchy === '1' || user?.is_hierarchy === 'true',
    is_leave_hierarchy: user?.is_hierarchy == 1 || user?.is_hierarchy === true || user?.is_hierarchy === '1' || user?.is_hierarchy === 'true'
  });
  const menuAccess = useMenuAccess(user?.user_id);
  // Loads the employee's work period early (joining / last working date, cycle months — services/WorkPeriod.js),
  // so month lists and date pickers elsewhere open ready
  useWorkPeriod(user);
  const [alertCfg, setAlertCfg] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [showLocationDisclosure, setShowLocationDisclosure] = useState(false);

  const showAlert = (type, title, message, buttons) => setAlertCfg({ type, title, message, buttons });

  // Redirect to Splash if session is cleared
  useEffect(() => {
    if (!user) {
      navigation.replace('Splash');
    }
  }, [user, navigation]);

  // One-time setup on mount
  useEffect(() => {
    if (!userRef.current) return;
    initDB().then(() => {
      fetchStatus();
      fetchRoles();
      fetchMenus();
      checkOfflinePunches();
      refreshSelfieMode().catch(() => {});
      // Use ref so we always get the latest user_id
      syncEmployeeDetails(userRef.current, navigation).then((updated) => { if (updated) setUser(updated); });
      NotificationManager.checkStatusChanges();
      NotificationManager.registerAndSendToken(userRef.current.user_id);
      // Re-check the button once the schedule is fresh (night shifts need it for the shift date)
      // edited by Bindhu 28-11-2026: the schedule is asked again on app open (forceFetch), so a shift exception / leave /
      // roster change made since the last fetch cancels its reminders at once (offline: the saved schedule) // end
      refreshShiftReminders(userRef.current.user_id, { forceFetch: true }).then(() => fetchStatus());
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Punch status (local-only) + notification check — runs on app open/close
  // (foreground/background transitions), not on every screen focus.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        warmUpLocation(); // edited by Bindhu 28-11-2026: a fresh GPS fix ready for the next punch (never asks permission) // end
        fetchStatus();
        NotificationManager.forceCheck();
        // edited by Bindhu 28-11-2026: back in the app — fresh schedule too (forceFetch), then the button again // end
        if (userRef.current) refreshShiftReminders(userRef.current.user_id, { forceFetch: true }).then(() => fetchStatus());
        // edited by Bindhu 18-12-2026: back in the app — the device check too, so a phone whose device was reset (or
        // whose login was taken to another phone) is signed out without a pull-to-refresh (services/EmployeeSync.js)
        if (userRef.current) syncEmployeeDetails(userRef.current, navigation).then((updated) => { if (updated) setUser(updated); });
      }
    });
    return () => sub.remove();
  }, []);

  // Focus listener — always uses userRef.current so it never captures stale data
  useEffect(() => {
    const unsubscribe = navigation.addListener('focus', () => {
      fetchRoles();
      fetchMenus();
      checkOfflinePunches();
      syncEmployeeDetails(userRef.current, navigation).then((updated) => { if (updated) setUser(updated); });
      if (Date.now() - lastLocationFetch.current > 120000) {
        initLocationWithDisclosure();
      }
    });
    // Retry only while punches or customer visits are waiting to sync
    const syncTimer = setInterval(async () => {
      const pending = await getPendingSyncCount().catch(() => 0);
      if (pending === 0) return;
      SyncService.syncAll({ onAttendanceSynced: afterPunchSync });
    }, PUNCH_SYNC_RETRY_MS);
    return () => {
      unsubscribe();
      clearInterval(syncTimer);
    };
  }, [navigation]);

  // edited by Bindhu 15-12-2026: a punch made somewhere else (web, biometric) while the app is open shows on the
  // button. Home asks the server again when the website's silent push says there is a new punch, each time Home comes
  // back on screen, and once a minute while Home is on screen (a push that didn't arrive, or no internet at the moment
  // the app came back). Not while a punch is being made here: that punch refreshes the button itself.
  const fetchStatusRef = useRef(null);
  const punchFlowRef = useRef(false);
  punchFlowRef.current = punching || showShiftConfirm || showConfirmOut;
  useEffect(() => {
    let onScreen = navigation.isFocused ? navigation.isFocused() : true;
    const recheck = () => {
      if (!onScreen || AppState.currentState !== 'active' || punchFlowRef.current || !userRef.current) return;
      fetchStatusRef.current?.();
    };
    const stopPush = onServerPunch(recheck);
    const offFocus = navigation.addListener('focus', () => { onScreen = true; recheck(); });
    const offBlur = navigation.addListener('blur', () => { onScreen = false; });
    const timer = setInterval(recheck, HOME_RECHECK_MS);
    return () => { stopPush(); offFocus(); offBlur(); clearInterval(timer); };
  }, [navigation]);

  // Home hidden (another tab or page opened) while the punch dialog is open: close it, so it is never left open
  // behind. Not while the punch is being saved.
  const shiftOpenRef = useRef(false);
  shiftOpenRef.current = showShiftConfirm && !punching;
  useEffect(() => navigation.addListener('blur', () => {
    if (!shiftOpenRef.current) return;
    setShowShiftConfirm(false);
    setCancelTrigger((t) => t + 1);
  }), [navigation]);

  if (!user) return null;

  const toggleEvents = () => {
    setEventsOpen(!eventsOpen);
  };

  // ── Initialization ────────────────────────────────────────────────────────

  // ── Location disclosure gate ──────────────────────────────────────────────
  const DISCLOSURE_KEY = 'location_disclosure_accepted_v1';

  const initLocationWithDisclosure = async () => {
    try {
      const accepted = await AsyncStorage.getItem(DISCLOSURE_KEY);
      if (accepted === 'true') {
        fetchLocation();
      } else {
        setShowLocationDisclosure(true);
      }
    } catch (_) {
      fetchLocation();
    }
  };

  const handleDisclosureAccept = async () => {
    setShowLocationDisclosure(false);
    try { await AsyncStorage.setItem(DISCLOSURE_KEY, 'true'); } catch (_) {}
    fetchLocation();
  };

  // ── Location: high accuracy + human-readable name ─────────────────────────
  const fetchLocation = async () => {
    try {
      let { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setLocationName('Location access denied');
        return;
      }

      // Show last-known position instantly while full GPS fix loads
      const lastKnown = await Location.getLastKnownPositionAsync().catch(() => null);
      if (lastKnown && locationName === 'Fetching location...') {
        try {
          const geo = await Location.reverseGeocodeAsync(lastKnown.coords);
          if (geo?.length > 0) {
            const r = geo[0];
            const parts = [r.name || r.street, r.district || r.subregion || r.city, r.region].filter(Boolean);
            setLocationName([...new Set(parts)].join(', ') || 'Location attached');
          }
        } catch (_) {}
      }

      let loc = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      // edited by Bindhu 28-11-2026: kept for the punch's 100 m office check too, so a swipe within a minute of this
      // doesn't wait for GPS again (services/PunchPrefetch.js getRecentFix) // end
      rememberFix(loc);
      const { latitude, longitude } = loc.coords;
      lastLocationFetch.current = Date.now();

      try {
        let geo = await Location.reverseGeocodeAsync({ latitude, longitude });
        if (geo && geo.length > 0) {
          const r = geo[0];
          // Build a readable string: Street/Area, City, Region
          const parts = [
            r.name || r.street,
            r.district || r.subregion || r.city,
            r.region,
          ].filter(Boolean);
          const unique = [...new Set(parts)];
          setLocationName(unique.join(', ') || 'Location attached');
        } else {
          setLocationName('Location attached');
        }
      } catch (_) {
        setLocationName('Location attached');
      }
    } catch (e) {
      console.log('Loc Fetch Error', e);
      setLocationName('Location unavailable');
    }
  };

  const fetchRoles = async () => {
    try {
      const res = await axios.post(API_ENDPOINTS.CHECK_ROLES, { user_id: user.user_id });
      if (res.data) {
        // If the API returns success, we look at the roles object
        const isResSuccess = res.data.success == 1 || res.data.success === true || res.data.success === '1' || res.data.success === 'true';
        if (isResSuccess) {
          const apiRoles = res.data.roles || {};
          
          const isHierarchy = res.data.is_hierarchy == 1 || res.data.is_hierarchy === true || res.data.is_hierarchy === '1' || res.data.is_hierarchy === 'true';
          
          setRoles({
            is_employee_hierarchy: apiRoles.is_employee_hierarchy == 1 || apiRoles.is_employee_hierarchy === true || apiRoles.is_employee_hierarchy === '1' || apiRoles.is_employee_hierarchy === 'true' || isHierarchy,
            is_leave_hierarchy: apiRoles.is_leave_hierarchy == 1 || apiRoles.is_leave_hierarchy === true || apiRoles.is_leave_hierarchy === '1' || apiRoles.is_leave_hierarchy === 'true' || isHierarchy
          });
        }
      }
    } catch (e) {
      console.log('[Home] Roles fetch error:', e);
    }
  };

  // Same menus as the Requests / Approvals tabs (services/MenuAccess.js)
  const fetchMenus = () => loadMenuAccess(user.user_id);

  // Client Visit (mobile menu 'customer-visits'): opens Visits, or — blurred — says why it can't
  const visitStatus = menuStatus(menuAccess, { key: 'customer-visits', route: 'Visits' });
  const visitMenu = {
    blurred: !opens(visitStatus),
    note: BLURRED_NOTE[visitStatus],
    onPress: () => (opens(visitStatus)
      ? navigation.navigate('Visits', { user })
      : showAlert('info', BLURRED_MESSAGE[visitStatus].title, BLURRED_MESSAGE[visitStatus].message)),
  };
  // A Home tile only the company's plan (and, for Salary, My Salary in Standard Menus) can lock: 'attendance'
  // (Register), 'salary' (Payroll Report). View only opens it — these pages only show the employee's records.
  const tileMenu = (key, route) => {
    const block = planBlock(menuAccess, key);
    const locked = block === 'plan' || block === 'off';
    return {
      blurred: locked,
      note: locked ? BLURRED_NOTE[block] : null,
      onPress: () => (locked
        ? showAlert('info', BLURRED_MESSAGE[block].title, BLURRED_MESSAGE[block].message)
        : navigation.navigate(route, { user })),
    };
  };
  const salaryMenu = tileMenu('salary', 'Salary');
  const attendanceMenu = tileMenu('attendance', 'Attendance');

  // ── Status ────────────────────────────────────────────────────────────────
  // A punch counts wherever it was made — biometric device, web or this phone (services/AllPunches.js). The
  // button opens on the phone's punches + the last known server punches. When that server copy is older than
  // SERVER_FRESH_MS it may miss a biometric / web punch made since, so the button shows "Checking status..."
  // until the server answers instead of a state that could then flip.
  const SERVER_FRESH_MS = 60 * 1000;
  // The phone's own punch within this is the newest punch anyway — no need to wait on the server
  const OWN_PUNCH_RECENT_MS = 2 * 60 * 1000;

  // edited by Bindhu 28-11-2026: the 1-minute gap between punches (any source)
  const PUNCH_GAP_MS = 60 * 1000;
  // Time left before the next punch. Capped at the gap: a server punch "in the future" (phone clock a little behind)
  // must not block for longer than a minute.
  const punchGapLeft = (at = lastPunchAtRef.current) => (
    at ? Math.min(PUNCH_GAP_MS, Math.max(0, at + PUNCH_GAP_MS - Date.now())) : 0
  );
  // Newest punch among the merged punches (phone + biometric + web). Only ever moves forward, so an older answer
  // landing late never lifts the wait of a punch just made.
  const noteLastPunch = (punches) => {
    let newest = 0;
    // A punch more than 2 min ahead of this phone's clock is a clock mismatch (punches need the clock within 2 min,
    // see punchRules), not a punch to wait for — it could otherwise keep the button grey for long
    const latestAllowed = Date.now() + 2 * 60 * 1000;
    (punches || []).forEach((p) => {
      const ms = new Date(p.punch_time).getTime();
      if (isFinite(ms) && ms <= latestAllowed && ms > newest) newest = ms;
    });
    if (newest && newest > (lastPunchAtRef.current || 0)) {
      lastPunchAtRef.current = newest;
      setLastPunchAt(newest);
    }
  };
  // "0:42"
  const fmtGap = (ms) => {
    const s = Math.ceil(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  // The gray button's text during that minute: only the wait — "Please wait 0:42". The status line above already says
  // "Checked in at …" and the title the next action, so "Checked in" isn't repeated a third time; and not "Check Out in
  // 0:42", which read as if it would check out by itself.
  const gapText = (ms) => `Please wait ${fmtGap(ms)}`;
  // The last punch's place for the second line; nothing while it is still being looked up
  const gapLocation = /^resolving/i.test(lastPunchAddress) ? '' : lastPunchAddress;
  // end

  // Button, check-in time and finished sessions from the shift date's punches (all sources)
  const applyPunchState = (next) => {
    const last = next.onShift[next.onShift.length - 1] || null;
    punchedInRef.current = next.direction === 'OUT'; // edited by Bindhu 28-11-2026 // end
    setLastPunchAddress(last ? String(last.address || '') : ''); // edited by Bindhu 28-11-2026 // end
    setIsPunchedIn(next.direction === 'OUT');
    setStatus(prev => ({ ...prev, lastType: last ? String(last.type).toUpperCase() : 'NONE' }));
    if (next.direction === 'OUT' && last) {
      setPunchInTime(new Date(last.punch_time));
      setPunchInAddress(last.address || '');
    } else {
      setPunchInTime(null);
      setPunchInAddress('');
    }
    let closed = 0;
    let openIn = null;
    for (const p of next.onShift) {
      const ms = new Date(p.punch_time).getTime();
      if (String(p.type).toUpperCase() === 'IN') {
        if (openIn === null) openIn = ms;
      } else if (openIn !== null) {
        closed += ms - openIn;
        openIn = null;
      }
    }
    setClosedMins(Math.floor(closed / 60000));
  };

  const fetchStatus = async () => {
    // Multiple triggers (mount, AppState, focus, post-sync callbacks) can call
    // this concurrently; only the result of the most recently started call
    // should ever be applied, otherwise a slower/stale call resolving last can
    // clobber the button state with outdated data.
    const requestId = ++fetchStatusRequestId.current;
    // 1. Instantly, from the phone's punches + the last known server punches. The next punch is decided like the
    //    server's punch trigger (services/ShiftDate.js): its shift date — a night shift keeps
    //    early-morning punches on the previous day — then IN if that shift date has no punch yet,
    //    else the opposite of its last punch. So a missed check-out yesterday shows Check In today.
    let shiftDate = null;
    let schedule = [];
    let localPunches = [];
    let mustWait = false; // edited by Bindhu 28-11-2026: saved server copy old → a swipe waits for the server's answer // end
    try {
      const now = new Date();
      const [sched, punches, cachedServer, lastStored] = await Promise.all([
        getCachedShiftSchedule(user.user_id),
        getPunchesBetween(user.user_id, new Date(now.getTime() - SHIFT_DATE_LOOKBACK_MS).toISOString(), new Date(now.getTime() + 60000).toISOString()).catch(() => []),
        getCachedServerPunches(user.user_id),
        AsyncStorage.getItem(`LAST_ACTION_${user.user_id}`).catch(() => null),
      ]);
      schedule = sched;
      localPunches = punches;
      if (lastStored) lastActionTime.current = parseInt(lastStored, 10);
      const merged = mergePunches(punches, cachedServer); // edited by Bindhu 28-11-2026 // end
      const next = nextPunch(now, merged, schedule);
      shiftDate = next.shiftDate;
      const cachedDay = await getCachedServerDay(user.user_id, shiftDate);

      if (requestId !== fetchStatusRequestId.current) return; // superseded by a newer call

      applyPunchState(next);
      noteLastPunch(merged); // edited by Bindhu 28-11-2026 // end
      // A new shift date (button back to Check In) has no worked time yet
      setServerDurationMins(cachedDay ? cachedDay.durationMins : null);
      const serverCopyStale = !cachedDay?.fetchedAt || Date.now() - cachedDay.fetchedAt > SERVER_FRESH_MS;
      const ownPunchRecent = Date.now() - lastActionTime.current < OWN_PUNCH_RECENT_MS;
      mustWait = serverCopyStale && !ownPunchRecent; // edited by Bindhu 28-11-2026 (was the "Checking…" lock) // end
    } catch (e) {
      console.log('[Home] Local status fetch error:', e);
    } finally {
      if (requestId === fetchStatusRequestId.current) setLoading(false);
    }

    // 2. The server's punches of the shift date — biometric and web punches the phone can't know about. Applied
    //    the same way, so the button only changes when there really is a new punch. Offline or no answer
    //    (fetchServerDay gives up after 8 s): the button stays on the saved copy.
    // edited by Bindhu 28-11-2026: runs in the background (the button is not locked); a swipe meanwhile waits for it
    let serverDone;
    serverCheck.current = { promise: new Promise((resolve) => { serverDone = resolve; }), mustWait };
    // end
    try {
      if (!shiftDate) return;
      const server = await fetchServerDay(user.user_id, shiftDate);
      if (requestId !== fetchStatusRequestId.current || !server) return; // superseded, or offline
      const serverPunches = await getCachedServerPunches(user.user_id); // now holding this answer
      if (requestId !== fetchStatusRequestId.current) return;
      // The phone's punches are read again here: a punch made while the server answered (up to 8 s) is not in
      // the copy read at the start, and applying that copy would flip the button back
      const now2 = new Date();
      const freshLocal = await getPunchesBetween(user.user_id, new Date(now2.getTime() - SHIFT_DATE_LOOKBACK_MS).toISOString(), new Date(now2.getTime() + 60000).toISOString()).catch(() => localPunches);
      if (requestId !== fetchStatusRequestId.current) return;
      // edited by Bindhu 28-11-2026: the server's answer may hold a biometric / web punch of the last minute
      const merged2 = mergePunches(freshLocal, serverPunches);
      applyPunchState(nextPunch(now2, merged2, schedule));
      noteLastPunch(merged2);
      // end
      setServerDurationMins(server.durationMins);
    } finally {
      serverDone(); // edited by Bindhu 28-11-2026 // end
    }
  };
  fetchStatusRef.current = fetchStatus; // the re-checks above always run this render's version (edited by Bindhu 15-12-2026)

  // edited by Bindhu 28-11-2026: a swipe while the background server check (above) is still running waits for it, so a
  // biometric / web punch the phone didn't know about is counted. At most SWIPE_STATUS_WAIT_MS, run alongside the punch
  // type check (same 6 s), so the swipe is not made longer. Never throws.
  const SWIPE_STATUS_WAIT_MS = 6000;
  const waitForServerStatus = () => {
    const check = serverCheck.current;
    if (!check || !check.mustWait) return Promise.resolve();
    return Promise.race([check.promise, new Promise((resolve) => setTimeout(resolve, SWIPE_STATUS_WAIT_MS))]);
  };
  // end

  // A punch was just saved. A status refresh still running started before it and read the phone's punches
  // without it — it must not land afterwards and flip the Check In / Check Out label back. Cancelling it and
  // refreshing at once (not after the address lookup, up to 5 s offline) keeps the label right.
  const refreshStatusAfterPunch = () => {
    fetchStatusRequestId.current += 1;
    fetchStatus();
  };

  // Punches reached the server: refresh the badge and button now, then re-fetch the shift
  // schedule (shift changes, approved leave) and re-check the button and reminders with it
  const afterPunchSync = () => {
    checkOfflinePunches();
    fetchStatus();
    const userId = userRef.current?.user_id;
    if (userId) refreshShiftReminders(userId, { forceFetch: true }).then(() => fetchStatus());
  };

  const checkOfflinePunches = async () => {
    const count = await getPendingCount();
    setOfflineCount(count);
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([
      fetchStatus(),
      fetchRoles(),
      fetchMenus(),
      checkOfflinePunches(),
      refreshSelfieMode().catch(() => {}),
      syncEmployeeDetails(user, navigation).then((updated) => { if (updated) setUser(updated); })
    ]);
    initLocationWithDisclosure();
    setRefreshing(false);
  };

  const syncOfflinePunches = async () => {
    await SyncService.syncAll();
    checkOfflinePunches();
    fetchStatus();
  };

  // ── Punch ─────────────────────────────────────────────────────────────────

  const haversineMeters = (lat1, lon1, lat2, lon2) => {
    const R = 6371000;
    const toRad = (x) => (x * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2
      + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  };

  // Fetch punch config from server (store in LocalDB for offline use).
  // punchtype:
  //   M → mobile, anywhere
  //   O → single office, within 100 m of data.latitude/longitude
  //   A → all branches, within 100 m of ANY branch location
  //   F → mobile, anywhere, with a front-camera selfie (services/PunchSelfie.js)
  //   S / W → not permitted
  // edited by Bindhu 28-11-2026: the GPS fix for the 100 m office check, by itself so it can start before the punch type
  // is known. Permission only checked (asked only if missing — asking again on every swipe was slow on Android); a fix
  // from the last 60 s skips the wait; else a fresh one (8 s cap), else any last-known. Never throws.
  const getPunchFix = async () => {
    try {
      let { status } = await Location.getForegroundPermissionsAsync();
      if (status !== 'granted') ({ status } = await Location.requestForegroundPermissionsAsync());
      if (status !== 'granted') return { denied: true, loc: null };
      let loc = await getRecentFix();
      if (!loc) {
        try {
          loc = await Promise.race([
            Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
            new Promise((_, rej) => setTimeout(() => rej(new Error('Timeout')), 8000)),
          ]);
          rememberFix(loc);
        } catch (_) {
          try { loc = await Location.getLastKnownPositionAsync(); } catch (__) {}
        }
      }
      return { denied: false, loc };
    } catch (_) {
      return { denied: false, loc: null };
    }
  };
  // end

  const punchRules = async () => {
    verifiedPunchLoc.current = null;

    // edited by Bindhu 28-11-2026: an office punch type (O / A) in the saved copy starts the GPS fix now, side by side
    // with the punch type call below, instead of after it (on Android the two waits added up). Used only if the
    // fresh punch type is O / A too.
    const kept = await getPunchConfig(user.user_id).catch(() => null);
    const keptType = String(kept?.data?.punchtype || '').toUpperCase();
    const earlyFix = keptType === 'O' || keptType === 'A' ? getPunchFix() : null;
    // end

    // 1. Punch type — fetched from the server when online (and saved to LocalDB);
    //    the last saved LocalDB copy when offline.
    const { data, serverTimeMs } = await loadPunchConfig(user.user_id);

    // Clock drift check (server Date header vs device clock, allow 2 min jitter)
    if (serverTimeMs !== null) {
      const driftSec = Math.round(Math.abs(Date.now() - serverTimeMs) / 1000);
      console.log(`[Punch] clock drift ${driftSec}s`);
      if (driftSec > 120) {
        return { allowed: false, message: 'Please enable "Automatic date & time" in your phone Settings and try again.' };
      }
    }

    // 2. No config at all → allow (first install, never online)
    if (!data) return { allowed: true };

    const t = String(data.punchtype || '').toUpperCase();

    if (t === 'S' || t === 'W') {
      return { allowed: false, message: 'Punching is not allowed for your account. Please contact HR.' };
    }
    if (t === 'M') return { allowed: true };
    if (t === SELFIE_PUNCH_TYPE) return { allowed: true, selfie: true };
    if (t !== 'O' && t !== 'A') return { allowed: true }; // unknown type → allow

    // Build list of office locations to validate against
    let offices = [];

    if (t === 'O') {
      const lat = parseFloat(data.latitude);
      const lng = parseFloat(data.longitude);
      if (isFinite(lat) && isFinite(lng) && Math.abs(lat) > 0.0001) {
        offices.push({ lat, lng });
      }
    } else {
      // A type — multiple branches; response may have a 'branches' array,
      // parallel lat/lng arrays, or a single lat/lng entry
      if (Array.isArray(data.branches)) {
        data.branches.forEach(b => {
          const lat = parseFloat(b.latitude);
          const lng = parseFloat(b.longitude);
          if (isFinite(lat) && isFinite(lng) && Math.abs(lat) > 0.0001) offices.push({ lat, lng });
        });
      } else if (Array.isArray(data.latitude)) {
        data.latitude.forEach((latStr, i) => {
          const lat = parseFloat(latStr);
          const lng = parseFloat(Array.isArray(data.longitude) ? data.longitude[i] : data.longitude);
          if (isFinite(lat) && isFinite(lng) && Math.abs(lat) > 0.0001) offices.push({ lat, lng });
        });
      } else {
        const lat = parseFloat(data.latitude);
        const lng = parseFloat(data.longitude);
        if (isFinite(lat) && isFinite(lng) && Math.abs(lat) > 0.0001) offices.push({ lat, lng });
      }
      // A type with no valid branch coords → allow (config incomplete)
      if (offices.length === 0) return { allowed: true };
    }

    if (offices.length === 0) {
      return { allowed: false, message: 'Office location is not configured correctly. Please contact HR.' };
    }

    // GPS check — the fix started above alongside the punch type call, else started now (edited by Bindhu 28-11-2026)
    const fix = await (earlyFix || getPunchFix());
    if (fix.denied) {
      return { allowed: false, message: 'Location permission is required to punch from the office. Please enable it in settings.' };
    }
    const loc = fix.loc;
    if (!loc?.coords) {
      return { allowed: false, message: "You're not in an accurate location. Please enable GPS and try again." };
    }

    const { latitude: uLat, longitude: uLng } = loc.coords;
    const minDist = Math.min(...offices.map(o => haversineMeters(uLat, uLng, o.lat, o.lng)));
    console.log(`[Punch] nearest office ${Math.round(minDist)} m (${offices.length} location(s) checked)`);

    if (minDist > 100) {
      return {
        allowed: false,
        message: `You're not in an accurate location. You must be within 100 m of the office (currently ~${Math.round(minDist)} m away).`,
      };
    }
    verifiedPunchLoc.current = { loc, at: Date.now() };
    return { allowed: true };
  };

  // The punch rules above, plus whether this punch takes a selfie (punch type F, or rizo-revamp says so — e.g. an
  // older Mobile employee with "Selfie required at punch" ticked; services/PunchSelfie.js)
  const checkPunchAllowed = async () => {
    const verdict = await punchRules();
    if (!verdict.allowed) return verdict;
    const cfg = await getPunchConfig(user.user_id).catch(() => null);
    const selfie = !!verdict.selfie || await selfieNeededFor(user.user_id, cfg?.data?.punchtype);
    setSelfieMode(selfie);
    return { ...verdict, selfie };
  };

  // Selfie employees get a "Take selfie" button instead of the swipe: decided from the punch type and the server's
  // answer (both kept for offline), refreshed when Home opens and on pull-to-refresh
  const refreshSelfieMode = async () => {
    const userId = userRef.current?.user_id;
    if (!userId) return;
    const kept = await getPunchConfig(userId).catch(() => null);
    const keptType = String(kept?.data?.punchtype || '').toUpperCase();
    setSelfieMode(keptType === SELFIE_PUNCH_TYPE || await cachedSelfieRequired(userId));
    const fresh = await loadPunchConfig(userId).catch(() => null);
    setSelfieMode(await selfieNeededFor(userId, fresh?.data?.punchtype ?? keptType));
  };

  // edited by Bindhu 28-11-2026: count down the 1-minute gap once a second while it runs (the button is grey meanwhile).
  // Worked out from the clock each tick, so it is right again after the app was in the background.
  useEffect(() => {
    const tick = () => {
      const left = punchGapLeft(lastPunchAt);
      setCooldownMs(left);
      return left;
    };
    if (!tick()) return undefined;
    const timer = setInterval(() => { if (!tick()) clearInterval(timer); }, 1000);
    return () => clearInterval(timer);
  }, [lastPunchAt]); // eslint-disable-line react-hooks/exhaustive-deps
  // end

  // fromSelfieButton: the "Take selfie" button — the photo is the confirmation, so the camera opens straight away
  const handleSwipeComplete = async (fromSelfieButton = false) => {
    // edited by Bindhu 28-11-2026: within 1 minute of the last punch (any source) — the button is grey; ignore
    if (punchGapLeft() > 0) {
      setCancelTrigger((t) => t + 1);
      return;
    }
    // end
    // Spinner on the knob while the punch type / 100 m office check runs
    setCheckingPunch(true);
    const swipedIn = isPunchedIn; // edited by Bindhu 28-11-2026: the label the person swiped // end
    let verdict;
    try {
      // edited by Bindhu 28-11-2026: the server's Check In / Out (if still being asked) alongside the punch type check
      [verdict] = await Promise.all([checkPunchAllowed(), waitForServerStatus()]);
      // end
    } catch (e) {
      console.log('[Punch] check failed', e?.message);
      verdict = { allowed: false, message: 'Could not verify punch. Please try again.' };
    } finally {
      setCheckingPunch(false);
    }
    // Left Home (another tab / page) while the check ran: cancel, so the punch dialog never opens behind it
    if (!navigation.isFocused()) {
      setCancelTrigger((t) => t + 1);
      return;
    }
    if (!verdict.allowed) {
      setCancelTrigger((t) => t + 1);
      showAlert('warning', 'Punch Not Allowed', verdict.message || "You're not in an accurate location.");
      return;
    }
    // edited by Bindhu 28-11-2026: the server's answer showed a punch of the last minute (biometric / web): no punch —
    // the button is now grey with the countdown, so the person sees why
    if (punchGapLeft() > 0) {
      setCancelTrigger((t) => t + 1);
      return;
    }
    // end
    // edited by Bindhu 28-11-2026: the server's answer changed the button (e.g. a biometric punch): don't punch the
    // other way than the person swiped — the button now shows the right one; they swipe again
    if (punchedInRef.current !== swipedIn) {
      setCancelTrigger((t) => t + 1);
      showAlert('info', 'Status Updated', punchedInRef.current
        ? 'You are already checked in (punch from another device). Swipe again to Check Out.'
        : 'You are already checked out (punch from another device). Swipe again to Check In.');
      return;
    }
    const type = punchedInRef.current ? 'OUT' : 'IN';
    // end
    selfieNeeded.current = !!verdict.selfie;
    if (verdict.selfie && fromSelfieButton) {
      setSelfieFor(type);
      return;
    }
    setShiftConfirmType(type);
    punchTimer.current = { swiped: Date.now(), shown: Date.now() }; // read by the [PunchTiming] logs
    setShowShiftConfirm(true);
  };

  // Runs after the punch row is saved and the button released: attach the
  // punch-time location/address to that row, then sync it.
  const completePunchInBackground = async (savedId, isNowIn, isConnected, officeLoc, startedAt) => {
    try {
      // Office punches reuse the fix from the 100 m check; others take a fix
      // from the last 60 s, else a fresh one (5 s cap), else any last-known
      let loc = officeLoc || await getRecentFix();
      if (!loc) {
        try {
          loc = await Promise.race([
            Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
            new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 5000))
          ]);
          rememberFix(loc);
        } catch (_) {
          try { loc = await Location.getLastKnownPositionAsync(); } catch (__) {}
        }
      }
      const latitude = loc?.coords?.latitude || 0;
      const longitude = loc?.coords?.longitude || 0;

      // Reverse geocode the actual punch-time coords (5s timeout — this call
      // has no built-in timeout and can hang far longer, especially offline).
      // Do NOT use locationName state — it may be stale ("Location unavailable")
      let punchAddress = `Lat: ${latitude.toFixed(5)}, Lng: ${longitude.toFixed(5)}`;
      if (Math.abs(latitude) > 0.0001) {
        try {
          const geo = await Promise.race([
            Location.reverseGeocodeAsync({ latitude, longitude }),
            new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 5000))
          ]);
          if (geo && geo.length > 0) {
            const r = geo[0];
            const parts = [r.name || r.street, r.district || r.subregion || r.city, r.region].filter(Boolean);
            if (parts.length > 0) {
              punchAddress = [...new Set(parts)].join(', ');
            }
          }
        } catch (_) {}
        // Update the header location badge too
        setLocationName(punchAddress);
        await updatePunchLocation(savedId, { latitude, longitude, address: punchAddress });
        if (isNowIn) setPunchInAddress(punchAddress);
        setLastPunchAddress(punchAddress); // edited by Bindhu 28-11-2026: the gray button's location line // end
      }
      console.log(`[Punch] Address: ${punchAddress} (${Date.now() - startedAt}ms)`);
      recordAudit(`location of the ${isNowIn ? 'check-in' : 'check-out'}`, {
        Location: punchAddress, Latitude: latitude ? latitude.toFixed(5) : 'Not available', Longitude: longitude ? longitude.toFixed(5) : 'Not available',
      });
    } catch (e) {
      console.log('[Punch] background location failed', e?.message);
    }

    checkOfflinePunches();
    if (isConnected) {
      // Refresh the button as soon as punches are synced — visits/leaves etc.
      // continue syncing after that
      SyncService.syncAll({
        onAttendanceSynced: () => {
          console.log(`[Punch] synced (${Date.now() - startedAt}ms)`);
          afterPunchSync();
        },
      });
    } else {
      fetchStatus();
    }
  };

  // Handlers of the shift-confirm dialog. Stable identities (they call the latest closure through a ref),
  // so the memoised dialog never re-renders because Home did.
  const shiftActionsRef = useRef({});
  shiftActionsRef.current = {
    cancel: () => {
      setShowShiftConfirm(false);
      setCancelTrigger(prev => prev + 1);
    },
    ok: () => {
      if (punchLock.current) return; // double tap before the screen redrew
      console.log(`[PunchTiming] OK tapped (${punchTimer.current ? Date.now() - punchTimer.current.shown : '?'}ms after dialog shown)`);
      setShowShiftConfirm(false);
      if (selfieNeeded.current) {
        // iOS won't present a Modal while another is still closing
        const type = shiftConfirmType;
        setTimeout(() => setSelfieFor(type), Platform.OS === 'ios' ? 450 : 0);
      } else {
        processPunch(shiftConfirmType);
      }
    },
  };
  const onShiftCancel = useCallback(() => shiftActionsRef.current.cancel(), []);
  const onShiftOk = useCallback(() => shiftActionsRef.current.ok(), []);
  const onShiftShown = useCallback(() => {
    const t = punchTimer.current;
    if (t) { t.shown = Date.now(); console.log(`[PunchTiming] dialog shown ${t.shown - t.swiped}ms after swipe`); }
  }, []);

  // selfie: { keptUri } (the photo already kept by keepSelfiePhoto) for a selfie punch, else null
  const processPunch = async (type, selfie = null) => {
    // A ref, not `punching` state: a second tap can arrive before the state change has rendered
    if (punching || punchLock.current) return;
    punchLock.current = true;
    setPunching(true);
    setPunchingType(type);
    setShowConfirmOut(false);
    const now = Date.now();
    lastActionTime.current = now;
    // Not awaited: a slow storage write must not hold the punch
    AsyncStorage.setItem(`LAST_ACTION_${user.user_id}`, now.toString()).catch(() => {});

    console.log(`[Punch] Initiating ${type} process...`);
    const punchTime = new Date().toISOString();

    try {
      // 1. Check network first so we can show the right message. Capped at 1 s — a stuck
      //    check counts as offline (the sync re-checks the network itself).
      const net = (await Promise.race([
        Network.getNetworkStateAsync().catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), 1000)),
      ])) || { isConnected: false };
      const isOffline = !net.isConnected;
      console.log(`[PunchTiming] network checked (${Date.now() - now}ms)`);

      // 2. Save the punch immediately — before any location/geocode work — so
      //    its insertion order (which local-status lookups rely on) always
      //    matches the actual tap order. Location/address resolve slowly and
      //    unpredictably (especially offline), and if we waited for them
      //    before inserting, a later, faster-resolving punch (e.g. an OUT
      //    made online) could land in the table before an earlier, slower one
      //    (e.g. an IN made offline) — inverting the true sequence no matter
      //    what column we sort by afterward.
      const savedId = await savePunchLocal({
        userId: user.user_id,
        type,
        punchTime,
        latitude: 0,
        longitude: 0,
        address: 'Resolving location…',
        isOffline,
      });

      if (!savedId) {
        console.log(`[Punch] ${type} blocked (Duplicate sequence detected)`);
        setPunching(false);
        await fetchStatus();
        return;
      }

      console.log(`[Punch] ${type} saved locally: ${savedId} (${Date.now() - now}ms)`);
      console.log(`[PunchTiming] punch saved ${Date.now() - now}ms after OK`);
      recordAudit(type === 'IN' ? 'checked in' : 'checked out', { Selfie: selfie ? 'Yes' : 'No' });

      // Queued before the sync below starts, so it goes up right after the punch
      if (selfie) {
        await queuePunchSelfie({ userId: user.user_id, direction: type, punchTime, keptUri: selfie.keptUri })
          .catch((e) => console.log('[Punch] selfie not queued', e?.message));
      }

      // 3. Update UI state immediately — the punch is saved, so the button is
      //    released now; location, address and sync finish in the background
      const isNowIn = type === 'IN';
      punchedInRef.current = isNowIn; // edited by Bindhu 28-11-2026 // end
      noteLastPunch([{ punch_time: punchTime }]); // edited by Bindhu 28-11-2026: 1-minute gap starts now // end
      setLastPunchAddress(''); // edited by Bindhu 28-11-2026: this punch's address is filled in once found // end
      setIsPunchedIn(isNowIn);
      if (isNowIn) {
        setPunchInTime(new Date(punchTime));
      } else {
        // The session this check-out ends counts as worked right away
        if (punchInTime) setClosedMins((m) => m + Math.max(0, Math.floor((new Date(punchTime).getTime() - new Date(punchInTime).getTime()) / 60000)));
        setPunchInTime(null);
        setPunchInAddress('');
      }

      refreshStatusAfterPunch();

      const verified = verifiedPunchLoc.current;
      verifiedPunchLoc.current = null;
      const officeLoc = verified && Date.now() - verified.at <= VERIFIED_LOC_MAX_AGE_MS ? verified.loc : null;
      completePunchInBackground(savedId, isNowIn, net.isConnected, officeLoc, now);
      // Cancels the reminders this punch answers, plans the next ones / short-hours alert
      refreshShiftReminders(user.user_id);
    } catch (e) {
      console.error('[Punch] Error:', e);
      showAlert('error', 'Error', 'Failed to process punch. Please try again.');
    } finally {
      punchLock.current = false;
      setPunching(false);
      setPunchingType(null);
      setPunchMessage('');
    }
  };

  const getGreeting = () => {
    const h = new Date().getHours();
    if (h < 12) return 'Morning,';
    if (h < 17) return 'Afternoon,';
    return 'Evening,';
  };

  // Worked time of the button's shift date, from punches of every source.
  //   Checked in:  finished sessions + the running one since the last check-in
  //   Checked out: the day's duration as the Attendance screen shows it — the finished sessions while the server
  //                hasn't processed the last punch yet (its duration is then still the older, smaller one)
  // A new shift date (button back to Check In, no punch yet) has none, so the message goes away.
  const getWorkDuration = () => {
    let mins;
    if (isPunchedIn && punchInTime) {
      mins = closedMins + Math.max(0, Math.floor((Date.now() - new Date(punchInTime).getTime()) / 60000));
    } else {
      mins = Math.max(serverDurationMins || 0, closedMins);
    }
    if (!mins) return null;
    const hours = Math.floor(mins / 60);
    const minutes = mins % 60;
    return { hours, minutes, totalHours: mins / 60 };
  };

  // Keep the running worked time current while checked in
  useEffect(() => {
    if (!isPunchedIn) return;
    const timer = setInterval(() => setClockTick((t) => t + 1), 60000);
    return () => clearInterval(timer);
  }, [isPunchedIn]);

  const getSystemMessages = () => {
    const dur = getWorkDuration();
    const msgs = [];

    if (!dur) return msgs;

    const { hours, minutes } = dur;
    msgs.push({
      icon: '⏱️',
      text: isPunchedIn ? `You have worked ${hours}h ${minutes}m today.` : `You worked ${hours}h ${minutes}m today.`,
      color: '#0369A1',
      darkColor: '#7DD3FC', // the same sky blue, light enough for the dark theme
    });

    return msgs;
  };

  useEffect(() => {
    const msgs = getSystemMessages();
    if (msgs.length <= 1) return;
    const timer = setInterval(() => {
      Animated.timing(msgFade, { toValue: 0, duration: 300, useNativeDriver: true }).start(() => {
        setMsgIndex(prev => (prev + 1) % msgs.length);
        Animated.timing(msgFade, { toValue: 1, duration: 300, useNativeDriver: true }).start();
      });
    }, 4000);
    return () => clearInterval(timer);
  }, [isPunchedIn, punchInTime]); // eslint-disable-line react-hooks/exhaustive-deps

  const offlineBarVisible = useContext(OfflineBarContext);

  if (loading) {
    return (
      <View style={[styles.loadingContainer, { backgroundColor: theme.bg }]}>
        <ActivityIndicator size="large" color={COLORS.primary} />
      </View>
    );
  }

  return (
    // No bottom edge: Home is a tab, and the app's tab bar already sits over the phone's navigation bar (a
    // bottom safe edge added that space again — a blank strip above the tab bar)
    <SafeAreaView style={[styles.container, { backgroundColor: theme.bg }]} edges={['top', 'left', 'right']}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        // No page scrolling while the Check In / Out button is being swiped
        scrollEnabled={!swipeDragging}
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[COLORS.primaryDeep]} tintColor={COLORS.primaryDeep} />}
      >

        {offlineBarVisible && <View style={{ height: 32 }} />}
        {/* TOP BAR */}
        <View style={styles.topBar}>
          <View style={styles.logoAndGreeting}>
            {/* flex: 1 so a long name / location is cut with "…" instead of pushing the icons off screen */}
            <View style={{ flex: 1, marginRight: moderateScale(8) }}>
              <Text style={[styles.greetingHeader, { color: theme.textLight }]}>{getGreeting()}</Text>
              <Text style={[styles.userNameHeader, { color: theme.text }]} numberOfLines={1} allowFontScaling={false}>{user.employee_name || user.name}</Text>
              <View style={styles.locationBadge}>
                <MapPin color={theme.textLight} size={14} strokeWidth={2.5} />
                <Text style={[styles.locationText, { fontWeight: '700', color: theme.textLight }]} numberOfLines={1}>{locationName || 'Fetching location...'}</Text>
              </View>
            </View>
          </View>
          <View style={styles.headerRight}>
            {offlineCount > 0 && (
              <TouchableOpacity style={[styles.headerIcon, { backgroundColor: COLORS.primaryDeep, marginRight: 8 }]} onPress={syncOfflinePunches}>
                <History color="#FFF" size={18} />
              </TouchableOpacity>
            )}
            <TouchableOpacity style={[styles.headerIcon, { backgroundColor: theme.card }]} onPress={() => navigation.navigate('Notifications')}>
              <Bell color={theme.text} size={22} />
              {offlineCount > 0 && <View style={styles.offlineDot} />}
            </TouchableOpacity>
            <TouchableOpacity style={styles.avatarCircle} onPress={() => { if (!tabOpenFromHome.current?.('ProfileTab')) navigation.navigate('ProfileTab'); }}>
              <Image
                // No photo, or one that fails to load (e.g. deleted on the server): the placeholder, not a blank circle
                source={homePhoto && avatarFailed !== user.profile_pic ? homePhoto : PLACEHOLDER_AVATAR}
                onError={() => { const pic = user.profile_pic; retryPhoto(homePhoto).then((again) => { if (!again) setAvatarFailed(pic); }); }}
                style={styles.avatar}
                resizeMode="cover"
              />
            </TouchableOpacity>
          </View>
        </View>

        {/* Notifications refused on this phone: said here, with Turn on (edited by Bindhu 21-12-2026) */}
        <NotificationsOffBar />

        {/* SWIPE / PUNCH AREA */}
        <View style={styles.swipeBoxContainer}>
          <View style={[styles.punchCard, { backgroundColor: theme.card }]}>

            {/* Status row — only shown when punched in and time is known */}
            {isPunchedIn && !!punchInTime && (
              <View style={styles.punchStatusRow}>
                <View style={[styles.punchDot, { backgroundColor: '#39B54A' }]} />
                {/* edited by Bindhu 28-11-2026: one line on every phone / font size (iOS Larger Text, Bold Text): shrinks, never wraps */}
                <Text style={[styles.punchStatusText, { color: '#2E7D32', flexShrink: 1 }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
                  {/* with seconds (user 2026-12-15): "Checked in at 09:15:42 AM" */}
                  {`Checked in at ${format(punchInTime, 'hh:mm:ss a')}`}
                </Text>
              </View>
            )}

            {/* Action title: the next action — grey during the 1-minute gap after a punch (edited by Bindhu 28-11-2026: the
                status line above already says "Checked in at …", so the title doesn't repeat it, and the button only
                says "Please wait 0:42") */}
            <Text style={[styles.punchActionTitle, { color: punching || cooldownMs > 0 ? theme.textMuted : (isPunchedIn ? '#E91E63' : (theme.isDark ? '#39B54A' : '#1E7B34')) }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
              {punching
                ? (punchingType === 'OUT' ? 'Checking Out…' : 'Checking In…')
                : (isPunchedIn ? 'Check Out' : 'Check In')}
            </Text>

            {/* Swipe — or, for a selfie employee, one tap that opens the front camera */}
            <View style={{ width: '100%', height: SWIPE_TRACK_HEIGHT, marginTop: moderateScale(12) }}>
              {selfieMode ? (
                <TouchableOpacity
                  activeOpacity={0.85}
                  disabled={punching || checkingPunch || cooldownMs > 0}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: punching || checkingPunch || cooldownMs > 0, busy: punching || checkingPunch }}
                  onPress={() => handleSwipeComplete(true)}
                  accessibilityLabel={cooldownMs > 0
                    ? `${gapText(cooldownMs)}. You can punch again after one minute.${gapLocation ? ` Location: ${gapLocation}.` : ''}`
                    : `Take selfie to ${isPunchedIn ? 'check out' : 'check in'}`}
                  style={[styles.selfieBtn, {
                    height: SWIPE_TRACK_HEIGHT,
                    backgroundColor: cooldownMs > 0 && !punching ? '#94A3B8' : (isPunchedIn ? '#E91E63' : '#39B54A'),
                    opacity: punching || checkingPunch ? 0.75 : 1,
                  }]}
                >
                  {punching || checkingPunch ? (
                    <ActivityIndicator color="#FFF" />
                  ) : cooldownMs > 0 ? (
                    // edited by Bindhu 28-11-2026: the 1-minute gap — "Check Out in 0:42", one line on every phone
                    <>
                      <Timer color="#FFF" size={moderateScale(22)} />
                      {/* minWidth 0 lets the box shrink below its text's full width, so iOS's adjustsFontSizeToFit gets a
                          real width to fit into (otherwise the text could push past the button on narrow iPhones) */}
                      <View style={styles.selfieTextBox}>
                        <Text style={[styles.selfieBtnText, { fontVariant: ['tabular-nums'] }]} numberOfLines={1} ellipsizeMode="tail" adjustsFontSizeToFit minimumFontScale={0.6}>
                          {gapText(cooldownMs)}
                        </Text>
                        {/* Where that punch was made (edited by Bindhu 28-11-2026: was "1 min between punches") */}
                        {!!gapLocation && (
                          <Text style={styles.selfieGapNote} numberOfLines={1} ellipsizeMode="tail">
                            {gapLocation}
                          </Text>
                        )}
                      </View>
                    </>
                    // end
                  ) : (
                    <>
                      <Camera color="#FFF" size={moderateScale(22)} />
                      {/* One line on the narrowest phones (shrinks rather than wraps) */}
                      <Text style={styles.selfieBtnText} numberOfLines={1} ellipsizeMode="tail" adjustsFontSizeToFit minimumFontScale={0.65}>
                        {`Take selfie to ${isPunchedIn ? 'Check Out' : 'Check In'}`}
                      </Text>
                    </>
                  )}
                </TouchableOpacity>
              ) : (
              <SwipeToPunch
                isPunchedIn={isPunchedIn}
                loading={punching || checkingPunch}
                loadingType={punchingType || (isPunchedIn ? 'OUT' : 'IN')}
                onSwipeComplete={handleSwipeComplete}
                resetTrigger={cancelTrigger}
                trackHeight={SWIPE_TRACK_HEIGHT}
                // During the minute after a punch: that punch's place (in or out); otherwise the check-in place as before
                locationName={cooldownMs > 0 ? gapLocation : (isPunchedIn ? punchInAddress : '')}
                punchTime={isPunchedIn && punchInTime ? format(punchInTime, 'hh:mm:ss a') : null}
                cooldownText={cooldownMs > 0 ? gapText(cooldownMs) : null}
                onDragStart={() => setSwipeDragging(true)}
                onDragEnd={() => setSwipeDragging(false)}
              />
              )}
            </View>

            {/* Live status — always visible while punching */}
            {(punching || !!punchMessage) && (
              // edited by Bindhu 28-11-2026: dark mode — indigo tint with light text instead of the bright light strip // end
              <View style={[styles.punchMessageBanner, theme.isDark && { backgroundColor: '#4F46E526', borderColor: '#4F46E566' }]}>
                <ActivityIndicator size="small" color={theme.isDark ? '#A5B4FC' : COLORS.primaryDeep} style={{ marginRight: 8 }} />
                <Text style={[styles.punchMessageText, theme.isDark && { color: '#C7D2FE' }]}>
                  {punchMessage || (isPunchedIn ? 'Processing check out...' : 'Processing check in...')}
                </Text>
              </View>
            )}

          </View>
        </View>

        {/* System message ticker */}
        {(() => {
          const msgs = getSystemMessages();
          if (!msgs.length) return null;
          const msg = msgs[msgIndex % msgs.length];
          return (
            // edited by Bindhu 28-11-2026: dark mode — a soft blue tint of the page with light-blue text instead of the
            // bright light strip (light mode unchanged) // end
            <Animated.View style={[styles.sysMsgBar, { opacity: msgFade, borderLeftColor: theme.isDark ? '#38BDF8' : msg.color }, theme.isDark && { backgroundColor: '#0EA5E91F' }]}>
              <Text style={styles.sysMsgIcon}>{msg.icon}</Text>
              <Text style={[styles.sysMsgText, { color: theme.isDark ? '#7DD3FC' : msg.color }]} numberOfLines={2}>{msg.text}</Text>
              {msgs.length > 1 && (
                <Text style={styles.sysMsgDots}>{msgs.map((_, i) => i === msgIndex % msgs.length ? '●' : '○').join(' ')}</Text>
              )}
            </Animated.View>
          );
        })()}

        {/* 2×2 GRID */}
        <View style={styles.grid}>
          <TouchableOpacity style={[styles.gridCard, { backgroundColor: theme.card }, attendanceMenu.blurred && styles.blurred]} activeOpacity={0.7} onPress={attendanceMenu.onPress}>
            <View style={[styles.gridIcon, { backgroundColor: tintBg('#2196F3', theme, '#E3F2FD') }]}>
              {attendanceMenu.blurred ? <Lock color={theme.textMuted} size={20} /> : <Clock color="#2196F3" size={20} />}
            </View>
            <Text style={[styles.gridVal, { color: theme.text }]}>Attendance</Text>
            <Text style={[styles.gridLabel, { color: theme.textLight }]} numberOfLines={2}>{attendanceMenu.note || 'View History'}</Text>
          </TouchableOpacity>

          <TouchableOpacity style={[styles.gridCard, { backgroundColor: theme.card }, salaryMenu.blurred && styles.blurred]} activeOpacity={0.7} onPress={salaryMenu.onPress}>
            <View style={[styles.gridIcon, { backgroundColor: tintBg('#F1C40F', theme, '#FFF9C4') }]}>
              {salaryMenu.blurred ? <Lock color={theme.textMuted} size={20} /> : <DollarSign color="#F1C40F" size={20} />}
            </View>
            <Text style={[styles.gridVal, { color: theme.text }]}>Salary</Text>
            <Text style={[styles.gridLabel, { color: theme.textLight }]} numberOfLines={2}>{salaryMenu.note || 'Check Payroll'}</Text>
          </TouchableOpacity>

        </View>

        {/* Leave, Expense, Regularization and the approvals live in the Requests / Approvals tabs */}

        {/* CLIENT VISIT */}
        <TouchableOpacity
          style={[styles.visitButton, { backgroundColor: theme.card }, visitMenu.blurred && styles.blurred]}
          activeOpacity={0.8}
          onPress={visitMenu.onPress}
        >
          <View style={styles.visitButtonLeft}>
            <View style={styles.visitIconBox}>
              <Navigation color="#FFF" size={20} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.visitBtnTitle, { color: theme.text }]} numberOfLines={1}>Client Visit</Text>
              <Text style={[styles.visitBtnSub, { color: theme.textLight }]} numberOfLines={2}>{visitMenu.note || 'Track your client meetings'}</Text>
            </View>
          </View>
          {visitMenu.blurred ? <Lock color={theme.textMuted} size={18} /> : <ChevronRight color={theme.textLight} size={20} />}
        </TouchableOpacity>

        {/* MY TEAM — only for someone with a team they authorise / approve leave for */}
        <TeamTile user={user} />

        {/* UPCOMING EVENTS DROPDOWN */}
        <View style={[styles.eventsSection, { backgroundColor: theme.card }]}>
          <TouchableOpacity style={styles.eventsHeader} onPress={toggleEvents} activeOpacity={0.8}>
            <View style={styles.eventsHeaderLeft}>
              <CalendarIcon color={iconColor(COLORS.primaryDeep, theme)} size={20} />
              <Text style={[styles.eventsSectionTitle, { color: theme.text }]}>Upcoming Events</Text>
            </View>
            {eventsOpen
              ? <ChevronUp color={theme.textLight} size={20} />
              : <ChevronDown color={theme.textLight} size={20} />
            }
          </TouchableOpacity>

          {eventsOpen && (
            <View style={{ padding: 12 }}>
              <CalendarWidget userId={user.user_id} />
            </View>
          )}
        </View>

      </ScrollView>

      {/* While the punch check or save runs, nothing else on Home can be tapped (no other popup or page opens
          and leaves the punch dialog behind it) */}
      {(checkingPunch || punching) && (
        <View style={StyleSheet.absoluteFill} onStartShouldSetResponder={() => true} accessible={false} testID="punch-busy-shield" />
      )}

      {/* SHIFT POLICY CONFIRM MODAL — shown before both Punch IN and Punch OUT */}
      <ShiftConfirmModal
        visible={showShiftConfirm}
        type={shiftConfirmType}
        punching={punching}
        onCancel={onShiftCancel}
        onConfirm={onShiftOk}
        onShow={onShiftShown}
      />

      <SelfieCameraModal
        visible={!!selfieFor}
        direction={selfieFor}
        onCapture={async (photoUri) => {
          const type = selfieFor;
          setSelfieFor(null);
          // The photo is kept first: no photo kept, no punch
          let keptUri;
          setCheckingPunch(true); // spinner on the button while the photo is shrunk and kept
          try {
            keptUri = await keepSelfiePhoto(photoUri);
            setCheckingPunch(false);
          } catch (e) {
            setCheckingPunch(false);
            console.log('[Punch] selfie not kept', e?.message);
            setCancelTrigger((t) => t + 1);
            showAlert('error', 'Photo not saved', `Your selfie could not be saved, so you are not ${type === 'OUT' ? 'checked out' : 'checked in'} yet. Please free some space on your phone and try again.`);
            return;
          }
          processPunch(type, { keptUri });
        }}
        onCancel={() => { setSelfieFor(null); setCancelTrigger((t) => t + 1); }}
      />
      <CustomAlert config={alertCfg} onClose={() => setAlertCfg(null)} />
      <LocationDisclosureModal
        visible={showLocationDisclosure}
        onAccept={handleDisclosureAccept}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F9FAFB', overflow: 'hidden' },
  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#F9FAFB' },
  scroll: { flexGrow: 1, padding: moderateScale(20), paddingBottom: moderateScale(110) },

  topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: moderateScale(16) },
  logoAndGreeting: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  headerLogo: { width: moderateScale(44), height: moderateScale(44), marginRight: moderateScale(16), marginLeft: 4 },
  greetingHeader: { fontSize: moderateScale(13), color: COLORS.textLight, fontWeight: '600' },
  userNameHeader: { fontSize: moderateScale(24), fontWeight: '900', color: COLORS.text, letterSpacing: -0.5 },
  locationBadge: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  locationText: { fontSize: moderateScale(11), color: COLORS.textLight, marginLeft: 4, fontWeight: '600', flexShrink: 1 },
  headerRight: { flexDirection: 'row', alignItems: 'center' },
  headerIcon: { width: moderateScale(44), height: moderateScale(44), borderRadius: moderateScale(22), backgroundColor: '#FFF', justifyContent: 'center', alignItems: 'center', marginRight: moderateScale(10), ...SHADOWS.light },
  offlineDot: { position: 'absolute', top: 10, right: 10, width: moderateScale(9), height: moderateScale(9), borderRadius: 5, backgroundColor: COLORS.primary, borderWidth: 1.5, borderColor: '#FFF' },
  avatarCircle: { width: moderateScale(44), height: moderateScale(44), borderRadius: moderateScale(22), overflow: 'hidden', borderWidth: 2, borderColor: '#FFF', ...SHADOWS.light },
  avatar: { width: '100%', height: '100%' },

  swipeBoxContainer: { marginBottom: moderateScale(20) },
  punchCard: {
    borderRadius: moderateScale(20),
    padding: moderateScale(18),
    ...SHADOWS.light,
  },
  punchStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: moderateScale(4),
  },
  punchDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 8,
  },
  punchStatusText: {
    fontSize: moderateScale(12),
    fontWeight: '600',
  },
  selfieBtn: {
    width: '100%', borderRadius: 999, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: moderateScale(10), ...SHADOWS.light,
  },
  selfieBtnText: { color: '#FFF', fontSize: moderateScale(16), fontWeight: '800', flexShrink: 1 },
  selfieGapNote: { color: '#FFF', fontSize: moderateScale(10), fontWeight: '600', opacity: 0.9, marginTop: 2 }, // edited by Bindhu 28-11-2026 // end
  selfieTextBox: { flexShrink: 1, minWidth: 0, alignItems: 'center' }, // edited by Bindhu 28-11-2026 // end
  punchActionTitle: {
    fontSize: moderateScale(22),
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  punchMessageBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EEF2FF',
    borderRadius: moderateScale(12),
    paddingVertical: moderateScale(10),
    paddingHorizontal: moderateScale(14),
    marginTop: moderateScale(12),
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  punchMessageText: {
    fontSize: moderateScale(13),
    fontWeight: '600',
    color: COLORS.primaryDeep,
    flexShrink: 1,
  },

  sysMsgBar: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#F0F4FF',
    borderRadius: moderateScale(14), paddingVertical: moderateScale(10),
    paddingHorizontal: moderateScale(14), marginBottom: moderateScale(16),
    borderLeftWidth: 4, borderLeftColor: '#4F46E5',
  },
  sysMsgIcon: { fontSize: moderateScale(16), marginRight: moderateScale(8) },
  sysMsgText: { flex: 1, fontSize: moderateScale(12), fontWeight: '700', lineHeight: moderateScale(18) },
  sysMsgDots: { fontSize: moderateScale(8), color: '#9CA3AF', marginLeft: moderateScale(8) },

  punchedInCard: { flexDirection: 'row', backgroundColor: '#FFEBEB', height: moderateScale(68), borderRadius: moderateScale(34), alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: moderateScale(8), ...SHADOWS.light },
  punchedInLeft: { flexDirection: 'row', alignItems: 'center', flex: 1, paddingLeft: moderateScale(12) },
  punchedInTextStack: { marginLeft: moderateScale(12), flex: 1, marginRight: moderateScale(8) },
  punchedInTime: { fontSize: moderateScale(13), fontWeight: '800', color: COLORS.text, marginBottom: 1 },
  punchedInLoc: { fontSize: moderateScale(11), color: COLORS.textLight, fontWeight: '600' },
  clockOutBtn: { width: moderateScale(52), height: moderateScale(52), borderRadius: moderateScale(26), backgroundColor: '#FFD1D1', justifyContent: 'center', alignItems: 'center' },

  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', marginBottom: moderateScale(24) },
  blurred: { opacity: 0.45 },
  gridCard: { width: '48%', backgroundColor: '#FFF', borderRadius: moderateScale(24), padding: moderateScale(20), marginBottom: moderateScale(16), ...SHADOWS.light },
  gridIcon: { width: moderateScale(40), height: moderateScale(40), borderRadius: moderateScale(12), justifyContent: 'center', alignItems: 'center', marginBottom: moderateScale(12) },
  gridVal: { fontSize: moderateScale(16), fontWeight: '900', color: COLORS.text, marginBottom: 2 },
  gridLabel: { fontSize: moderateScale(11), color: COLORS.textLight, fontWeight: '500' },


  // Visit Button
  visitButton: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: '#FFF', borderRadius: moderateScale(24), padding: moderateScale(20), marginBottom: moderateScale(24), ...SHADOWS.light
  },
  visitButtonLeft: { flexDirection: 'row', alignItems: 'center', flex: 1, marginRight: moderateScale(8) },
  visitIconBox: { width: moderateScale(44), height: moderateScale(44), borderRadius: moderateScale(14), backgroundColor: COLORS.primaryDeep, justifyContent: 'center', alignItems: 'center', marginRight: moderateScale(16) },
  visitBtnTitle: { fontSize: moderateScale(16), fontWeight: '900', color: COLORS.text, marginBottom: 2 },
  visitBtnSub: { fontSize: moderateScale(11), color: COLORS.textLight, fontWeight: '600' },

  // Events Dropdown
  eventsSection: { backgroundColor: '#FFF', borderRadius: moderateScale(24), overflow: 'hidden', ...SHADOWS.light, marginBottom: moderateScale(16) },
  eventsHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: moderateScale(18) },
  eventsHeaderLeft: { flexDirection: 'row', alignItems: 'center' },
  eventsSectionTitle: { fontSize: moderateScale(16), fontWeight: '800', color: COLORS.text, marginLeft: moderateScale(10) },
  eventsBody: { borderTopWidth: 1, borderTopColor: '#F3F4F6', paddingHorizontal: moderateScale(18), paddingBottom: moderateScale(12), paddingTop: 4 },
  eventsLoading: { flexDirection: 'row', alignItems: 'center', paddingVertical: moderateScale(16) },
  eventsLoadingText: { marginLeft: moderateScale(10), color: COLORS.textLight, fontWeight: '600' },
  eventsEmpty: { color: COLORS.textLight, textAlign: 'center', paddingVertical: moderateScale(20), fontWeight: '600' },
  eventRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: moderateScale(10), borderBottomWidth: 1, borderBottomColor: '#F9FAFB' },
  eventDot: { width: moderateScale(10), height: moderateScale(10), borderRadius: 5, marginRight: moderateScale(14) },
  eventName: { fontSize: moderateScale(14), fontWeight: '800', color: COLORS.text },
  eventMeta: { fontSize: moderateScale(11), color: COLORS.textLight, marginTop: 2, fontWeight: '600' },

  // Modal
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center', padding: moderateScale(20) },
  modalCard: { width: '100%', backgroundColor: '#FFF', borderRadius: moderateScale(32), padding: moderateScale(24), alignItems: 'center' },
  modalPowerCircle: { width: moderateScale(80), height: moderateScale(80), borderRadius: moderateScale(40), backgroundColor: '#FFF0F0', justifyContent: 'center', alignItems: 'center', marginBottom: moderateScale(20), borderWidth: 1, borderColor: '#FFE4E4' },
  modalTitle: { fontSize: moderateScale(22), fontWeight: '900', color: COLORS.text, textAlign: 'center', marginBottom: moderateScale(10) },
  modalSub: { fontSize: moderateScale(14), color: COLORS.textLight, textAlign: 'center', lineHeight: 20, marginBottom: moderateScale(32) },
  modalBtns: { flexDirection: 'row', width: '100%', justifyContent: 'space-between' },
  // Outlined, like the Leave / Loan forms' secondary button (this pop-up's card is always white)
  cancelBtn: { flex: 1, paddingVertical: moderateScale(16), marginRight: moderateScale(12), borderRadius: moderateScale(16), borderWidth: 1, borderColor: '#E5E7EB', alignItems: 'center', backgroundColor: 'transparent' },
  cancelBtnText: { color: COLORS.text, fontWeight: '700' },
  logoutBtn: { flex: 1, paddingVertical: moderateScale(16), borderRadius: moderateScale(16), backgroundColor: COLORS.danger, alignItems: 'center' },
  logoutBtnText: { color: '#FFF', fontWeight: '800' },
});

export default HomeScreen;
