import { useState, useCallback, useEffect } from 'react';
import {
  View, StyleSheet, TouchableOpacity, SectionList, FlatList,
  Pressable, ActivityIndicator, StatusBar
} from 'react-native';
import Modal from '../components/AppModal'; // closes by itself at sign-out
import { Text, TextInput, badgeBg, iconColor, iconOnPurple, iconOnTint, tintBg, tintBorder } from '../components/AppText';
import CustomAlert from '../components/CustomAlert';
import LongTextBox from '../components/LongTextBox';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFooterPadding } from '../components/KeyboardDoneBar';
import {
  ChevronLeft, ChevronDown, XCircle, Calendar as CalendarIcon,
  Clock, ClipboardList, CheckCircle, ShieldCheck,
} from 'lucide-react-native';
import { COLORS, SHADOWS, moderateScale, KEYBOARD_AVOID_BEHAVIOR } from '../components/Theme';
import KeyboardSafeView from '../components/KeyboardSafeView';
import ScrollView from '../components/KeyboardAwareScrollView'; // scrolls the focused field above the keyboard
import { useTheme } from '../components/ThemeContext';
import axios from 'axios';
import { useFocusEffect } from '@react-navigation/native';
import { useMonthInPeriod, monthOptions, calendarPeriod } from '../services/WorkPeriod';
import { useKeptList, usePull } from '../services/KeptList';
import { API_ENDPOINTS } from '../constants/Config';
import { dmy } from '../services/DateText'; // dates as dd-mm-yyyy (edited by Bindhu 19-12-2026)

// 1 -> '1 day', 1.5 -> '1.5 days'
const fmtDays = (n) => { const v = Number(n) || 0; return `${v} day${v === 1 ? '' : 's'}`; };

const HIST_FILTERS = {
  Authorized:               { label: 'Authorized',              color: COLORS.primaryDeep, bg: '#F3F0FF' },
  CancellationOfAuthorized: { label: 'Cancelled by Authorizer', color: '#EA580C', bg: '#FEF3C7' },
  Approved:                 { label: 'Approved',                color: '#16A34A', bg: '#DCFCE7' },
  CancellationOfApproved:   { label: 'Cancelled by Approver',   color: '#DC2626', bg: '#FEE2E2' },
  Rejected:                 { label: 'Rejected',                color: '#DC2626', bg: '#FEE2E2' },
};
const DEFAULT_HIST_META = { label: 'Authorized', color: COLORS.primaryDeep, bg: '#F3F0FF' };

// Build the dropdown options for the History tab based on the logged-in user's role(s).
const buildHistFilterOptions = (roles) => {
  if (!roles.isAuthorizer && !roles.isApprover) {
    return ['Authorized', 'CancellationOfAuthorized', 'Rejected'];
  }
  const keys = [];
  if (roles.isAuthorizer) keys.push('Authorized', 'CancellationOfAuthorized');
  if (roles.isApprover) keys.push('Approved', 'CancellationOfApproved');
  keys.push('Rejected');
  return keys;
};

const SECTION_META = {
  authorizer: {
    side: COLORS.primaryDeep, bg: '#F3F0FF', text: COLORS.primaryDeep,
    label: 'AUTHORISE', action: 'Authorized', btnLabel: 'Authorize',
  },
  approver: {
    side: '#16A34A', bg: '#DCFCE7', text: '#16A34A',
    label: 'APPROVE', action: 'Approved', btnLabel: 'Approve',
  },
  // An employee asked to cancel leave already authorised / approved (Leave > Cancel Leave): the website's review step,
  // Confirm Cancellation / Keep Leave (PHP leave_cancellation_hierarchy_list / leave_cancellation_action)
  cancellation: {
    side: '#86198F', bg: '#FDF4FF', text: '#86198F',
    label: 'CANCEL', action: null, btnLabel: 'Confirm Cancellation',
  },
};
// The website's names for a waiting cancellation request
const CANCELLATION_LABEL = {
  CancellationOfAuthorized: 'Cancellation of Authorized',
  CancellationOfApproved: 'Cancellation of Approved',
};

