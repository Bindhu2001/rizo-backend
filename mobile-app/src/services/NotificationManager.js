import * as Notifications from 'expo-notifications';
import * as BackgroundFetch from 'expo-background-fetch';
import * as TaskManager from 'expo-task-manager';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLoggedUser, getLeavesLocal, saveNotificationLocal, saveNotificationOnce, markNotificationsAsReadLocal } from './LocalDB';
import { saveShownReminders, clearShiftReminders, refreshShiftReminders } from './ShiftReminders';
import * as Network from 'expo-network';
import { clearRevampToken, PushTokenApi, AnnouncementsApi } from './RevampApi';
import { API_ENDPOINTS } from '../constants/Config';
import { countPendingApprovals, pendingApprovalsMessage } from './PendingApprovals';
import axios from 'axios';
import { Platform } from 'react-native';
import { emitServerPunch } from './ServerPunchEvents';
import { dmy } from './DateText'; // dates as dd-mm-yyyy (edited by Bindhu 19-12-2026)

const BG_TASK_NAME = 'rizo-status-check';
// Silent pushes (data only, no alert) — e.g. PUNCH_SYNC from rizo-revamp when a biometric punch lands
const BG_PUSH_TASK_NAME = 'rizo-silent-push';
const ANN_SEEDED_KEY = (userId) => `announcements_seeded_${userId}`;
// Leave / regularisation / expense decisions: the first check after sign-in only records what is already there
const STATUS_SEEDED_KEY = (userId, kind) => `status_seeded_${kind}_${userId}`;
// edited by Bindhu 28-11-2026: who the 'waiting for your approval' reminder was last given to since a sign-in — removed
// at sign-out, so the first check after every sign-in reminds once (services/PendingApprovals.js) // end
const APPROVAL_REMINDER_KEY = 'approval_reminder_user';
// Shown at once. Android: on the app's own 'default' channel (made in setup(), the one the shift reminders and server
// pushes use) instead of the library's fallback channel
const IMMEDIATE_TRIGGER = Platform.OS === 'android' ? { channelId: 'default' } : null;

// Configure Expo Notifications globally
// edited by Bindhu 31-12-2026: the same punch reminder a second time (the server's and the phone's own copy, or sent
// again) while the app is open: neither shown nor heard (user 2026-12-31). A short-hours alert with a new figure is
// not the same one, so the text counts too.
const reminderKey = (n) => {
  const content = n?.request?.content;
  const ref = String(content?.data?.ref || '');
  return ref.startsWith('shift_') ? `${ref}|${content?.body || ''}` : null;
};
const remindersSeen = new Set();
const cameBefore = async (notification) => {
  const key = reminderKey(notification);
  if (!key) return false;
  if (remindersSeen.has(key)) return true;
  remindersSeen.add(key);
  // Came while the app was closed, and still in the phone's notification bar
  const inBar = await Notifications.getPresentedNotificationsAsync().catch(() => []);
  return inBar.some((n) => reminderKey(n) === key);
};
Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const show = !(await cameBefore(notification).catch(() => false));
    return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: show };
  },
});

// When a notification arrived, in ms (undefined = not known): an iPhone gives seconds, Android ms. Never later than now
// (another clock). The Notifications page shows the exact time, and one that came while the app was closed is only
// saved when the app opens — added by Bindhu 31-12-2026
const arrivedAt = (notification) => {
  const n = Number(notification?.date);
  if (!(n > 0)) return undefined;
  return Math.min(Math.round(n < 1e11 ? n * 1000 : n), Date.now());
};

class NotificationManager {
  static isChecking = false;
  static lastCheckTime = 0;
  static CHECK_COOLDOWN_MS = 30 * 1000; // 30 seconds

