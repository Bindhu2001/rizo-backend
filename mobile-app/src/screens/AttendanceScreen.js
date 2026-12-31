import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, StyleSheet, TouchableOpacity, ScrollView,
  ActivityIndicator, Dimensions, FlatList, StatusBar, Pressable, Image, RefreshControl
} from 'react-native';
import Modal from '../components/AppModal'; // closes by itself at sign-out
import { Text, iconColor, badgeBg, tintBg, darkOnLight } from '../components/AppText';
import CustomAlert from '../components/CustomAlert';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFooterPadding } from '../components/KeyboardDoneBar';
import {
  Calendar as CalendarIcon, Clock, Filter, Cloud, CloudOff, ChevronLeft, ChevronDown, ChevronUp
} from 'lucide-react-native';
import { COLORS, SHADOWS, moderateScale } from '../components/Theme';
import { useTheme } from '../components/ThemeContext';
import axios from 'axios';
import { useFocusEffect } from '@react-navigation/native';
import { initDB } from '../services/LocalDB';
import { useKeptList } from '../services/KeptList';
import { useWorkPeriod, calendarPeriod, monthOptions, currentPeriodMonth, monthAfterPeriod, refreshIfNewCycle, outsidePeriod } from '../services/WorkPeriod';
import { API_ENDPOINTS } from '../constants/Config';
import { format } from 'date-fns';

// With seconds, "09:15:42 AM" (user 2026-12-15) — the punch is saved to the second
const formatPunchTime = (isoOrFull) => {
  if (!isoOrFull || isoOrFull === '---') return '---';
  try {
    const d = new Date(isoOrFull.replace(' ', 'T'));
    if (isNaN(d.getTime())) return isoOrFull.split(' ')[1]?.slice(0, 8) || isoOrFull;
    return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
  } catch (e) {
    return isoOrFull;
  }
};

// Where a punch came from, for the line under its shift (user 2026-12-15): a biometric punch, a web check-in and an
// admin's change have no place, so they all showed "Location Attached". The website reports' rule (rizo-revamp
// lib/punchSource.ts), from the columns get_device_attendance already sends: C2 = how the punch was made, C3 = its
// place / note.
const punchSourceText = (p) => {
  const c2 = String(p?.C2 || '').trim().toUpperCase();
  const c3 = String(p?.C3 || '').trim();
  if (c2 === 'MOB') return c3 || 'Mobile app'; // the app's own punch: its place, as before
  if (c2 === 'ADMS') return 'Biometric device';
  if (c2 === 'WEB') return 'Web login';
  if (c2 === 'MAN') return 'Updated by admin'; // Attendance Register > Edit Punches / an admin's manual punch
  if (c2 === 'REG') return c3 ? `Regularisation · ${c3}` : 'Regularisation';
  if (c3 === 'Uploaded attandance') return 'Uploaded by admin';
  if (c3) return c3; // a break off's message, an older punch's own note
  // No mark at all: a biometric device synced the older way (it records only its device)
  return c2 ? '' : 'Biometric device';
};