const LeaveApprovalScreen = ({ navigation, route }) => {
  // The screen runs to the bottom edge; this keeps the last item clear of the home bar / gesture line
  const bottomPad = useFooterPadding();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const user = route?.params?.user;
  // The lists stay on screen while they load again (edited by Bindhu 21-12-2026)
  const keptPending = useKeptList();
  const keptHistory = useKeptList();
  const [pulling, pull] = usePull();

  const [loading, setLoading] = useState(true);
  const [sections, setSections] = useState([]);
  const [actionModal, setActionModal] = useState({ visible: false, item: null, sectionKey: '', actionType: '' });
  const [remarks, setRemarks] = useState('');
  const [processing, setProcessing] = useState(false);
  // This month in India time (toISOString is UTC: from 00:00 to 05:30 on the 1st it gave last month)
  const [currentMonthStr, setCurrentMonthStr] = useState(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; });
  // Months = the manager's own months, joining to last working date (services/WorkPeriod.js)
  const period = useMonthInPeriod(user, currentMonthStr, setCurrentMonthStr, null);
  const [showMonthPicker, setShowMonthPicker] = useState(false);
  const [alertCfg, setAlertCfg] = useState(null);
  const [activeTab, setActiveTab] = useState('PENDING');
  const [historyData, setHistoryData] = useState([]);
  const [histLoading, setHistLoading] = useState(false);
  const [histFilter, setHistFilter] = useState('Authorized');
  const [showHistFilterPicker, setShowHistFilterPicker] = useState(false);
  const [cancellingId, setCancellingId] = useState(null);
  const [decidingId, setDecidingId] = useState(null); // a cancellation request being confirmed / turned down
  const [userRoles, setUserRoles] = useState({ isAuthorizer: false, isApprover: false });

  const histFilterOptions = buildHistFilterOptions(userRoles);
  const histMeta = HIST_FILTERS[histFilter] || DEFAULT_HIST_META;

  const showAlert = (type, title, message, buttons) => setAlertCfg({ type, title, message, buttons });

  // A request just handled leaves the list at once (the list isn't hidden while it loads again)
  const dropRequest = (id) => setSections((prev) => prev
    .map((sec) => ({ ...sec, data: sec.data.filter((l) => String(l.LEAVEENTRYID || l.leave_id) !== String(id)) }))
    .filter((sec) => sec.data.length));

  const fetchData = async (month) => {
    const load = keptPending.start(month);
    setLoading(load.isNew);
    try {
      const formData = new FormData();
      formData.append('user_id', user.user_id);

      const [res, cancelRes] = await Promise.all([
        axios.post(`${API_ENDPOINTS.LEAVE_HIERARCHY}?user_id=${user.user_id}`, formData, {
          headers: { 'Content-Type': 'multipart/form-data' }
        }),
        // Cancellation requests waiting on this person; if this call fails the other requests still show
        axios.post(`${API_ENDPOINTS.LEAVE_CANCELLATION_LIST}?user_id=${user.user_id}`, { user_id: user.user_id }).catch(() => null),
      ]);
      if (!load.latest()) return;
      const cd = cancelRes?.data?.success ? (cancelRes.data.data || {}) : {};
      // Someone who is both authoriser and approver gets the same request in both lists — once is enough
      const seenCancel = new Set();
      const cancellations = [...(cd.authorizer_cancellations || []), ...(cd.approver_cancellations || [])]
        .filter((l) => {
          const id = String(l.LEAVEENTRYID);
          if (seenCancel.has(id)) return false;
          seenCancel.add(id);
          return true;
        });
      if (res.data?.success || cancellations.length) {
        const { authorizer_leaves = [], approver_leaves = [] } = (res.data?.success && res.data.data) || {};

        setUserRoles(prev => ({
          isAuthorizer: prev.isAuthorizer || authorizer_leaves.length > 0 || (cd.authorizer_cancellations || []).length > 0,
          isApprover: prev.isApprover || approver_leaves.length > 0 || (cd.approver_cancellations || []).length > 0,
        }));

        // Filter locally since API returns all months. A leave belongs to every month it covers (30 Oct – 2 Nov
        // is in October and November), like the ESS approval screens — not only its start month.
        const coversMonth = (l) => {
          const a = String(l.FROMDATE || l.from_date || '').slice(0, 7);
          const b = String(l.TODATE || l.to_date || '').slice(0, 7) || a;
          return !!a && a <= month && month <= b;
        };
        const filteredAuth = authorizer_leaves.filter(coversMonth);
        const filteredAppr = approver_leaves.filter(coversMonth);
        const filteredCancel = cancellations.filter(coversMonth);

        // If a LEAVEENTRYID appears in BOTH lists it's already past authorisation —
        // drop the duplicate from the authoriser section so it only shows as Approve.
        const apprIds = new Set(
          filteredAppr.map(l => String(l.LEAVEENTRYID || l.leave_id))
        );
        const filteredAuthOnly = filteredAuth.filter(
          l => !apprIds.has(String(l.LEAVEENTRYID || l.leave_id))
        );

        const built = [];
        if (filteredAuthOnly.length) built.push({ key: 'authorizer', title: 'Authorise Requests', data: filteredAuthOnly });
        if (filteredAppr.length) built.push({ key: 'approver', title: 'Approve Requests', data: filteredAppr });
        if (filteredCancel.length) built.push({ key: 'cancellation', title: 'Cancellation Requests', data: filteredCancel });
        setSections(built);
      } else {
        setSections([]);
      }
      load.loaded();
    } catch (e) {
      console.log('LeaveApproval fetch error', e);
      if (load.latest() && load.isNew) { setSections([]); load.failed(); }
    } finally {
      if (load.latest()) setLoading(false);
    }
  };

  const handleCancelLeave = (item) => {
    const leaveId = item.LEAVEENTRYID || item.leave_id || item.LEAVEID;
    // edited by Bindhu 15-12-2026: sent with the approver's own login — the server lets the leave's own employee or its
    // authoriser / approver cancel (PHP leave_cancel). It used to guess the employee's login from the record, which
    // gave a wrong ID (company code + internal number).
    if (!leaveId) {
      showAlert('error', 'Error', 'Cannot cancel: leave not found in this record.');
      return;
    }
    showAlert('warning', 'Cancel Leave', `Cancel the approved leave for ${item.employee_name || 'this employee'}?`, [
      { text: 'No', style: 'cancel' },
      {
        text: 'Yes, Cancel', style: 'destructive', onPress: async () => {
          setCancellingId(leaveId);
          // Defer the result alert past the confirmation modal's close animation —
          // a fast failure response (e.g. attendance-verified, a single COUNT(*))
          // can otherwise fire before it's done closing and silently fail to show.
          const showResultAlert = (...args) => setTimeout(() => showAlert(...args), 300);
          try {
            const res = await axios.post(API_ENDPOINTS.LEAVE_CANCEL, { user_id: user.user_id, leave_id: String(leaveId) });
            if (res.data?.success === 1 || res.data?.success === true) {
              // An authorised / approved leave isn't cancelled at once: it becomes a cancellation request, which its
              // authoriser / approver confirms under Pending > Cancellation Requests
              showResultAlert('success', 'Request Made', 'A cancellation request has been made for this leave. It is confirmed under Pending › Cancellation Requests.');
              await Promise.all([fetchHistory(currentMonthStr, histFilter), fetchData(currentMonthStr)]); // the button stays busy until then
            } else {
              showResultAlert('error', 'Failed', res.data?.message || 'Could not cancel leave.');
            }
          } catch (e) {
            showResultAlert('error', 'Error', 'Failed to cancel leave. Please try again.');
          } finally {
            setCancellingId(null);
          }
        }
      },
    ]);
  };

  // A cancellation request, as the website's review step: Confirm Cancellation cancels the leave and gives the days
  // back; Keep Leave leaves it Authorized / Approved and turns the request down. No remarks, as on the website.
  const handleCancellationDecision = (item, confirm) => {
    const leaveId = String(item.LEAVEENTRYID || item.leave_id || '');
    const name = (item.employee_name || '').trim() || 'this employee';
    showAlert('warning', confirm ? 'Confirm Leave Cancellation' : 'Reject Leave Cancellation',
      confirm
        ? `Cancel the leave of ${name}? This cancels the leave and restores the employee’s leave balance.`
        : `Keep the leave of ${name}? This keeps the leave active as-is and dismisses the cancellation request.`,
      [
        { text: 'Back', style: 'cancel' },
        {
          text: confirm ? 'Confirm Cancellation' : 'Keep Leave', style: confirm ? 'destructive' : 'default', onPress: async () => {
            setDecidingId(leaveId);
            // after the confirmation box has closed (see handleCancelLeave)
            const showResultAlert = (...args) => setTimeout(() => showAlert(...args), 300);
            try {
              const formData = new FormData();
              formData.append('user_id', user.user_id);
              formData.append('leave_id', leaveId);
              formData.append('action', confirm ? 'Approved' : 'Rejected');
              formData.append('remarks', '');
              const res = await axios.post(`${API_ENDPOINTS.LEAVE_CANCELLATION_ACTION}?user_id=${user.user_id}`, formData, {
                headers: { 'Content-Type': 'multipart/form-data' }
              });
              if (res.data?.success) {
                showResultAlert('success', 'Done', confirm
                  ? 'The leave has been cancelled and the leave balance restored.'
                  : 'The leave stays as it was. The cancellation request was turned down.');
                dropRequest(leaveId);
                fetchData(currentMonthStr);
              } else {
                showResultAlert('error', 'Notice', res.data?.message || 'Action failed.');
              }
            } catch (e) {
              showResultAlert('error', 'Error', 'Failed to process request.');
            } finally {
              setDecidingId(null);
            }
          },
        },
      ]);
  };

  const fetchHistory = async (month, filter) => {
    const load = keptHistory.start(`${month} ${filter}`);
    setHistLoading(load.isNew);
    try {
      // Send the month under several common parameter names so whichever one
      // the backend honours, the right month is returned.
      const monthDate = `${month}-01`;
      const res = await axios.post(API_ENDPOINTS.LEAVE_APPROVED_LIST, {
        user_id: user.user_id,
        month_year: monthDate,
        month: monthDate,
        selectedLanguage: monthDate,
        filter,
      });
      const list = res.data?.success === 1 ? (res.data.data || []) : [];
      // API may return records for all months — keep only the selected month.
      // 'YYYY-MM-DD' or 'DD-MM-YYYY' → 'YYYY-MM'
      const ym = (d) => {
        if (!d || typeof d !== 'string') return '';
        if (/^\d{4}-\d{2}/.test(d)) return d.slice(0, 7);
        const parts = d.split(/[-/]/);
        return parts.length === 3 && parts[2].length === 4 ? `${parts[2].slice(0, 4)}-${parts[1].padStart(2, '0')}` : '';
      };
      // A leave belongs to every month it covers (30 Oct – 2 Nov is in October and November), like the pending list
      const filtered = list.filter((it) => {
        const a = ym(it.FROMDATE || it.from_date || it.APPLIEDDATE || it.applied_date);
        const b = ym(it.TODATE || it.to_date) || a;
        return !!a && a <= month && month <= b;
      });
      if (!load.latest()) return;
      setHistoryData(filtered);
      load.loaded();
    } catch (e) {
      console.log('Leave approved list error', e);
      if (load.latest() && load.isNew) { setHistoryData([]); load.failed(); }
    } finally {
      if (load.latest()) setHistLoading(false);
    }
  };

  useFocusEffect(useCallback(() => { fetchData(currentMonthStr); }, [currentMonthStr]));

  // When roles are first detected, default the History filter to this user's role
  useEffect(() => {
    if (userRoles.isAuthorizer) setHistFilter('Authorized');
    else if (userRoles.isApprover) setHistFilter('Approved');
  }, [userRoles.isAuthorizer, userRoles.isApprover]);

  useEffect(() => {
    if (activeTab === 'HISTORY') fetchHistory(currentMonthStr, histFilter);
  }, [activeTab, currentMonthStr, histFilter]);

  // The month picker: only the manager's months (joining to last working date), attendance-cycle based
  const pastMonths = monthOptions(period || calendarPeriod(user?.user_id, user?.joining_date));

  const openModal = (item, sectionKey, actionType) => {
    setActionModal({ visible: true, item, sectionKey, actionType });
    setRemarks('');
  };

  const closeModal = () => {
    setActionModal({ visible: false, item: null, sectionKey: '', actionType: '' });
    setRemarks('');
  };

  const handleAction = async () => {
    if (!remarks.trim()) {
      showAlert('warning', 'Required', 'Please enter remarks.');
      return;
    }
    const { item, sectionKey, actionType } = actionModal;
    const meta = SECTION_META[sectionKey];
    const action = actionType === 'REJECT' ? 'Rejected' : meta.action;

    setProcessing(true);
    try {
      const formData = new FormData();
      formData.append('user_id', user.user_id);
      formData.append('leave_id', item.leave_id || item.LEAVEENTRYID);
      formData.append('action', action);
      formData.append('remarks', remarks.trim());

      const res = await axios.post(`${API_ENDPOINTS.LEAVE_ACTION}?user_id=${user.user_id}`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      if (res.data?.success) {
        dropRequest(item.LEAVEENTRYID || item.leave_id);
        showAlert('success', 'Success', `Leave request ${action.toLowerCase()} successfully.`, [
          { text: 'OK', onPress: () => fetchData(currentMonthStr) }
        ]);
        closeModal();
      } else {
        showAlert('error', 'Notice', res.data?.message || 'Action failed.');
      }
    } catch (e) {
      showAlert('error', 'Error', 'Failed to process request.');
    } finally {
      setProcessing(false);
    }
  };

  const renderItem = ({ item, section }) => {
    const meta = SECTION_META[section.key];
    return (
      <View style={[s.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        {/* Coloured Sidebar */}
        <View style={[s.sideBar, { backgroundColor: meta.side }]}>
          <Text style={s.sideText}>{meta.label}</Text>
        </View>

        <View style={s.cardBody}>
          {/* Header */}
          <View style={s.cardHeader}>
            <View style={s.empInfo}>
              <Text style={[s.empName, { color: theme.text }]}>{item.employee_name || item.emp_name || 'Employee'}</Text>
              <Text style={[s.empId, { color: theme.textLight }]}>{item.employee_id || item.emp_id || ''}</Text>
              {item.taken_this_month != null && (
                <Text style={[s.takenText, { color: Number(item.taken_this_month) > 0 ? (theme.isDark ? '#FBBF24' : '#B45309') : theme.textMuted }]}>
                  {Number(item.taken_this_month) > 0
                    ? `Already taken ${fmtDays(item.taken_this_month)} this month`
                    : 'No other leave this month'}
                </Text>
              )}
            </View>
            <View style={[s.typeBadge, { backgroundColor: badgeBg(meta.text, meta.bg, theme) }]}>
              <Text onPurple style={[s.typeText, { color: meta.text }]}>
                {item.leave_name || item.leave_type || 'Leave'}
              </Text>
            </View>
          </View>

          {/* Dates */}
          <View style={s.detailsRow}>
            <View style={s.detailItem}>
              <CalendarIcon size={14} color={theme.textLight} />
              <Text style={[s.detailText, { color: theme.textLight }]}>
                {dmy(item.from_date || item.FROMDATE)}{(item.to_date || item.TODATE) && (item.to_date || item.TODATE) !== (item.from_date || item.FROMDATE) ? ` – ${dmy(item.to_date || item.TODATE)}` : ''}
              </Text>
            </View>
            {(item.no_of_days || item.leave_days) != null && (
              <View style={s.detailItem}>
                <Clock size={14} color={theme.textLight} />
                <Text style={[s.detailText, { color: theme.textLight }]}>{item.no_of_days || item.leave_days} day{(item.no_of_days || item.leave_days) != 1 ? 's' : ''}</Text>
              </View>
            )}
          </View>

          {/* Reason */}
          <LongTextBox label="Reason" text={(item.reason || item.Reason || '').trim() || 'No reason provided'} />

          {section.key === 'cancellation' ? (
            <>
              <Text style={[s.cancelAsk, { color: iconOnTint(meta.text, theme) }]}>
                {CANCELLATION_LABEL[item.LEAVESTATUS] || 'Cancellation request'} — the employee asked to cancel this leave
              </Text>
              <View style={s.actions}>
                <TouchableOpacity
                  style={[s.actionBtn, s.rejectBtn, theme.isDark && { backgroundColor: tintBg('#EF4444', theme), borderColor: tintBorder('#EF4444', theme) }]}
                  onPress={() => handleCancellationDecision(item, false)}
                  disabled={decidingId === String(item.LEAVEENTRYID)}
                >
                  <XCircle size={18} color={iconOnTint('#EF4444', theme)} />
                  <Text onTint style={s.rejectBtnText}>Keep Leave</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[s.actionBtn, { backgroundColor: badgeBg(meta.text, meta.bg, theme), borderColor: tintBorder(meta.text, theme, meta.side + '55'), borderWidth: 1 }]}
                  onPress={() => handleCancellationDecision(item, true)}
                  disabled={decidingId === String(item.LEAVEENTRYID)}
                >
                  {decidingId === String(item.LEAVEENTRYID)
                    ? <ActivityIndicator size="small" color={iconOnTint(meta.text, theme)} />
                    : <CheckCircle size={18} color={iconOnTint(meta.text, theme)} />}
                  <Text onTint style={[s.approveBtnText, { color: meta.text }]} numberOfLines={1} adjustsFontSizeToFit>{meta.btnLabel}</Text>
                </TouchableOpacity>
              </View>
            </>
          ) : (
          <View style={s.actions}>
            <TouchableOpacity
              style={[s.actionBtn, s.rejectBtn, theme.isDark && { backgroundColor: tintBg('#EF4444', theme), borderColor: tintBorder('#EF4444', theme) }]}
              onPress={() => openModal(item, section.key, 'REJECT')}
            >
              <XCircle size={18} color={iconOnTint('#EF4444', theme)} />
              <Text onTint style={s.rejectBtnText}>Reject</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[s.actionBtn, { backgroundColor: badgeBg(meta.text, meta.bg, theme), borderColor: tintBorder(meta.text, theme, meta.side + '55'), borderWidth: 1 }]}
              onPress={() => openModal(item, section.key, 'APPROVE')}
            >
              {section.key === 'authorizer'
                ? <ShieldCheck size={18} color={iconOnPurple(meta.text, theme)} />
                : <CheckCircle size={18} color={iconOnPurple(meta.text, theme)} />
              }
              <Text onPurple style={[s.approveBtnText, { color: meta.text }]}>{meta.btnLabel}</Text>
            </TouchableOpacity>
          </View>
          )}
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={[s.container, { backgroundColor: theme.bg }]} edges={['top', 'left', 'right']}>
      <StatusBar barStyle={theme.statusBarStyle} />

      <View style={[s.header, { backgroundColor: theme.bg }]}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={s.backBtn}>
          <ChevronLeft color={theme.text} size={28} />
        </TouchableOpacity>
        <Text style={[s.headerTitle, { color: theme.text }]}>Leave Approvals</Text>
        <View style={{ width: 44 }} />
      </View>

      <View style={[s.monthBar, { backgroundColor: theme.bg, borderBottomColor: theme.divider }]}>
        <TouchableOpacity style={[s.monthDropdown, theme.isDark && { backgroundColor: theme.cardSoft }]} onPress={() => setShowMonthPicker(true)}>
          <CalendarIcon color={theme.isDark ? theme.primaryDeep : COLORS.primaryDeep} size={18} style={{ marginRight: 8 }} />
          <Text style={[s.monthText, theme.isDark && { color: theme.primaryDeep }]}>{pastMonths.find(m => m.value === currentMonthStr)?.label}</Text>
        </TouchableOpacity>
      </View>

      {/* Tab Bar */}
      <View style={[s.tabBar, { backgroundColor: theme.bg, borderBottomColor: theme.divider }]}>
        {[{ key: 'PENDING', label: 'Pending' }, { key: 'HISTORY', label: 'History' }].map(t => (
          <TouchableOpacity key={t.key} style={[s.tab, activeTab === t.key && s.tabActive, activeTab === t.key && theme.isDark && { borderBottomColor: theme.primaryDeep }]} onPress={() => setActiveTab(t.key)}>
            <Text style={[s.tabText, { color: theme.textMuted }, activeTab === t.key && s.tabTextActive, activeTab === t.key && theme.isDark && { color: theme.primaryDeep }]}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {activeTab === 'PENDING' ? (
        loading ? (
          <View style={s.loaderWrap}><ActivityIndicator size="large" color={iconColor(COLORS.primaryDeep, theme)} /></View>
        ) : (
          <SectionList
            sections={sections}
            keyExtractor={(item, idx) => String(item.leave_id || item.LEAVEENTRYID || idx)}
            renderItem={renderItem}
            renderSectionHeader={({ section }) => (
              <View style={s.sectionHeader}>
                <Text style={[s.sectionHeaderText, { color: theme.text }]}>{section.title}</Text>
                <View style={[s.sectionCount, { backgroundColor: theme.cardSoft }]}><Text style={[s.sectionCountText, { color: theme.text }]}>{section.data.length}</Text></View>
              </View>
            )}
            contentContainerStyle={[s.list, { paddingBottom: bottomPad }]}
            ListEmptyComponent={<View style={s.empty}><ClipboardList color={theme.textMuted} size={60} /><Text style={[s.emptyText, { color: theme.textMuted }]}>No pending requests</Text></View>}
            onRefresh={() => pull(() => fetchData(currentMonthStr))}
            refreshing={pulling}
            stickySectionHeadersEnabled={false}
          />
        )
      ) : (
        <View style={{ flex: 1 }}>
          {/* Role-aware filter dropdown */}
          <TouchableOpacity style={[s.histFilterDropdown, { backgroundColor: theme.card, borderColor: theme.border }]} onPress={() => setShowHistFilterPicker(true)} activeOpacity={0.8}>
            <View style={[s.histFilterDot, { backgroundColor: iconColor(histMeta.color, theme) }]} />
            <Text style={[s.histFilterText, { color: theme.text }]}>{histMeta.label}</Text>
            <ChevronDown size={18} color={theme.textLight} />
          </TouchableOpacity>

          {histLoading ? (
            <View style={s.loaderWrap}><ActivityIndicator size="large" color={iconColor(COLORS.primaryDeep, theme)} /></View>
          ) : (
            <FlatList
              data={historyData}
              keyExtractor={(item, idx) => String(item.LEAVEENTRYID || idx)}
              contentContainerStyle={[s.list, { paddingBottom: bottomPad }]}
              onRefresh={() => pull(() => fetchHistory(currentMonthStr, histFilter))}
              refreshing={pulling}
              ListEmptyComponent={<View style={s.empty}><ClipboardList color={theme.textMuted} size={60} /><Text style={[s.emptyText, { color: theme.textMuted }]}>No records found</Text></View>}
              renderItem={({ item }) => {
                const f = histMeta;
                return (
                  <View style={[s.histCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
                    <View style={[s.histSide, { backgroundColor: f.color }]} />
                    <View style={s.histBody}>
                      <View style={s.histHeader}>
                        <Text style={[s.histEmpName, { color: theme.text }]}>{(item.employee_name || '').trim()}</Text>
                        <View style={[s.histBadge, { backgroundColor: badgeBg(f.color, f.bg, theme) }]}>
                          <Text onPurple style={[s.histBadgeText, { color: f.color }]}>{(item.leave_type || '').trim()}</Text>
                        </View>
                      </View>
                      <View style={s.histDates}>
                        <CalendarIcon size={13} color={theme.textLight} />
                        <Text style={[s.histDateText, { color: theme.textLight }]}>
                          {item.FROMDATE}{item.TODATE && item.TODATE !== item.FROMDATE ? ` – ${item.TODATE}` : ''}
                        </Text>
                        {item.leave_days ? (
                          <View style={[s.histDaysBadge, { backgroundColor: badgeBg(f.color, f.bg, theme) }]}>
                            <Text onPurple style={[s.histDaysText, { color: f.color }]}>{item.leave_days} day{item.leave_days != 1 ? 's' : ''}</Text>
                          </View>
                        ) : null}
                      </View>
                      {/* edited by Bindhu 21-12-2026: the employee's reason here too, and both in full with Read more */}
                      <LongTextBox label="Reason" text={item.reason || item.Reason} style={s.histTextBox} />
                      <LongTextBox label="Remarks" text={item.REMARKS} style={s.histTextBox} />
                      {/* Who rejected and when (stored since 2026-11-07; older rejections have no date) */}
                      {item.LEAVESTATUS === 'Rejected' && item.rejected_date ? (
                        <Text style={[s.histDateText, { color: '#DC2626', marginTop: 4 }]}>
                          Rejected on {String(item.rejected_date).slice(0, 10)}{item.rejected_by_name?.trim() ? ` by ${item.rejected_by_name.trim()}` : ''}
                        </Text>
                      ) : null}
                      {(histFilter === 'Approved' || histFilter === 'Authorized') && (
                        <TouchableOpacity
                          style={[s.histCancelBtn, cancellingId === (item.LEAVEENTRYID || item.leave_id) && { opacity: 0.6 }]}
                          onPress={() => handleCancelLeave(item)}
                          disabled={cancellingId === (item.LEAVEENTRYID || item.leave_id)}
                          activeOpacity={0.75}
                        >
                          {cancellingId === (item.LEAVEENTRYID || item.leave_id)
                            ? <ActivityIndicator size="small" color="#DC2626" />
                            : <Text onTint style={s.histCancelBtnText}>Cancel Leave</Text>}
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                );
              }}
            />
          )}
        </View>
      )}

      {/* Remarks Modal */}
      <Modal visible={actionModal.visible} transparent animationType="fade" onRequestClose={closeModal} statusBarTranslucent>
        <KeyboardSafeView behavior={KEYBOARD_AVOID_BEHAVIOR} style={[s.modalOverlay, { backgroundColor: theme.modalOverlay }]}>
          <View style={[s.modalContent, { backgroundColor: theme.card }]}>
          {/* Scrolls when the box doesn't fit above the keyboard (small phone / large text): Confirm stays reachable */}
          <ScrollView style={{ flexGrow: 0 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <Text style={[s.modalTitle, { color: theme.text }]}>
              {actionModal.actionType === 'REJECT'
                ? 'Reject'
                : SECTION_META[actionModal.sectionKey]?.btnLabel || 'Confirm'} Request
            </Text>
            <Text style={[s.modalSub, { color: theme.textLight }]}>
              Enter remarks for {actionModal.item?.employee_name || actionModal.item?.emp_name || 'employee'} *
            </Text>

            <TextInput
              style={[s.remarksInput, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder, color: theme.text }]}
              placeholder="Enter remarks here..."
              placeholderTextColor={theme.textMuted}
              multiline
              numberOfLines={4}
              value={remarks}
              onChangeText={setRemarks}
              maxLength={100}
            />

            <View style={s.modalActions}>
              <TouchableOpacity style={[s.modalCancel, { borderColor: theme.isDark ? theme.border : '#E5E7EB' }]} onPress={closeModal}>
                <Text style={[s.modalCancelText, { color: theme.text }]}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  s.modalConfirm,
                  {
                    backgroundColor: actionModal.actionType === 'REJECT'
                      ? '#EF4444'
                      : SECTION_META[actionModal.sectionKey]?.side || '#10B981',
                  },
                ]}
                onPress={handleAction}
                disabled={processing}
              >
                {processing
                  ? <ActivityIndicator color="#FFF" />
                  : <Text style={s.modalConfirmText}>Confirm</Text>
                }
              </TouchableOpacity>
            </View>
          </ScrollView>
          </View>
        </KeyboardSafeView>
      </Modal>

      {/* Month Picker Modal */}
      <Modal visible={showMonthPicker} transparent animationType="slide" onRequestClose={() => setShowMonthPicker(false)} statusBarTranslucent>
        <Pressable style={[s.modalOverlay, { backgroundColor: theme.sheetOverlay }]} onPress={() => setShowMonthPicker(false)}>
          <View style={[s.sheet, theme.sheetShadow, { backgroundColor: theme.card, paddingBottom: Math.max(moderateScale(24), insets.bottom + moderateScale(8)) }]}>
            <View style={[s.handle, { backgroundColor: theme.border }]} />
            <Text style={[s.sheetTitle, { color: theme.text }]}>Select Month</Text>
            <ScrollView>
              {pastMonths.map((m) => (
                <TouchableOpacity
                  key={m.value}
                  style={[s.sheetItem, { borderBottomColor: theme.divider }]}
                  onPress={() => { setCurrentMonthStr(m.value); setShowMonthPicker(false); }}
                >
                  <Text style={[s.sheetItemText, { color: theme.textLight }, currentMonthStr === m.value && s.sheetItemActive]}>{m.label}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>
      {/* History Filter Picker Modal */}
      <Modal visible={showHistFilterPicker} transparent animationType="slide" onRequestClose={() => setShowHistFilterPicker(false)} statusBarTranslucent>
        <Pressable style={[s.modalOverlay, { backgroundColor: theme.sheetOverlay }]} onPress={() => setShowHistFilterPicker(false)}>
          <View style={[s.sheet, theme.sheetShadow, { backgroundColor: theme.card, paddingBottom: Math.max(moderateScale(24), insets.bottom + moderateScale(8)) }]}>
            <View style={[s.handle, { backgroundColor: theme.border }]} />
            <Text style={[s.sheetTitle, { color: theme.text }]}>Filter History</Text>
            {histFilterOptions.map((key) => {
              const meta = HIST_FILTERS[key] || DEFAULT_HIST_META;
              return (
                <TouchableOpacity
                  key={key}
                  style={[s.sheetItem, { borderBottomColor: theme.divider }]}
                  onPress={() => { setHistFilter(key); setShowHistFilterPicker(false); }}
                >
                  <View style={s.sheetItemRow}>
                    <View style={[s.histFilterDot, { backgroundColor: iconColor(meta.color, theme) }]} />
                    <Text style={[s.sheetItemText, { color: theme.textLight }, histFilter === key && s.sheetItemActive]}>{meta.label}</Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        </Pressable>
      </Modal>

      <CustomAlert config={alertCfg} onClose={() => setAlertCfg(null)} />
    </SafeAreaView>
  );
};

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F9FAFB' },

  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: moderateScale(16), height: moderateScale(60), backgroundColor: '#FFF',
  },
  headerTitle: { fontSize: moderateScale(18), fontWeight: '800', color: COLORS.text },
  backBtn: { width: moderateScale(44), height: moderateScale(44), justifyContent: 'center' },

  monthBar: { padding: moderateScale(16), backgroundColor: '#FFF', borderBottomWidth: 1, borderBottomColor: '#F3F4F6' },
  monthDropdown: { flexDirection: 'row', alignItems: 'center', alignSelf: 'center', backgroundColor: '#F3F0FF', paddingHorizontal: moderateScale(16), paddingVertical: moderateScale(8), borderRadius: moderateScale(20) },
  monthText: { fontSize: moderateScale(14), fontWeight: '700', color: COLORS.primaryDeep },

  loaderWrap: { flex: 1, justifyContent: 'center', alignItems: 'center' },

  list: { padding: moderateScale(16), paddingBottom: moderateScale(40) },

  sectionHeader: {
    flexDirection: 'row', alignItems: 'center', marginBottom: moderateScale(12), marginTop: 4,
  },
  sectionHeaderText: { fontSize: moderateScale(14), fontWeight: '800', color: '#374151', flex: 1 },
  sectionCount: {
    backgroundColor: '#E5E7EB', borderRadius: moderateScale(12), paddingHorizontal: moderateScale(8), paddingVertical: 2,
  },
  sectionCountText: { fontSize: moderateScale(12), fontWeight: '800', color: '#374151' },

  card: {
    flexDirection: 'row', backgroundColor: '#FFF', borderRadius: moderateScale(16),
    marginBottom: moderateScale(16), overflow: 'hidden', ...SHADOWS.light,
    borderWidth: 1, borderColor: '#F3F4F6',
  },
  sideBar: { width: moderateScale(36), justifyContent: 'center', alignItems: 'center' },
  sideText: {
    color: '#FFF', fontSize: moderateScale(8), fontWeight: '900', letterSpacing: 1,
    transform: [{ rotate: '-90deg' }], width: moderateScale(80), textAlign: 'center',
  },
  cardBody: { flex: 1, padding: moderateScale(14) },

  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: moderateScale(10) },
  empInfo: { flex: 1, marginRight: moderateScale(8) },
  empName: { fontSize: moderateScale(15), fontWeight: '800', color: '#111827' },
  takenText: { fontSize: moderateScale(12), fontWeight: '700', marginTop: 3 },
  empId: { fontSize: moderateScale(12), color: '#6B7280', marginTop: 2 },
  typeBadge: { paddingHorizontal: moderateScale(10), paddingVertical: 4, borderRadius: moderateScale(8), alignSelf: 'flex-start', maxWidth: '45%' },
  typeText: { fontSize: moderateScale(11), fontWeight: '800' },

  detailsRow: { flexDirection: 'row', marginBottom: moderateScale(10), gap: moderateScale(16), flexWrap: 'wrap' },
  detailItem: { flexDirection: 'row', alignItems: 'center', gap: moderateScale(6) },
  detailText: { fontSize: moderateScale(13), color: '#4B5563', fontWeight: '600' },

  actions: { flexDirection: 'row', gap: moderateScale(12) },
  cancelAsk: { fontSize: moderateScale(12), fontWeight: '700', marginBottom: moderateScale(10) },
  actionBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    paddingVertical: moderateScale(12), borderRadius: moderateScale(12), gap: moderateScale(8),
  },
  approveBtnText: { fontWeight: '800', fontSize: moderateScale(14) },
  rejectBtn: { backgroundColor: '#FEF2F2', borderColor: '#FECACA', borderWidth: 1 },
  rejectBtnText: { color: '#B91C1C', fontWeight: '800', fontSize: moderateScale(14) },

  empty: { alignItems: 'center', marginTop: moderateScale(100) },
  emptyText: { marginTop: moderateScale(12), fontSize: moderateScale(15), color: '#9CA3AF', fontWeight: '600' },

  modalOverlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'center', alignItems: 'center', padding: moderateScale(20),
  },
  modalContent: { backgroundColor: '#FFF', borderRadius: moderateScale(24), padding: moderateScale(24), width: '100%', maxHeight: '100%' },
  modalTitle: { fontSize: moderateScale(18), fontWeight: '900', color: '#111827', marginBottom: moderateScale(8) },
  modalSub: { fontSize: moderateScale(14), color: '#6B7280', marginBottom: moderateScale(20) },
  remarksInput: {
    backgroundColor: '#F9FAFB', borderRadius: moderateScale(12), padding: moderateScale(16), height: moderateScale(100),
    textAlignVertical: 'top', borderWidth: 1, borderColor: '#E5E7EB', marginBottom: moderateScale(24),
    color: '#000',
  },
  modalActions: { flexDirection: 'row', gap: moderateScale(12) },
  // Outlined, like the Leave / Loan forms' secondary button
  modalCancel: {
    flex: 1, paddingVertical: moderateScale(14), borderRadius: moderateScale(12),
    alignItems: 'center', backgroundColor: 'transparent', borderWidth: 1, borderColor: '#E5E7EB',
  },
  modalCancelText: { color: '#4B5563', fontWeight: '800' },
  modalConfirm: {
    flex: 2, paddingVertical: moderateScale(14), borderRadius: moderateScale(12), alignItems: 'center',
  },
  modalConfirmText: { color: '#FFF', fontWeight: '800' },

  tabBar: { flexDirection: 'row', backgroundColor: '#FFF', borderBottomWidth: 1, borderBottomColor: '#F3F4F6' },
  tab: { flex: 1, paddingVertical: moderateScale(12), alignItems: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabActive: { borderBottomColor: COLORS.primaryDeep },
  tabText: { fontSize: moderateScale(14), fontWeight: '700', color: '#9CA3AF' },
  tabTextActive: { color: COLORS.primaryDeep },

  histFilterDropdown: {
    flexDirection: 'row', alignItems: 'center', gap: moderateScale(10),
    marginHorizontal: moderateScale(16), marginTop: moderateScale(12), marginBottom: 4,
    backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E5E7EB',
    borderRadius: moderateScale(12), paddingHorizontal: moderateScale(14), paddingVertical: moderateScale(11), ...SHADOWS.light,
  },
  histFilterDot: { width: moderateScale(10), height: moderateScale(10), borderRadius: 5 },
  histFilterText: { flex: 1, fontSize: moderateScale(14), fontWeight: '700', color: '#374151' },

  histCard: { flexDirection: 'row', backgroundColor: '#FFF', borderRadius: moderateScale(16), marginBottom: moderateScale(14), overflow: 'hidden', ...SHADOWS.light, borderWidth: 1, borderColor: '#F3F4F6' },
  histSide: { width: moderateScale(6) },
  histBody: { flex: 1, padding: moderateScale(14) },
  histHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: moderateScale(8) },
  histEmpName: { fontSize: moderateScale(14), fontWeight: '800', color: '#111827', flex: 1, marginRight: moderateScale(8) },
  histBadge: { paddingHorizontal: moderateScale(8), paddingVertical: 3, borderRadius: moderateScale(8), maxWidth: '45%' },
  histBadgeText: { fontSize: moderateScale(11), fontWeight: '800' },
  histDates: { flexDirection: 'row', alignItems: 'center', gap: moderateScale(6), marginBottom: moderateScale(8), flexWrap: 'wrap' },
  histDateText: { fontSize: moderateScale(12), color: '#4B5563', fontWeight: '600', flex: 1 },
  histDaysBadge: { paddingHorizontal: moderateScale(8), paddingVertical: 2, borderRadius: moderateScale(6) },
  histDaysText: { fontSize: moderateScale(11), fontWeight: '700' },
  histTextBox: { marginBottom: moderateScale(8) },
  histCancelBtn: {
    borderWidth: 1.5, borderColor: '#DC2626', borderRadius: moderateScale(10),
    paddingVertical: moderateScale(9), alignItems: 'center', justifyContent: 'center', marginTop: 4,
  },
  histCancelBtnText: { fontSize: moderateScale(13), fontWeight: '800', color: '#DC2626', letterSpacing: 0.5 },

  sheet: { backgroundColor: '#FFF', borderTopLeftRadius: moderateScale(24), borderTopRightRadius: moderateScale(24), padding: moderateScale(24), width: '100%', position: 'absolute', bottom: 0, maxHeight: '60%' },
  handle: { width: moderateScale(40), height: 4, backgroundColor: '#E5E7EB', borderRadius: 2, alignSelf: 'center', marginBottom: moderateScale(20) },
  sheetTitle: { fontSize: moderateScale(16), fontWeight: '800', color: '#111827', marginBottom: moderateScale(16), textAlign: 'center' },
  sheetItem: { paddingVertical: moderateScale(16), borderBottomWidth: 1, borderBottomColor: '#F9FAFB' },
  sheetItemRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: moderateScale(10) },
  sheetItemText: { fontSize: moderateScale(15), color: '#4B5563', textAlign: 'center' },
  sheetItemActive: { color: COLORS.primaryDeep, fontWeight: '800' },
});

export default LeaveApprovalScreen;