  static async setup() {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'default',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#FF231F7C',
      });
    }

    // edited by Bindhu 21-12-2026: before the permission question — with notifications refused the app stopped here, and
    // neither the background check nor the wake-up pushes (a biometric punch, a device reset) worked. Notifications
    // turned on later in the phone's Settings then work at once.
    await NotificationManager.registerBackgroundFetch();
    await Notifications.registerTaskAsync(BG_PUSH_TASK_NAME).catch((e) =>
      console.log('[NotificationManager] Silent push task not registered:', e?.message));

    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== 'granted') {
      console.log('[NotificationManager] Notifications are not allowed on this phone'); // Home says so (NotificationsOffBar)
    }
  }

  // edited by Bindhu 21-12-2026: punches still waiting on this phone (made offline) go to the server from the background
  // check too, not only when the app is opened — the server's "Not checked out yet" looks at the punches it has.
  // Only when each one already has its location: with the app closed the phone gives none, and it would go without.
  static async sendWaitingPunches() {
    try {
      const { initDB } = require('./LocalDB');
      const db = await initDB();
      const rows = await db.getAllAsync("SELECT latitude, longitude FROM attendance WHERE sync_status = 'PENDING'");
      const located = (r) => Math.abs(parseFloat(r.latitude) || 0) >= 0.0001 || Math.abs(parseFloat(r.longitude) || 0) >= 0.0001;
      if (!rows.length || !rows.every(located)) return;
      await require('./SyncService').default.syncAll(); // loaded here: SyncService imports this file
    } catch (e) {
      console.log('[NotificationManager] waiting punches not sent:', e?.message);
    }
  }

  // A biometric / web punch was recorded (PUNCH_SYNC push): re-plan the shift reminders from every punch, so a
  // "check in" / "check out" reminder that punch answers is cancelled before it fires
  static async onPunchSync() {
    // edited by Bindhu 15-12-2026: Home's button asks the server at once too (a web / biometric punch while the app
    // is open), not only the reminders
    emitServerPunch();
    const user = await getLoggedUser();
    if (user?.user_id) await refreshShiftReminders(user.user_id, { forceFetch: true });
  }

  static async registerBackgroundFetch() {
    try {
      await BackgroundFetch.registerTaskAsync(BG_TASK_NAME, {
        minimumInterval: 15 * 60, // 15 minutes
        stopOnTerminate: false,   // keep running after app is killed (Android)
        startOnBoot: true,        // restart after device reboot
      });
      console.log('[NotificationManager] Background fetch registered');
    } catch (e) {
      console.log('[NotificationManager] Background fetch already registered or failed:', e.message);
    }
  }

  static async triggerLocalNotification(title, message, type) {
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body: message,
        data: { type },
        sound: 'default', // iOS shows a local notification silently unless it asks for a sound
      },
      trigger: IMMEDIATE_TRIGGER,
    });
  }

  static async isStatusSeeded(user, kind) {
    return (await AsyncStorage.getItem(STATUS_SEEDED_KEY(user.user_id, kind)).catch(() => null)) === '1';
  }

  static async markStatusSeeded(user, kind) {
    await AsyncStorage.setItem(STATUS_SEEDED_KEY(user.user_id, kind), '1').catch(() => {});
  }

  // A decision not seen on this phone yet: saved to the Notifications screen, and shown as an alert — except on
  // the first check after sign-in, when it is saved as read so a login is not a burst of old approvals
  static async recordStatus(user, ref, title, message, type, seeded) {
    const { initDB } = require('./LocalDB');
    const db = await initDB();
    // edited by Bindhu 28-11-2026: per person — on a shared phone each person keeps their own copy // end
    const existing = await db.getFirstAsync(`SELECT id FROM notifications WHERE type = ? AND user_id = ?`, [ref, user.user_id]);
    if (existing) return;
    const notifId = await saveNotificationLocal({ userId: user.user_id, title, message, type: ref });
    if (seeded) await this.triggerLocalNotification(title, message, type);
    else await markNotificationsAsReadLocal(user.user_id, notifId);
  }

  // A server push (PHP approvals) carries data.ref = the same key the status checks below use
  // (leave_12_APPROVED, ...). Saving it here means the background check never shows that
  // decision a second time, and the push also appears in the Notifications screen.
  static async recordPush(notification) {
    try {
      const content = notification?.request?.content;
      const ref = content?.data?.ref;
      if (!ref) return;
      const user = await getLoggedUser();
      if (!user?.user_id) return;
      await saveNotificationOnce({ // per person (shared phone)
        userId: user.user_id,
        title: content.title || '',
        message: content.body || '',
        type: ref,
        at: arrivedAt(notification),
      });
    } catch (e) {
      console.log('[NotificationManager] recordPush error:', e?.message);
    }
  }

  // Pushes that arrived while the app was closed are still in the notification tray
  static async recordPresentedPushes() {
    try {
      const presented = await Notifications.getPresentedNotificationsAsync();
      for (const n of presented) await NotificationManager.recordPush(n);
    } catch (_) {}
  }

  // Everything that popped up while nobody was looking goes into the bell list: what is still in the phone's
  // notification bar, and the phone's own punch reminders even when swiped away — added by Bindhu 31-12-2026
  static async recordShown() {
    await NotificationManager.recordPresentedPushes();
    const user = await getLoggedUser().catch(() => null);
    await saveShownReminders(user?.user_id);
  }

  // Bypass cooldown — use when a status change is expected immediately
  static async forceCheck() {
    this.lastCheckTime = 0;
    return this.checkStatusChanges();
  }

  static async checkStatusChanges() {
    await NotificationManager.recordShown(); // on this phone only, so every time; the server checks below have a pause
    if (this.isChecking) return;
    if (Date.now() - this.lastCheckTime < this.CHECK_COOLDOWN_MS) return;
    this.isChecking = true;

    try {
      const user = await getLoggedUser();
      if (!user) {
        this.isChecking = false;
        return;
      }

      // edited by Bindhu 28-11-2026: requests that wait on this person, once after each sign-in // end
      await this.remindPendingApprovals(user);

      // Check Leaves Status
      await this.checkLeavesDiff(user);

      // Check Regularization Status
      await this.checkRegDiff(user);

      // Check Expense Status
      await this.checkExpenseDiff(user);

      // New company announcements
      await this.checkAnnouncements(user);

      this.lastCheckTime = Date.now();
    } catch (e) {
      console.log('[NotificationManager] Error checking status:', e);
    } finally {
      this.isChecking = false;
    }
  }

  static async getPushToken() {
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const tokenData = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    return tokenData?.data || null;
  }

  static async registerAndSendToken(userId) {
    let token = null;
    try {
      token = await NotificationManager.getPushToken();
    } catch (e) {
      console.log('[NotificationManager] Push token unavailable:', e.message);
      return;
    }
    if (!token || !userId) return;

    // Each backend separately — one failing must not skip the other
    try {
      // PHP API pushes leave / regularisation / expense decisions to this phone instantly
      await axios.post(API_ENDPOINTS.REGISTER_PUSH_TOKEN, { user_id: userId, push_token: token, platform: Platform.OS }, { timeout: 5000 });
    } catch (e) {
      console.log('[NotificationManager] Production API token registration failed:', e.message);
    }
    try {
      // rizo-revamp pushes Connect-to-HR replies straight to this phone
      await PushTokenApi.register(token, Platform.OS);
    } catch (e) {
      console.log('[NotificationManager] rizo-revamp token registration failed:', e.message);
    }
  }

  // On logout: stop this phone receiving the signed-out user's notifications.
  // Best-effort — never blocks logout.
  static async unregisterToken(userId) {
    // Shift reminders and the rizo-revamp sign-in are per-user — never leave them for the next login
    await clearShiftReminders(userId).catch(() => {});
    // edited by Bindhu 28-11-2026: this person's notifications leave the phone's notification bar too — the next person
    // to sign in would otherwise get them copied into their own list (recordPresentedPushes) and see their count on the
    // app icon. Their list in the app stays for when they sign in again. Next sign-in: the approvals reminder again.
    await Notifications.dismissAllNotificationsAsync().catch(() => {});
    await Notifications.setBadgeCountAsync(0).catch(() => {});
    await AsyncStorage.removeItem(APPROVAL_REMINDER_KEY).catch(() => {});
    // end
    // edited by Bindhu 21-12-2026: offline the token is not asked for — the servers can't be told anyway, and an iPhone
    // with no internet may never answer, which would leave "Signing out…" up for good (Terms screen, offline Agree).
    let offline = false;
    try {
      const net = await Network.getNetworkStateAsync();
      offline = !net.isConnected || !net.isInternetReachable;
    } catch (_) {}
    let token = null;
    try { if (!offline) token = await NotificationManager.getPushToken(); } catch (_) {}
    if (token) {
      // Detach from rizo-revamp first — it needs the sign-in that is cleared just below
      try {
        await PushTokenApi.remove(token);
      } catch (e) {
        console.log('[NotificationManager] rizo-revamp token unregister failed:', e.message);
      }
    }
    await clearRevampToken();
    if (userId && token) {
      try {
        await axios.post(API_ENDPOINTS.UNREGISTER_PUSH_TOKEN, { user_id: userId, push_token: token }, { timeout: 4000 });
      } catch (e) {
        console.log('[NotificationManager] PHP API token unregister failed:', e.message);
      }
    }
  }

  // edited by Bindhu 28-11-2026
  // Once after each sign-in: what waits on this person in the Approvals tab — pushes sent while they were signed out
  // (or while a shared phone was someone else's) never reached them. Shown as an alert and kept in Notifications.
  // Nothing readable (offline): tried again on the next check.
  static async remindPendingApprovals(user) {
    try {
      if (!user?.user_id) return;
      const done = await AsyncStorage.getItem(APPROVAL_REMINDER_KEY).catch(() => null);
      if (done === String(user.user_id)) return;
      const counts = await countPendingApprovals(user);
      if (!counts) return;
      await AsyncStorage.setItem(APPROVAL_REMINDER_KEY, String(user.user_id)).catch(() => {});
      const message = pendingApprovalsMessage(counts);
      if (!message) return;
      const title = '📝 Waiting for your approval';
      await saveNotificationLocal({ userId: user.user_id, title, message, type: `approvals_due_${Date.now()}` });
      await this.triggerLocalNotification(title, message, 'APPROVALS_DUE');
    } catch (e) {
      console.log('[NotificationManager] remindPendingApprovals error:', e?.message);
    }
  }
  // end

  static async checkLeavesDiff(user) {
    // 1. Fetch Leave History from Server
    try {
      const res = await axios.post(API_ENDPOINTS.LEAVE_HISTORY, { user_id: user.user_id, filter: 'all' }, { timeout: 10000 });
      if (res.data && res.data.success === 1 && res.data.data) {
        const seeded = await this.isStatusSeeded(user, 'leave');
        const serverLeaves = res.data.data;
        const localLeaves = await getLeavesLocal(user.user_id);
        
        // Let's create a map for local leaves assuming local DB ID is similar or we use from_date to match
        // Or better yet, we just check if any server leaves correspond to local Leaves and the status changed... 
        // Actually, easiest way is to track "Already Notified statuses" 
        // Since we don't have Server DB ID mapped locally easily, let's just track the last status observed from Server.
        // Wait, for simplicity, let's keep a history of "Notified Server Leaves". 
        // A simpler logic is: if a leave has status "Approved" or "Rejected", check if it exists in Notifications DB.
        
        for (const sLeave of serverLeaves) {
            const serverStatus = (sLeave.leave_status || sLeave.status || '').toUpperCase();
            const leaveId = sLeave.leave_id || sLeave.id;
            
            const isAuthorised = serverStatus === 'AUTHORISED' || serverStatus === 'AUTHORIZED';
            const isCancelled = serverStatus === 'CANCELLED' || serverStatus === 'CANCELED';
            if ((serverStatus === 'APPROVED' || serverStatus === 'REJECTED' || isAuthorised || isCancelled) && leaveId) {
                let title = '';
                if (serverStatus === 'APPROVED') title = 'Leave Approved ✅';
                else if (serverStatus === 'REJECTED') title = 'Leave Rejected ❌';
                else if (isAuthorised) title = 'Leave Authorised 🛡️';
                else if (isCancelled) title = 'Leave Cancelled ⚠️';

                const dateText = dmy(sLeave.from_date) || 'your request';
                const action = isCancelled ? 'cancelled' : serverStatus.toLowerCase();
                const message = `Your leave (${sLeave.leave_name || 'request'}) for ${dateText} was ${action}.`;

                const normalizedStatus = isAuthorised ? 'AUTHORISED' : (isCancelled ? 'CANCELLED' : serverStatus);
                const uniqueNotifIdRef = `leave_${leaveId}_${normalizedStatus}`;
                await this.recordStatus(user, uniqueNotifIdRef, title, message, 'LEAVE', seeded);
            }
        }
        if (!seeded) await this.markStatusSeeded(user, 'leave');
      }
    } catch(e) {
      console.log('[NotificationManager] checkLeavesDiff error:', e);
    }
  }

  static async checkRegDiff(user) {
    try {
      // Check current month and previous month
      const now = new Date();
      const currentMonth = `${now.getFullYear()}-${(now.getMonth() + 1).toString().padStart(2, '0')}`;
      const prev = new Date(now.setMonth(now.getMonth() - 1));
      const prevMonth = `${prev.getFullYear()}-${(prev.getMonth() + 1).toString().padStart(2, '0')}`;

      const months = [currentMonth, prevMonth];
      const seeded = await this.isStatusSeeded(user, 'reg');
      let allFetched = true;

      for (const month of months) {
        const res = await axios.post(API_ENDPOINTS.REGULARISATION_LOGS, { user_id: user.user_id, month }, { timeout: 10000 });
        if (res.data && res.data.success === 1 && res.data.data) {
          const serverRegs = res.data.data;
          for (const sReg of serverRegs) {
            const serverStatus = sReg.status?.toUpperCase() || 'PENDING';
            const isCancelled = serverStatus === 'CANCELLED' || serverStatus === 'CANCELED';
            if (serverStatus === 'APPROVED' || serverStatus === 'REJECTED' || isCancelled) {
              let title;
              if (serverStatus === 'APPROVED') title = 'Regularization Approved ✅';
              else if (serverStatus === 'REJECTED') title = 'Regularization Rejected ❌';
              else title = 'Regularization Cancelled ⚠️';
              const dateText = sReg.punch_date || sReg.reg_date || sReg.date || 'your request';
              const action = isCancelled ? 'cancelled' : serverStatus.toLowerCase();
              const message = `Your attendance regularization for ${dateText} was ${action}.`;

              const normalizedStatus = isCancelled ? 'CANCELLED' : serverStatus;
              const regId = sReg.reg_id || sReg.id || sReg.regularisation_id;
              const uniqueNotifIdRef = `reg_${regId}_${normalizedStatus}`;
              await this.recordStatus(user, uniqueNotifIdRef, title, message, 'REGULARIZATION', seeded);
            }
          }
        } else {
          allFetched = false;
        }
      }
      if (!seeded && allFetched) await this.markStatusSeeded(user, 'reg');
    } catch(e) {
      console.log('[NotificationManager] checkRegDiff error:', e);
    }
  }

  // Unread announcements this phone has not shown yet. rizo-revamp pushes one the moment it is
  // published (data.ref = ann_<id>, recorded by recordPush); this catches scheduled ones whose
  // publish date has come, and any push that never arrived. The first check after sign-in only
  // records what is already there, so a new install is not flooded with old announcements.
  static async checkAnnouncements(user) {
    try {
      const res = await AnnouncementsApi.list();
      const rows = Array.isArray(res?.data) ? res.data : [];
      const seededKey = ANN_SEEDED_KEY(user.user_id);
      const seeded = (await AsyncStorage.getItem(seededKey).catch(() => null)) === '1';
      const { initDB } = require('./LocalDB');
      const db = await initDB();
      for (const a of rows) {
        if (a.is_read) continue;
        const ref = `ann_${a.announcement_pkey}`;
        const existing = await db.getFirstAsync(`SELECT id FROM notifications WHERE type = ? AND user_id = ?`, [ref, user.user_id]); // per person (shared phone)
        if (existing) continue;
        const prefix = a.category === 'Emergency' ? '🚨 Emergency' : a.category === 'Important' ? '📌 Important' : '📢 Announcement';
        const title = `${prefix}: ${a.title}`;
        const message = String(a.message || '').replace(/\s+/g, ' ').trim().slice(0, 120);
        const notifId = await saveNotificationLocal({ userId: user.user_id, title, message, type: ref });
        // First check after sign-in: kept in the list, but as read — old announcements are not 37 new alerts
        if (!seeded) await markNotificationsAsReadLocal(user.user_id, notifId);
        if (seeded) {
          await Notifications.scheduleNotificationAsync({
            content: { title, body: message, data: { type: 'ANNOUNCEMENT', id: Number(a.announcement_pkey) }, sound: 'default' },
            trigger: IMMEDIATE_TRIGGER,
          });
        }
      }
      if (!seeded) await AsyncStorage.setItem(seededKey, '1').catch(() => {});
    } catch (e) {
      console.log('[NotificationManager] checkAnnouncements error:', e?.message);
    }
  }

  static async checkExpenseDiff(user) {
    try {
      const res = await axios.get(`${API_ENDPOINTS.GET_SUBMITTED_EXPENSES}?user_id=${user.user_id}`, { timeout: 10000 });
      if (res.data && res.data.success === 1 && res.data.data) {
        const seeded = await this.isStatusSeeded(user, 'exp');
        const serverExpenses = res.data.data;
        for (const sExp of serverExpenses) {
          const serverStatus = sExp.expense_status?.toUpperCase() || 'PENDING';
          const isCancelled = serverStatus === 'CANCELLED' || serverStatus === 'CANCELED';
          const isAuthorised = serverStatus === 'AUTHORISED' || serverStatus === 'AUTHORIZED';
          // Treat AUTHORISED as APPROVED when same person is both authorizer and approver
          const isSelfAuth = isAuthorised && sExp.authorized_by && sExp.approved_by && sExp.authorized_by === sExp.approved_by;
          const effectiveStatus = isSelfAuth ? 'APPROVED' : serverStatus;

          const expId = sExp.emp_expenses_pkey || sExp.expense_id || sExp.id;
          if ((effectiveStatus === 'APPROVED' || serverStatus === 'REJECTED' || isCancelled || isAuthorised) && expId) {
            let title;
            if (effectiveStatus === 'APPROVED') title = 'Expense Approved ✅';
            else if (serverStatus === 'REJECTED') title = 'Expense Rejected ❌';
            else if (isAuthorised) title = 'Expense Authorised 🛡️';
            else title = 'Expense Cancelled ⚠️';
            const dateText = dmy(sExp.expense_date) || 'your request';
            const action = isCancelled ? 'cancelled' : effectiveStatus.toLowerCase();
            const message = `Your expense request for ${dateText} was ${action}.`;

            const normalizedStatus = isCancelled ? 'CANCELLED' : effectiveStatus;
            const uniqueNotifIdRef = `exp_${expId}_${normalizedStatus}`;
            await this.recordStatus(user, uniqueNotifIdRef, title, message, 'EXPENSE', seeded);
          }
        }
        if (!seeded) await this.markStatusSeeded(user, 'exp');
      }
    } catch(e) {
      console.log('[NotificationManager] checkExpenseDiff error:', e);
    }
  }
}