const AttendanceScreen = ({ navigation, route }) => {
  // The screen runs to the bottom edge; this keeps the last item clear of the home bar / gesture line
  const bottomPad = useFooterPadding();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const user = route?.params?.user;
  // The employee's months (attendance cycle, joining date to last working date) and the days outside them (NA)
  // — services/WorkPeriod.js
  const period = useWorkPeriod(user);
  const months = period || calendarPeriod(user?.user_id, user?.joining_date);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const kept = useKeptList(); // the month on screen stays while it loads again (edited by Bindhu 21-12-2026)
  // This month in India time (toISOString is UTC: from 00:00 to 05:30 on the 1st it gave last month)
  const [currentMonthStr, setCurrentMonthStr] = useState(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; });
  const [showMonthPicker, setShowMonthPicker] = useState(false);
  const [logs, setLogs] = useState([]);
  const [expandedDate, setExpandedDate] = useState(null);
  const [devicePunches, setDevicePunches] = useState({});
  const [fetchingDevicePunches, setFetchingDevicePunches] = useState(false);
  const [alertCfg, setAlertCfg] = useState(null);

  const showAlert = (type, title, message, buttons) => setAlertCfg({ type, title, message, buttons });

  // Opens on the current cycle month once the period is known; moves on when a new
  // cycle starts (an older month the employee chose stays); a month no longer in the list moves to the newest
  const newestMonth = useRef(null);
  useEffect(() => {
    if (!period?.months?.length) return;
    setCurrentMonthStr(monthAfterPeriod(period, newestMonth.current, currentMonthStr));
    newestMonth.current = currentPeriodMonth(period);
  }, [period]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!user) {
      navigation.reset({ index: 0, routes: [{ name: 'Splash' }] });
    }
  }, [user, navigation]);

  if (!user) return null;

  // The month picker: only the employee's months (joining to last working date), attendance-cycle based
  const pastMonths = monthOptions(months);

  const fetchData = async (month) => {
    const load = kept.start(month);
    setLoading(load.isNew);
    try {
      const attRes = await axios.post(API_ENDPOINTS.ATTENDANCE_PUNCHES, {
        user_id: user.user_id, month
      }, { timeout: 10000 });
      const resData = attRes.data;
      let parsed = [];
      if (resData && resData.success === 1 && Array.isArray(resData.data)) {
        parsed = resData.data;
      } else if (resData && Array.isArray(resData.data)) {
        parsed = resData.data;
      } else if (Array.isArray(resData)) {
        parsed = resData;
      } else if (resData && resData.data && typeof resData.data === 'object') {
        // Sometimes data is a keyed object — convert to array
        parsed = Object.values(resData.data);
      }
      console.log('[AttendanceScreen] Fetched', parsed.length, 'records for', month);
      if (!load.latest()) return;
      setLogs(parsed);
      load.loaded();
    } catch (e) {
      console.log('Fetch error', e?.response?.data || e.message);
      if (load.latest() && load.isNew) { setLogs([]); load.failed(); }
    } finally {
      if (load.latest()) setLoading(false);
    }
  };

  const fetchDevicePunches = async (date) => {
    setFetchingDevicePunches(true);
    try {
      const res = await axios.post(API_ENDPOINTS.DEVICE_ATTENDANCE, {
        user_id: user.user_id, date
      }, { timeout: 10000 });
      if (res.data && res.data.success === 1) {
        const punches = Array.isArray(res.data.data) ? res.data.data :
          (res.data.data ? Object.values(res.data.data) : []);
        console.log('[AttendanceScreen] Device punches for', date, ':', punches.length);
        setDevicePunches(prev => ({ ...prev, [date]: punches }));
      } else {
        setDevicePunches(prev => ({ ...prev, [date]: [] }));
      }
    } catch (e) {
      console.log('Device punch fetch error', e?.response?.data || e.message);
      setDevicePunches(prev => ({ ...prev, [date]: [] }));
    } finally {
      setFetchingDevicePunches(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    refreshIfNewCycle(user);
    await fetchData(currentMonthStr);
    setRefreshing(false);
  };

  useFocusEffect(
    useCallback(() => {
      refreshIfNewCycle(user);
      fetchData(currentMonthStr);
    }, [currentMonthStr])
  );

  const getMonthDisplayText = () => {
    const d = new Date(currentMonthStr + '-01');
    return d.toLocaleString('en-US', { month: 'long', year: 'numeric' });
  };

  const renderLogItem = ({ item }) => {
    const d = new Date(item.date);
    const dateNum = d.getDate().toString().padStart(2, '0');
    const monthDay = d.toLocaleDateString('en-US', { month: 'short', weekday: 'short' }).toUpperCase();

    // Status Badge Logic - Prioritize API status; a day before the employee joined is NA whatever the server says
    const preJoin = outsidePeriod(item.date, months); // before joining / after the last working date
    const rawStatus = preJoin ? 'NA' : (item.status || (item.punch_in_time && item.punch_out_time ? 'P/P' : 'A/A'));
    const statusLabel = rawStatus.toUpperCase();
    
    // A half day is "first/second" (SL/P, P/SL, SL/A, A/CL, P/A, P/WO): coloured by its halves — any leave half =
    // leave, else any present half = present, else absent, else week off / holiday
    const halves = statusLabel === 'W/O' ? [statusLabel] : statusLabel.split('/').map((h) => h.trim()).filter(Boolean);
    const NOT_LEAVE = ['P', 'PRESENT', 'WFH', 'WFO', 'A', 'ABSENT', 'LOP', 'NA', 'WO', 'OFF', 'W/O', 'HO', 'H', 'HOLIDAY'];
    const hasLeaveHalf = halves.some((h) => !NOT_LEAVE.includes(h));
    const hasPresentHalf = halves.some((h) => ['P', 'PRESENT', 'WFH', 'WFO'].includes(h));
    const hasAbsentHalf = halves.some((h) => ['A', 'ABSENT', 'LOP'].includes(h) || h.includes('LOP'));
    const isPresent = !hasLeaveHalf && hasPresentHalf;
    const isAbsent = !hasLeaveHalf && !hasPresentHalf && hasAbsentHalf;
    const isWeekOff = !hasLeaveHalf && !hasPresentHalf && !hasAbsentHalf && halves.some((h) => ['WO', 'OFF', 'W/O'].includes(h));
    const isHoliday = !hasLeaveHalf && !hasPresentHalf && !hasAbsentHalf && !isWeekOff && halves.some((h) => ['HO', 'H', 'HOLIDAY'].includes(h));
    // Anything else is a leave day: the leave's short code (CL, SL, ...), whole or half
    const isLeave = !isPresent && !isWeekOff && !isHoliday && !isAbsent;

    let statusColor = '#8E44AD'; // Leave Purple
    let statusBg = '#F3E5F5';

    if (isPresent) {
      statusColor = '#2ECC71';
      statusBg = '#E8F5E9';
    } else if (isWeekOff) {
      statusColor = '#9CA3AF';
      statusBg = '#F3F4F6';
    } else if (isHoliday) {
      statusColor = '#3498DB';
      statusBg = '#EBF8FF';
    } else if (isAbsent) {
      statusColor = '#E91E63'; // Absent Red
      statusBg = '#FCE4EC';
    }
    if (preJoin) {
      statusColor = '#9CA3AF'; // NA grey, like a week off
      statusBg = '#F3F4F6';
    }

    const punchIn = formatPunchTime(item.punch_in_time);
    const punchOut = formatPunchTime(item.punch_out_time);
    // A week off / holiday / leave day without punches shows that instead of empty IN / OUT times
    // (a day before joining: only the NA badge, no label)
    const dayOffLabel = !preJoin && !item.punch_in_time && !item.punch_out_time
      && (isWeekOff ? 'Week Off' : isHoliday ? 'Holiday' : isLeave ? 'Leave' : null);

    const isExpanded = expandedDate === item.date;

    const handleExpandToggle = () => {
      const nextDate = isExpanded ? null : item.date;
      setExpandedDate(nextDate);
      if (nextDate) fetchDevicePunches(nextDate); 
    };

    // Show only API device punches in details
    const currentDevicePunches = devicePunches[item.date] || [];
    const hasDevicePunches = currentDevicePunches.length > 0;

    return (
      <View style={s.cardWrapper}>
        <TouchableOpacity
          style={[s.card, { backgroundColor: theme.card }, isExpanded && s.cardExpanded]}
          activeOpacity={0.9}
          onPress={handleExpandToggle}
        >
          <View style={[s.dateBox, { borderRightColor: theme.divider }]}>
            <Text style={[s.dateNum, { color: theme.text }]}>{dateNum}</Text>
            <Text style={[s.monthDayText, { color: theme.textMuted }]}>{monthDay}</Text>
          </View>

          <View style={s.infoCol}>
            {dayOffLabel ? (
              <Text style={[s.timeValue, { color: theme.isDark ? statusColor : darkOnLight(statusColor) }]} numberOfLines={1}>{dayOffLabel}</Text>
            ) : (
              <>
                <View style={s.punchItem}>
                  <Clock size={moderateScale(13)} color={theme.textMuted} />
                  <Text style={[s.timeValue, { color: theme.text }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{punchIn} <Text style={[s.timeType, { color: theme.textMuted }]}>IN</Text></Text>
                </View>
                <View style={[s.punchItem, { marginTop: moderateScale(4) }]}>
                  <Clock size={moderateScale(13)} color={theme.textMuted} />
                  <Text style={[s.timeValue, { color: theme.text }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{punchOut} <Text style={[s.timeType, { color: theme.textMuted }]}>OUT</Text></Text>
                </View>
              </>
            )}
          </View>

          <View style={s.statusGroup}>
            <View style={[s.badge, { backgroundColor: badgeBg(statusColor, statusBg, theme) }]}>
              <Text onPurple style={[s.badgeText, { color: statusColor }]} numberOfLines={1}>{statusLabel}</Text>
            </View>
            {item.leave_status === 'Applied' && (
              <Text style={[s.durationText, { color: '#D97706' }]} numberOfLines={1}>Pending</Text>
            )}
            {!!item.duration && item.duration !== "0" && (
              <Text style={[s.durationText, { color: theme.textLight }]} numberOfLines={1}>{item.duration} mins</Text>
            )}
            {isExpanded ? (
              <ChevronUp color={theme.textMuted} size={moderateScale(16)} />
            ) : (
              <ChevronDown color={theme.textMuted} size={moderateScale(16)} />
            )}
          </View>
        </TouchableOpacity>

        {isExpanded && (
          <View style={[s.detailSection, { backgroundColor: theme.cardSoft, borderColor: theme.border }]}>
            <Text style={[s.detailTitle, { color: theme.text }]}>Detailed Punch History</Text>
            {fetchingDevicePunches && !hasDevicePunches ? (
              <ActivityIndicator size="small" color={iconColor(COLORS.primaryDeep, theme)} style={{ marginVertical: 10 }} />
            ) : (
              <>
                {hasDevicePunches ? (
                  currentDevicePunches.map((p, idx) => (
                    <View key={idx} style={[s.punchDetailRow, { backgroundColor: theme.card, borderColor: theme.border }]}>
                      <View style={[s.punchTimeBox, { borderRightColor: theme.divider }]}>
                        <Text style={[s.punchTimeVal, { color: theme.text }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{formatPunchTime(p.LOGDATE)}</Text>
                        {/* dark theme: the brighter green / pink of the day badges (P/P, A/A) — the deep ones were dull on dark */}
                        <View style={[s.pBadge, { backgroundColor: p.C1?.toUpperCase() === 'IN' ? tintBg('#2ECC71', theme, '#E8F5E9') : tintBg('#E91E63', theme, '#FCE4EC') }]}>
                          <Text style={[s.pBadgeText, { color: p.C1?.toUpperCase() === 'IN' ? (theme.isDark ? '#2ECC71' : '#1B5E20') : (theme.isDark ? '#F06292' : '#C2185B') }]}>{p.C1?.toUpperCase()}</Text>
                        </View>
                      </View>

                      <View style={s.punchAddressBox}>
                        <Text style={s.shiftBadgeText} numberOfLines={1}>{p.day_time_desc}</Text>
                        <Text style={[s.addressText, { color: theme.textLight }]}>{punchSourceText(p)}</Text>
                      </View>
                    </View>
                  ))
                ) : (
                  <Text style={[s.noDetailText, { color: theme.textMuted }]}>No individual punch records found for this date.</Text>
                )}
              </>
            )}
          </View>
        )}
      </View>
    );
  };

  return (
    <SafeAreaView style={[s.container, { backgroundColor: theme.bg }]} edges={['top', 'left', 'right']}>
      <StatusBar barStyle={theme.statusBarStyle} />

      {/* ── Header ── */}
      <View style={[s.header, { backgroundColor: theme.bg }]}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={s.backBtn}>
          <ChevronLeft color={theme.text} size={28} />
        </TouchableOpacity>
        <Text style={[s.headerTitle, { color: theme.text }]}>Attendance History</Text>
        <View style={{ width: 44 }} />
      </View>

      {/* ── Month Selector ── */}
      <View style={[s.monthBar, { backgroundColor: theme.bg }]}>
        <TouchableOpacity
          style={[s.monthDropdown, theme.isDark && { backgroundColor: theme.cardSoft }]}
          activeOpacity={0.7}
          onPress={() => setShowMonthPicker(true)}
        >
          <CalendarIcon color={theme.isDark ? theme.primaryDeep : COLORS.primaryDeep} size={20} style={{ marginRight: 10 }} />
          <Text style={[s.monthText, theme.isDark && { color: theme.primaryDeep }]}>{getMonthDisplayText()}</Text>
          <ChevronDown color={theme.isDark ? theme.primaryDeep : COLORS.primaryDeep} size={18} style={{ marginLeft: 8 }} />
        </TouchableOpacity>
      </View>

      {/* ── List ── */}
      <View style={[s.listContainer, { backgroundColor: theme.bg }]}>
        {loading ? (
          <View style={s.center}>
            <ActivityIndicator size="large" color={iconColor(COLORS.primaryDeep, theme)} />
          </View>
        ) : (
          <FlatList
            data={logs}
            keyExtractor={(item, index) => item.date + index}
            renderItem={renderLogItem}
            contentContainerStyle={[s.listContents, { paddingBottom: bottomPad }]}
            showsVerticalScrollIndicator={false}
            refreshing={refreshing}
            onRefresh={onRefresh}
            ListEmptyComponent={
              <View style={s.center}>
                <View style={[s.emptyCircle, { backgroundColor: theme.card }]}>
                  <Clock color={theme.textMuted} size={40} />
                </View>
                <Text style={[s.emptyTitle, { color: theme.text }]}>No History Found</Text>
              </View>
            }
          />
        )}
      </View>

      {/* ── Month Picker Modal ── */}
      <Modal visible={showMonthPicker} transparent animationType="slide" onRequestClose={() => setShowMonthPicker(false)} statusBarTranslucent>
        <Pressable style={[s.modalOverlay, { backgroundColor: theme.sheetOverlay }]} onPress={() => setShowMonthPicker(false)}>
          <View style={[s.modalSheet, theme.sheetShadow, { backgroundColor: theme.card, paddingBottom: Math.max(moderateScale(24), insets.bottom + moderateScale(8)) }]}>
            <View style={[s.modalHandle, { backgroundColor: theme.border }]} />
            <Text style={[s.modalTitle, { color: theme.text }]}>Select Month</Text>
            <ScrollView showsVerticalScrollIndicator={false}>
              {pastMonths.map((m) => {
                const isActive = m.value === currentMonthStr;
                return (
                  <TouchableOpacity
                    key={m.value}
                    style={[s.monthItem, { borderBottomColor: theme.divider }]}
                    onPress={() => {
                      setCurrentMonthStr(m.value);
                      setShowMonthPicker(false);
                    }}
                  >
                    <Text style={[s.monthItemText, { color: theme.textLight }, isActive && s.monthItemTextActive]}>{m.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>
      <CustomAlert config={alertCfg} onClose={() => setAlertCfg(null)} />
    </SafeAreaView>
  );
};

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFF' },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: moderateScale(16), height: moderateScale(60), backgroundColor: '#FFF'
  },
  backBtn: { width: moderateScale(44), height: moderateScale(44), justifyContent: 'center' },
  headerTitle: { fontSize: moderateScale(18), fontWeight: '800', color: COLORS.text },

  monthBar: { paddingVertical: moderateScale(15), alignItems: 'center', backgroundColor: '#FFF' },
  monthDropdown: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#F3F0FF',
    paddingHorizontal: moderateScale(20), paddingVertical: moderateScale(10), borderRadius: moderateScale(25)
  },
  monthText: { fontSize: moderateScale(16), fontWeight: '700', color: COLORS.primaryDeep },

  listContainer: { flex: 1, backgroundColor: '#F9FAFB' },
  listContents: { padding: moderateScale(16), paddingBottom: moderateScale(32) },

  card: {
    flexDirection: 'row', backgroundColor: '#FFF', borderRadius: moderateScale(20),
    padding: moderateScale(14), marginBottom: moderateScale(16), alignItems: 'center', ...SHADOWS.light
  },
  dateBox: {
    alignItems: 'center', paddingRight: moderateScale(12), borderRightWidth: 1,
    borderRightColor: '#F3F4F6', width: moderateScale(62)
  },
  dateNum: { fontSize: moderateScale(26), fontWeight: '900', color: '#111827' },
  monthDayText: { fontSize: moderateScale(10), fontWeight: '800', color: '#9CA3AF', marginTop: -2 },

  infoCol: { flex: 1, paddingLeft: moderateScale(12), paddingRight: moderateScale(8) },
  shiftTitle: { fontSize: moderateScale(15), fontWeight: '800', color: '#111827', marginBottom: moderateScale(8) },
  punchItem: { flexDirection: 'row', alignItems: 'center' },
  timeValue: { fontSize: moderateScale(13), fontWeight: '900', color: '#111827', marginLeft: moderateScale(6), flexShrink: 1 },
  timeType: { fontSize: moderateScale(10), fontWeight: '700', color: '#9CA3AF' },

  badge: { paddingHorizontal: moderateScale(8), paddingVertical: moderateScale(4), borderRadius: moderateScale(8), minWidth: moderateScale(42), alignItems: 'center' },
  badgeText: { fontSize: moderateScale(11), fontWeight: '900' },

  cardWrapper: { marginBottom: moderateScale(16) },
  cardExpanded: { marginBottom: 0, borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  statusGroup: { alignItems: 'center', justifyContent: 'center', width: moderateScale(70) },
  durationText: { fontSize: moderateScale(10), fontWeight: '800', color: '#6B7280', marginTop: moderateScale(4), marginBottom: moderateScale(2) },

  detailSection: {
    backgroundColor: '#F9FAFB',
    borderBottomLeftRadius: moderateScale(20),
    borderBottomRightRadius: moderateScale(20),
    borderWidth: 1,
    borderTopWidth: 0,
    borderColor: '#F3F4F6',
    padding: moderateScale(16),
    paddingTop: moderateScale(8),
    ...SHADOWS.light
  },
  detailTitle: { fontSize: moderateScale(13), fontWeight: '800', color: COLORS.text, marginBottom: moderateScale(12), textTransform: 'uppercase', letterSpacing: 0.5 },
  punchDetailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF',
    padding: moderateScale(10),
    borderRadius: moderateScale(12),
    marginBottom: moderateScale(8),
    borderWidth: 1,
    borderColor: '#F3F4F6'
  },
  // wide enough for "09:15:42 AM" on one line (was 85, for "09:15 AM")
  punchTimeBox: { width: moderateScale(100), borderRightWidth: 1, borderRightColor: '#F3F4F6', paddingRight: moderateScale(8) },
  punchTimeVal: { fontSize: moderateScale(13), fontWeight: '800', color: '#111827' },
  pBadge: { paddingHorizontal: moderateScale(6), paddingVertical: 2, borderRadius: 4, alignSelf: 'flex-start', marginTop: 4 },
  pBadgeText: { fontSize: moderateScale(10), fontWeight: '900' },

  punchAddressBox: { flex: 1, paddingHorizontal: moderateScale(12) },
  shiftBadgeText: { fontSize: moderateScale(10), fontWeight: '800', color: COLORS.primaryDeep, marginBottom: 2, textTransform: 'uppercase' },
  addressText: { fontSize: moderateScale(11), color: '#6B7280', fontWeight: '600' },
  syncBox: { width: moderateScale(24), alignItems: 'center' },
  noDetailText: { fontSize: moderateScale(12), color: '#9CA3AF', fontStyle: 'italic', textAlign: 'center', paddingVertical: moderateScale(10) },

  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: moderateScale(40) },
  emptyCircle: { width: moderateScale(80), height: moderateScale(80), borderRadius: moderateScale(40), backgroundColor: '#FFF', justifyContent: 'center', alignItems: 'center', marginBottom: moderateScale(20), ...SHADOWS.light },
  emptyTitle: { fontSize: moderateScale(18), fontWeight: '800', color: COLORS.text },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  modalSheet: { backgroundColor: '#FFF', borderTopLeftRadius: moderateScale(24), borderTopRightRadius: moderateScale(24), padding: moderateScale(24), maxHeight: Dimensions.get('window').height * 0.5 },
  modalHandle: { width: moderateScale(40), height: 4, backgroundColor: '#E5E7EB', borderRadius: 2, alignSelf: 'center', marginBottom: moderateScale(20) },
  modalTitle: { fontSize: moderateScale(16), fontWeight: '800', color: '#111827', marginBottom: moderateScale(16), textAlign: 'center' },
  monthItem: { paddingVertical: moderateScale(16), borderBottomWidth: 1, borderBottomColor: '#F9FAFB', alignItems: 'center' },
  monthItemText: { fontSize: moderateScale(15), color: '#4B5563', fontWeight: '500' },
  monthItemTextActive: { color: COLORS.primaryDeep, fontWeight: '800' },
});

export default AttendanceScreen;