// Background task — runs even when app is killed (Android WorkManager)
TaskManager.defineTask(BG_TASK_NAME, async () => {
  try {
    const user = await getLoggedUser();
    if (!user) return BackgroundFetch.BackgroundFetchResult.NoData;
    await NotificationManager.recordShown();
    // First, before the slower checks: the reminders below and on the server count these punches
    await NotificationManager.sendWaitingPunches();
    await NotificationManager.checkLeavesDiff(user);
    await NotificationManager.checkRegDiff(user);
    await NotificationManager.checkExpenseDiff(user);
    await NotificationManager.checkAnnouncements(user);
    // A biometric / web punch made while the app is closed cancels the reminders it answers
    // edited by Bindhu 28-11-2026: and a fresh schedule each run (forceFetch), so a shift exception / leave / roster
    // change made while the app is closed cancels that day's reminders too // end
    await refreshShiftReminders(user.user_id, { forceFetch: true });
    return BackgroundFetch.BackgroundFetchResult.NewData;
  } catch {
    return BackgroundFetch.BackgroundFetchResult.Failed;
  }
});

// Silent push while the app is in the background or closed: PUNCH_SYNC, SCHEDULE_SYNC and DEVICE_RESET. The payload
// (its shape differs between Android and iOS) isn't parsed: every one checks the device and re-plans the reminders.
// edited by Bindhu 21-12-2026: DEVICE_RESET (the website's Reset Device) — a phone that lost its device ID is signed
// out here, before it is opened again (services/DeviceGuard.js; loaded here, not at the top: it imports SignOut.js,
// which imports this file)
TaskManager.defineTask(BG_PUSH_TASK_NAME, async () => {
  // edited by Bindhu 31-12-2026: Android runs this for a push that pops up too: into the bell list now, before it can be
  // swiped away (a moment later: the phone is still putting it in its notification bar)
  if (Platform.OS === 'android') {
    await new Promise((r) => setTimeout(r, 1500));
    await NotificationManager.recordShown().catch(() => {});
  }
  try {
    await require('./DeviceGuard').onDeviceReset();
    await NotificationManager.onPunchSync();
  } catch (e) {
    console.log('[NotificationManager] silent push task failed:', e?.message);
  }
});

export default NotificationManager;
