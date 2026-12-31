import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, StyleSheet, TouchableOpacity,
  ActivityIndicator, Platform,
  Pressable, Dimensions, Image, RefreshControl, BackHandler
} from 'react-native';
import { useOpenKeyboard } from '../components/openKeyboard';
import Modal from '../components/AppModal'; // closes by itself at sign-out
import { Text, TextInput, PURPLE_SOFT_DARK, iconColor, tintBg, tintBorder, darkOnLight } from '../components/AppText';
import CustomAlert from '../components/CustomAlert';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFooterPadding } from '../components/KeyboardDoneBar';
import {
  CheckCircle, CalendarDays, Check, Target, ChevronDown, ChevronLeft, Clock
} from 'lucide-react-native';
import axios from 'axios';
import { SHADOWS, COLORS, moderateScale, KEYBOARD_AVOID_BEHAVIOR } from '../components/Theme';
import KeyboardSafeView from '../components/KeyboardSafeView';
import ScrollView from '../components/KeyboardAwareScrollView'; // scrolls the focused field above the keyboard
import { useTheme } from '../components/ThemeContext';
import { useKeptList } from '../services/KeptList';
import { API_ENDPOINTS } from '../constants/Config';
import { format } from 'date-fns';
import NotificationManager from '../services/NotificationManager';
import { useFocusEffect } from '@react-navigation/native';
import { usePlanViewOnly, ViewOnlyBar } from '../components/PlanViewOnly';
import { useSwipeBackToMainView } from '../components/useSwipeBack';
import InnerPages from '../components/InnerPages';
import { useWorkPeriod, calendarPeriod, monthOptions, currentPeriodMonth, monthAfterPeriod, refreshIfNewCycle, outsidePeriod } from '../services/WorkPeriod';
import { VIEW_ONLY_MESSAGE } from '../services/MenuAccess';

// With seconds, "09:15:42 AM" (user 2026-12-15) — punch and requested times. withSeconds false: the Enter Time field,
// whose clock picks hours and minutes only (seconds always :00).
const formatPunchTime = (isoOrFull, withSeconds = true) => {
  if (!isoOrFull || isoOrFull === '---') return '---';
  try {
    // Plain "HH:MM" or "HH:MM:SS" (no date part) — format directly.
    if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(String(isoOrFull).trim())) {
      const [hStr, mStr, sStr] = String(isoOrFull).trim().split(':');
      let h = parseInt(hStr, 10);
      const m = parseInt(mStr, 10);
      const sec = parseInt(sStr || '0', 10) || 0;
      const ampm = h >= 12 ? 'PM' : 'AM';
      h = h % 12 || 12;
      const secPart = withSeconds ? `:${String(sec).padStart(2, '0')}` : '';
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}${secPart} ${ampm}`;
    }
    const d = new Date(isoOrFull.replace(' ', 'T'));
    if (isNaN(d.getTime())) return isoOrFull.split(' ')[1]?.slice(0, withSeconds ? 8 : 5) || isoOrFull;
    return d.toLocaleTimeString('en-US', withSeconds
      ? { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true }
      : { hour: '2-digit', minute: '2-digit', hour12: true });
  } catch (e) {
    return isoOrFull;
  }
};

// ─── Constants ────────────────────────────────────────────────────────────────
const REASONS = [
  'Forgot to Swipe',
  'System Issue',
  'Client Visit',
  'Power Outage',
  'Late Due to Traffic',
  'Medical Emergency',
  'Other Branch Visit', // edited by Bindhu 18-12-2026: user 2026-12-18, after Medical Emergency
  'Other',
];

// ─── Helpers ──────────────────────────────────────────────────────────────────
const fmtMonth = (date) => {
  return date.toLocaleString('en-US', { month: 'short', year: 'numeric' });
};
const monthKey = (date) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
};
const fmtDisplayDate = (isoDate) => {
  if (!isoDate) return '';
  try {
    const d = new Date(isoDate + 'T00:00:00');
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  } catch (_) { return isoDate; }
};

// ─── Sub-components ──────────────────────────────────────────────────────────

// Floating Label Input
const FloatingInput = ({ label, value, onPress, icon, active, multiline, onChangeText, placeholder, editable, onIconPress, maxLength }) => {
  const theme = useTheme();
  // edited by Bindhu 15-12-2026 (issue 13): a typing field — a tap anywhere in its box opens the keyboard, not only
  // on the text line
  const inputRef = useRef(null);
  const openKeyboard = useOpenKeyboard();
  const typing = multiline || editable;
  const Container = typing ? Pressable : (onPress && !editable) ? TouchableOpacity : View;
  const containerProps = typing
    ? { accessible: false, onPress: () => openKeyboard(inputRef) }
    : { activeOpacity: (onPress && !editable) ? 0.7 : 1, onPress: !editable ? onPress : undefined };
  // end

  return (
    <Container
      {...containerProps}
      style={[fi.container, { borderColor: theme.inputBorder, backgroundColor: theme.inputBg }, active && fi.activeContainer, multiline && fi.multiline]}
    >
      <View style={[fi.labelContainer, { backgroundColor: theme.card }]}>
        <Text style={[fi.label, { color: theme.textMuted }, active && fi.activeLabel]}>{label}</Text>
      </View>
      {multiline ? (
        <TextInput
          ref={inputRef}
          style={[fi.inputArea, { color: theme.text }]}
          value={value}
          onChangeText={onChangeText}
          multiline
          placeholder={placeholder}
          placeholderTextColor={theme.textMuted}
          maxLength={maxLength}
        />
      ) : (
        <View style={fi.row}>
          {editable ? (
            <TextInput
              ref={inputRef}
              style={[fi.singleInput, { color: theme.text }]}
              value={value}
              onChangeText={onChangeText}
              placeholder={placeholder}
              placeholderTextColor={theme.textMuted}
              maxLength={maxLength}
              returnKeyType="done"
            />
          ) : (
            <Text style={[fi.value, { color: theme.text }]}>{value}</Text>
          )}
          {icon && (
            onIconPress ? (
              <TouchableOpacity onPress={onIconPress} style={{ padding: 4, marginLeft: 8 }}>
                {icon}
              </TouchableOpacity>
            ) : (
              <View style={{ marginLeft: 8 }}>{icon}</View>
            )
          )}
        </View>
      )}
    </Container>
  );
};

const fi = StyleSheet.create({
  container: { borderWidth: 1, borderColor: '#D1D5DB', borderRadius: moderateScale(12), paddingHorizontal: moderateScale(16), paddingVertical: moderateScale(14), marginBottom: moderateScale(24), position: 'relative' },
  activeContainer: { borderColor: COLORS.primaryDeep },
  multiline: { height: moderateScale(120), paddingVertical: moderateScale(12) },
  labelContainer: { position: 'absolute', top: -10, left: 12, backgroundColor: '#FFF', paddingHorizontal: 4 },
  label: { fontSize: moderateScale(12), color: '#6B7280', fontWeight: '500' },
  activeLabel: { color: COLORS.primaryDeep, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  value: { flex: 1, fontSize: moderateScale(15), color: '#111827', fontWeight: '500' },
  singleInput: { flex: 1, fontSize: moderateScale(15), color: '#000', fontWeight: '500', paddingVertical: 0 },
  inputArea: { flex: 1, fontSize: moderateScale(15), color: '#000', fontWeight: '500', textAlignVertical: 'top' },
});

// Custom Circular Target Icon for MISSING
const TargetIcon = ({ color }) => (
  <View style={[ti.outer, { borderColor: color }]}>
    <View style={[ti.inner, { backgroundColor: color }]} />
  </View>
);
const ti = StyleSheet.create({
  outer: { width: moderateScale(18), height: moderateScale(18), borderRadius: moderateScale(9), borderWidth: 2, justifyContent: 'center', alignItems: 'center' },
  inner: { width: moderateScale(8), height: moderateScale(8), borderRadius: 4 }
});

const ClockIcon = () => {
  const theme = useTheme();
  return <Clock color={theme.text} size={18} strokeWidth={2} />;
};


// Compute display info for a single regularisation request.
const buildRegInfo = (reg) => {
  const s = (reg.reg_status || reg.status || 'p').toLowerCase();
  let bg = '#FFF3E0', color = '#F97316', label = 'Pending';
  if (s === 'a' || s === 'approved') { bg = '#F0FDF4'; color = '#16A34A'; label = 'Approved'; }
  else if (s === 'r' || s === 'rejected') { bg = '#FEF2F2'; color = '#DC2626'; label = 'Rejected'; }
  else if (s === 'c' || s === 'cancelled' || s === 'canceled') { bg = '#FEF3C7'; color = '#EA580C'; label = 'Cancelled'; }

  const appliedRaw = reg.created_at || reg.applied_at || reg.application_date || reg.created_on || reg.log_date_time || '';
  let applied = '';
  if (appliedRaw) {
    const d = new Date(appliedRaw);
    if (!isNaN(d.getTime())) {
      const dd = String(d.getDate()).padStart(2, '0');
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const yy = d.getFullYear();
      const hh = String(d.getHours()).padStart(2, '0');
      const mi = String(d.getMinutes()).padStart(2, '0');
      applied = `${dd}-${mm}-${yy} ${hh}:${mi}`;
    } else {
      applied = String(appliedRaw);
    }
  }
  return { bg, color, label, applied };
};

// preJoin: a day before the employee joined — NA, nothing to regularise (services/JoiningDate.js)
const LogCard = ({ item, isRegularisedTab, regsForDate, onRegularise, preJoin = false }) => {
  const theme = useTheme();
  const punchInRaw = formatPunchTime(item.punch_in_time);
  const punchOutRaw = formatPunchTime(item.punch_out_time);

  const d = new Date(item.date || new Date().toISOString());
  const displayMonthDay = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

  const hasPunchIn = !!item.punch_in_time;
  const hasPunchOut = !!item.punch_out_time;

  // ── REGULARISED TAB ── status-focused layout (no IN/OUT punch rows) ─────────
  if (isRegularisedTab) {
    return (
      <View style={[lc.card, { backgroundColor: theme.card }]}>
        <View style={lc.headerRow}>
          <View style={{ flex: 1 }}>
            <Text style={[lc.dateTitle, { color: theme.text }]}>{displayMonthDay}</Text>
            <Text style={[lc.shiftText, { color: theme.textLight }]}>{item.shift ? item.shift.replace(/_/g, ' ') : 'General Shift (9:30 AM - 6:30 PM)'}</Text>
          </View>
          <View style={[lc.badgeWo, { backgroundColor: theme.cardSoft, borderColor: theme.border }]}>
            {/* a half-day leave is SL/P, P/SL, SL/A, A/CL; a leave not yet approved adds "Pending" */}
            <Text style={[lc.badgeWoText, { color: theme.textMuted }]}>{preJoin ? 'NA' : `${item.status || 'WO'}${item.leave_status === 'Applied' ? ' · Pending' : ''}`}</Text>
          </View>
        </View>

        {(regsForDate || []).map((reg, idx) => {
          const { bg, color, label, applied } = buildRegInfo(reg);
          const dir = (reg.direction || reg.type || '').toUpperCase();
          const reqTime = formatPunchTime(reg.punch_time || reg.log_time || reg.requested_time || reg.time);

          // dark theme: a dark card tinted with the status colour (was the light colour)
          return (
            <View key={idx} style={[lc.regStatusCard, { backgroundColor: theme.isDark ? color + '1F' : bg, borderColor: theme.isDark ? color + '55' : color + '30' }]}>
              <View style={lc.regStatusHeader}>
                <View style={[lc.regDirChip, theme.isDark && { backgroundColor: PURPLE_SOFT_DARK }]}>
                  <Text onPurple style={lc.regDirChipText}>{dir === 'OUT' ? 'CHECK OUT' : 'CHECK IN'}</Text>
                </View>
                <View style={[lc.regStatusBadge, { backgroundColor: theme.isDark ? tintBg(color, theme) : darkOnLight(color, 0.18) }, theme.isDark && { borderWidth: 1, borderColor: tintBorder(color, theme) }]}>
                  <Text onTint style={[lc.regStatusBadgeText, theme.isDark && { color }]} numberOfLines={1}>{label.toUpperCase()}</Text>
                </View>
              </View>

              <View style={lc.regRow}>
                <Text style={[lc.regRowLabel, theme.isDark && { color: theme.textMuted }]}>Requested Time</Text>
                <Text style={[lc.regRowVal, theme.isDark && { color: theme.text }]}>{reqTime || '—'}</Text>
              </View>
              {!!reg.reason && (
                <View style={lc.regRow}>
                  <Text style={[lc.regRowLabel, theme.isDark && { color: theme.textMuted }]}>Reason</Text>
                  <Text style={[lc.regRowVal, theme.isDark && { color: theme.text }]} numberOfLines={2}>{reg.reason}</Text>
                </View>
              )}
              {!!reg.remarks && (
                <View style={lc.regRow}>
                  <Text style={[lc.regRowLabel, theme.isDark && { color: theme.textMuted }]}>Remarks</Text>
                  <Text style={[lc.regRowVal, theme.isDark && { color: theme.text }]} numberOfLines={3}>{reg.remarks}</Text>
                </View>
              )}
              {!!reg.authorized_approved_remarks && (
                <View style={lc.regRow}>
                  <Text style={[lc.regRowLabel, theme.isDark && { color: theme.textMuted }]}>Approver's Remarks</Text>
                  <Text style={[lc.regRowVal, theme.isDark && { color: theme.text }]} numberOfLines={3}>{reg.authorized_approved_remarks}</Text>
                </View>
              )}
              {!!applied && (
                <View style={lc.regRow}>
                  <Text style={[lc.regRowLabel, theme.isDark && { color: theme.textMuted }]}>Applied On</Text>
                  <Text style={[lc.regRowVal, theme.isDark && { color: theme.text }]}>{applied}</Text>
                </View>
              )}
            </View>
          );
        })}
      </View>
    );
  }

  // Find the highest-priority regularisation for a direction (Pending > Approved > Rejected).
  // Needed when the same date+direction has both a REJECTED old request and a new PENDING one.
  const regFor = (dir) => {
    const matches = (regsForDate || []).filter((r) => {
      const d = String(r.direction || r.type || '').toUpperCase();
      return d === dir;
    });
    if (matches.length === 0) return null;
    const rank = (r) => {
      const s = (r.reg_status || r.status || '').toLowerCase();
      if (s === 'p' || s === 'pending') return 0;
      if (s === 'a' || s === 'approved') return 1;
      return 2;
    };
    return matches.slice().sort((a, b) => rank(a) - rank(b))[0];
  };

  // Renders either a per-row status pill (if a reg request exists) or the
  // REGULARISE button (if not). Keeps the same screen position so the row
  // layout never shifts. `variant` controls button styling (primary for
  // missing punches, secondary for present punches).
  const renderRowAction = (dir, variant = 'primary') => {
    const reg = regFor(dir);
    if (reg) {
      const { bg, color, label } = buildRegInfo(reg);
      const regStatus = (reg.reg_status || reg.status || '').toLowerCase();
      const isRejected = regStatus === 'r' || regStatus === 'rejected';

      // Rejected: show only REGULARISE button in Log tab (rejection visible in Regularised tab)
      if (isRejected) {
        return variant === 'secondary' ? (
          <TouchableOpacity style={[lc.regBtnActionSecondary, theme.isDark && { backgroundColor: theme.cardSoft, borderColor: theme.border }]} onPress={() => onRegularise(item, dir)}>
            <Text style={[lc.regBtnActionTextSecondary, theme.isDark && { color: theme.textLight }]}>REGULARISE</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity style={lc.regBtnAction} onPress={() => onRegularise(item, dir)}>
            <Text style={lc.regBtnActionText}>REGULARISE</Text>
          </TouchableOpacity>
        );
      }

      // Pending / Approved: show status pill only (no re-apply button)
      return (
        <View style={[lc.statusPill, { backgroundColor: theme.isDark ? color + '26' : bg, borderColor: color + '40' }]}>
          <View style={[lc.statusDot, { backgroundColor: color }]} />
          <Text onTint style={[lc.statusPillText, { color }]} numberOfLines={1}>{label}</Text>
        </View>
      );
    }
    if (variant === 'secondary') {
      return (
        <TouchableOpacity style={[lc.regBtnActionSecondary, theme.isDark && { backgroundColor: theme.cardSoft, borderColor: theme.border }]} onPress={() => onRegularise(item, dir)}>
          <Text style={[lc.regBtnActionTextSecondary, theme.isDark && { color: theme.textLight }]}>REGULARISE</Text>
        </TouchableOpacity>
      );
    }
    return (
      <TouchableOpacity style={lc.regBtnAction} onPress={() => onRegularise(item, dir)}>
        <Text style={lc.regBtnActionText}>REGULARISE</Text>
      </TouchableOpacity>
    );
  };

  // ── LOG TAB ── full IN/OUT punch layout with per-row REGULARISE / status ────
  return (
    <View style={[lc.card, { backgroundColor: theme.card }]}>
      <View style={lc.headerRow}>
        <View style={{ flex: 1, marginRight: moderateScale(8) }}>
          <Text style={[lc.dateTitle, { color: theme.text }]}>{displayMonthDay}</Text>
          <Text style={[lc.shiftText, { color: theme.textLight }]} numberOfLines={2}>{item.shift ? item.shift.replace(/_/g, ' ') : 'General Shift (9:30 AM - 6:30 PM)'}</Text>
        </View>
        <View style={[lc.badgeWo, { backgroundColor: theme.cardSoft, borderColor: theme.border }]}>
          {/* a half-day leave is SL/P, P/SL, SL/A, A/CL; a leave not yet approved adds "Pending" */}
          <Text style={[lc.badgeWoText, { color: theme.textMuted }]}>{preJoin ? 'NA' : `${item.status || 'WO'}${item.leave_status === 'Applied' ? ' · Pending' : ''}`}</Text>
        </View>
      </View>

      {/* a day before joining: only the NA badge — no punch rows, nothing to regularise */}
      {preJoin ? null : (
      <View style={lc.punchContainer}>
        <View style={[lc.trackLine, { backgroundColor: theme.border }]} />

        {/* IN */}
        <View style={lc.punchRowBox}>
          <View style={[lc.iconCol, { backgroundColor: theme.card }]}>
            {hasPunchIn ? <CheckCircle color="#16A34A" size={moderateScale(18)} /> : <Clock color="#DC2626" size={moderateScale(18)} strokeWidth={2.5} />}
          </View>
          <View style={lc.timeCol}>
            {hasPunchIn ? (
              <>
                <Text style={[lc.timeVal, { color: theme.text }]}>{punchInRaw}</Text>
                <Text style={[lc.locText, { color: theme.textLight }]}>Location: {item.location || 'Not Available'}</Text>
                {renderRowAction('IN', 'secondary')}
              </>
            ) : (
              <>
                <Text style={[lc.missingHdr, { color: theme.textLight }]}>Check In</Text>
                <Text style={lc.missingVal}>MISSING</Text>
                {renderRowAction('IN')}
              </>
            )}
          </View>
          <View style={lc.chipCol}>
            <View style={[lc.chipBg, theme.isDark && { backgroundColor: PURPLE_SOFT_DARK }]}><Text onPurple style={lc.chipText}>Check IN</Text></View>
          </View>
        </View>

        {/* OUT */}
        <View style={[lc.punchRowBox, { marginTop: moderateScale(32) }]}>
          <View style={[lc.iconCol, { backgroundColor: theme.card }]}>
            {hasPunchOut ? <CheckCircle color="#16A34A" size={moderateScale(18)} /> : <Clock color="#DC2626" size={moderateScale(18)} strokeWidth={2.5} />}
          </View>
          <View style={lc.timeCol}>
            {hasPunchOut ? (
              <>
                <Text style={[lc.timeVal, { color: theme.text }]}>{punchOutRaw}</Text>
                <Text style={[lc.locText, { color: theme.textLight }]}>Location: {item.location || 'Not Available'}</Text>
                {renderRowAction('OUT', 'secondary')}
              </>
            ) : (
              <>
                <Text style={[lc.missingHdr, { color: theme.textLight }]}>Check Out</Text>
                <Text style={lc.missingVal}>MISSING</Text>
                {renderRowAction('OUT')}
              </>
            )}
          </View>
          <View style={lc.chipCol}>
            <View style={[lc.chipBg, theme.isDark && { backgroundColor: PURPLE_SOFT_DARK }]}><Text onPurple style={lc.chipText}>Check Out</Text></View>
          </View>
        </View>
      </View>
      )}
    </View>
  );
};

const lc = StyleSheet.create({
  card: { backgroundColor: '#FFF', borderRadius: moderateScale(24), padding: moderateScale(20), marginBottom: moderateScale(16), elevation: 1, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 3, shadowOffset: { width: 0, height: 1 } },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: moderateScale(16) },
  dateTitle: { fontSize: moderateScale(16), fontWeight: '800', color: '#111827', marginBottom: 2 },
  shiftText: { fontSize: moderateScale(12), fontWeight: '600', color: '#6B7280' },
  badgeWo: { backgroundColor: '#F9FAFB', borderColor: '#E5E7EB', borderWidth: 1, paddingHorizontal: moderateScale(8), paddingVertical: 4, borderRadius: moderateScale(6) },
  badgeWoText: { fontSize: moderateScale(10), fontWeight: '800', color: '#9CA3AF' },
  
  punchContainer: { position: 'relative', paddingLeft: moderateScale(8), marginTop: moderateScale(10) },
  trackLine: { position: 'absolute', left: 16.5, top: 20, bottom: 20, width: 2, backgroundColor: '#E5E7EB', borderStyle: 'dotted', zIndex: 0 },
  
  punchRowBox: { flexDirection: 'row', alignItems: 'flex-start', zIndex: 1 },
  iconCol: { width: moderateScale(20), alignItems: 'center', backgroundColor: '#FFF', marginTop: 0 },
  timeCol: { flex: 1, paddingLeft: moderateScale(16), paddingTop: 1 },
  timeVal: { fontSize: moderateScale(14), fontWeight: '800', color: '#111827' },
  locText: { fontSize: moderateScale(10), color: '#6B7280', marginTop: 4, lineHeight: 14, paddingRight: moderateScale(10) },
  
  missingHdr: { fontSize: moderateScale(12), color: '#4B5563', fontWeight: '500' },
  missingVal: { fontSize: moderateScale(13), fontWeight: '900', color: '#DC2626', marginTop: 2 },
  regBtnAction: { backgroundColor: '#DC2626', alignSelf: 'flex-start', paddingHorizontal: moderateScale(16), paddingVertical: moderateScale(8), borderRadius: moderateScale(20), marginTop: moderateScale(10) },
  regBtnActionText: { color: '#FFF', fontSize: moderateScale(11), fontWeight: '800', letterSpacing: 0.5 },
  regBtnActionSecondary: { backgroundColor: '#F3F4F6', alignSelf: 'flex-start', paddingHorizontal: moderateScale(16), paddingVertical: moderateScale(8), borderRadius: moderateScale(20), marginTop: moderateScale(10), borderWidth: 1, borderColor: '#E5E7EB' },
  regBtnActionTextSecondary: { color: '#4B5563', fontSize: moderateScale(11), fontWeight: '800', letterSpacing: 0.5 },

  // Per-row status pill — sits in the same position as REGULARISE button when
  // a regularisation request already exists for that direction.
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    paddingHorizontal: moderateScale(12),
    paddingVertical: moderateScale(6),
    borderRadius: moderateScale(20),
    borderWidth: 1,
    marginTop: moderateScale(10),
  },
  statusDot: { width: moderateScale(8), height: moderateScale(8), borderRadius: moderateScale(4), marginRight: moderateScale(6) },
  statusPillText: { fontSize: moderateScale(11), fontWeight: '800', letterSpacing: 0.4 },

  chipCol: { marginLeft: moderateScale(10) },
  chipBg: { backgroundColor: '#EEF2FF', paddingHorizontal: moderateScale(10), paddingVertical: 5, borderRadius: moderateScale(6) },
  chipText: { fontSize: moderateScale(11), fontWeight: '700', color: '#4F46E5' },

  regBox: { flexDirection: 'row', alignItems: 'center', marginTop: moderateScale(24), padding: moderateScale(14), borderRadius: moderateScale(12) },
  regTitle: { fontSize: moderateScale(13), fontWeight: '800', color: '#111827' },
  regMsg: { fontSize: moderateScale(11), color: '#6B7280', marginTop: 4, fontWeight: '500', lineHeight: 16 },
  regApplied: { fontSize: moderateScale(10), color: '#9CA3AF', marginTop: 4, fontWeight: '600' },
  regBadge: { paddingHorizontal: moderateScale(12), paddingVertical: moderateScale(6), borderRadius: moderateScale(6), marginLeft: moderateScale(10) },
  regBadgeText: { fontSize: moderateScale(11), fontWeight: '800' },

  // Regularised tab — status-focused card body
  regStatusCard: {
    marginTop: moderateScale(12),
    padding: moderateScale(14),
    borderRadius: moderateScale(14),
    borderWidth: 1,
  },
  regStatusHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: moderateScale(10),
  },
  regDirChip: {
    backgroundColor: '#EEF2FF',
    paddingHorizontal: moderateScale(10),
    paddingVertical: moderateScale(4),
    borderRadius: moderateScale(6),
  },
  regDirChipText: {
    fontSize: moderateScale(10),
    fontWeight: '800',
    color: '#4F46E5',
    letterSpacing: 0.5,
  },
  regStatusBadge: {
    paddingHorizontal: moderateScale(10),
    paddingVertical: moderateScale(4),
    borderRadius: moderateScale(6),
  },
  regStatusBadgeText: {
    fontSize: moderateScale(10),
    fontWeight: '900',
    color: '#FFF',
    letterSpacing: 0.5,
  },
  regRow: {
    flexDirection: 'row',
    paddingVertical: moderateScale(6),
  },
  regRowLabel: {
    width: moderateScale(110),
    fontSize: moderateScale(11),
    fontWeight: '700',
    color: '#6B7280',
  },
  regRowVal: {
    flex: 1,
    fontSize: moderateScale(12),
    fontWeight: '700',
    color: '#111827',
  },
});

// Analog Time Picker Modal
const AnalogTimePicker = ({ visible, value, onClose, onConfirm }) => {
  const theme = useTheme();
  const [isAm, setIsAm] = useState(true);
  const [hour, setHour] = useState(7);
  const [minute, setMinute] = useState(0);
  const [mode, setMode] = useState('hour'); // 'hour' | 'minute'

  useEffect(() => {
    if (visible) {
      setMode('hour');
      if (value) {
        const parts = value.split(':');
        let h = parseInt(parts[0], 10) || 7;
        const m = parseInt(parts[1], 10) || 0;
        setIsAm(h < 12);
        setHour(h % 12 || 12);
        setMinute(m);
      }
    }
  }, [visible, value]);

  const rCenter = 100;
  const radius = 80;

  const getPos = (idx) => {
    const angle = (idx * 30) * (Math.PI / 180);
    return {
      x: rCenter + radius * Math.sin(angle) - 15,
      y: rCenter - radius * Math.cos(angle) - 15,
    };
  };

  const minuteMarks = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

  const handleOk = () => {
    let finalH = hour;
    if (isAm && finalH === 12) finalH = 0;
    if (!isAm && finalH < 12) finalH += 12;
    const hh = String(finalH).padStart(2, '0');
    const mm = String(minute).padStart(2, '0');
    onConfirm(`${hh}:${mm}:00`);
    onClose();
  };

  const handleTouch = (evt) => {
    const { locationX, locationY } = evt.nativeEvent;
    const dx = locationX - 100;
    const dy = locationY - 100;
    let angle = Math.atan2(dx, -dy) * (180 / Math.PI);
    if (angle < 0) angle += 360;
    
    if (mode === 'hour') {
      let h = Math.round(angle / 30);
      if (h === 0) h = 12;
      setHour(h);
    } else {
      let m = Math.round(angle / 6);
      if (m === 60) m = 0;
      setMinute(m);
    }
  };

  const handleRelease = () => {
    if (mode === 'hour') {
      setMode('minute');
    }
  };

  const handAngle = mode === 'hour' ? hour * 30 : minute * 6;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[tp.overlay, { backgroundColor: theme.modalOverlay }]}>
        <View style={[tp.box, { backgroundColor: theme.card }]}>
          <Text style={[tp.title, { color: theme.textLight }]}>SELECT TIME</Text>

          <View style={tp.displayRow}>
            <TouchableOpacity
              style={mode === 'hour' ? [tp.timeBox, { backgroundColor: theme.cardSoft }] : tp.timeBoxInactive}
              onPress={() => setMode('hour')}
            >
              <Text style={[tp.timeNumber, { color: theme.text }, mode !== 'hour' && { color: theme.textLight }]}>
                {String(hour).padStart(2, '0')}
              </Text>
            </TouchableOpacity>
            <Text style={[tp.colon, { color: theme.text }]}>:</Text>
            <TouchableOpacity
              style={mode === 'minute' ? [tp.timeBox, { backgroundColor: theme.cardSoft }] : tp.timeBoxInactive}
              onPress={() => setMode('minute')}
            >
              <Text style={[tp.timeNumber, { color: theme.text }, mode !== 'minute' && { color: theme.textLight }]}>
                {String(minute).padStart(2, '0')}
              </Text>
            </TouchableOpacity>
            <View style={[tp.ampmBox, { borderColor: theme.border }]}>
              <TouchableOpacity style={isAm ? [tp.ampmActive, { backgroundColor: theme.cardSoft }] : [tp.ampmInactive, { backgroundColor: theme.card }]} onPress={() => setIsAm(true)}>
                <Text style={isAm ? [tp.ampmTextActive, { color: theme.text }] : [tp.ampmTextInactive, { color: theme.textMuted }]}>AM</Text>
              </TouchableOpacity>
              <View style={{ height: 1, backgroundColor: theme.border }} />
              <TouchableOpacity style={!isAm ? [tp.ampmActive, { backgroundColor: theme.cardSoft }] : [tp.ampmInactive, { backgroundColor: theme.card }]} onPress={() => setIsAm(false)}>
                <Text style={!isAm ? [tp.ampmTextActive, { color: theme.text }] : [tp.ampmTextInactive, { color: theme.textMuted }]}>PM</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Clock Face */}
          <View style={tp.clockWrap}>
            <View
              style={[tp.clockFace, { backgroundColor: theme.cardSoft }]}
              onStartShouldSetResponder={() => true}
              onResponderGrant={handleTouch}
              onResponderMove={handleTouch}
              onResponderRelease={handleRelease}
            >
              <View style={[tp.centerDot, { backgroundColor: theme.textLight }]} />
              <View style={[tp.handContainer, { transform: [{ rotate: `${handAngle}deg` }] }]}>
                <View style={[tp.hand, { backgroundColor: theme.textLight }]} />
              </View>

              <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                {mode === 'hour'
                  ? [1,2,3,4,5,6,7,8,9,10,11,12].map(n => {
                      const { x, y } = getPos(n);
                      const active = n === hour;
                      return (
                        <View key={n} style={[tp.numNode, { left: x, top: y }, active && [tp.numNodeActive, { backgroundColor: theme.textLight }]]}>
                          <Text style={[tp.numText, { color: theme.text }, active && tp.numTextActive]}>{n}</Text>
                        </View>
                      );
                    })
                  : minuteMarks.map((m, idx) => {
                      const { x, y } = getPos(idx);
                      const active = m === minute;
                      return (
                        <View key={m} style={[tp.numNode, { left: x, top: y }, active && [tp.numNodeActive, { backgroundColor: theme.textLight }]]}>
                          <Text style={[tp.numText, { color: theme.text }, active && tp.numTextActive]}>
                            {String(m).padStart(2, '0')}
                          </Text>
                        </View>
                      );
                    })
                }
              </View>
            </View>
          </View>

          <View style={tp.actions}>
            <TouchableOpacity onPress={onClose} style={tp.btn}><Text style={[tp.btnText, { color: theme.textLight }]}>Cancel</Text></TouchableOpacity>
            <TouchableOpacity onPress={handleOk} style={tp.btn}><Text style={[tp.btnText, { color: theme.textLight }]}>Ok</Text></TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const tp = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center' },
  // 90% of a small phone, never wider than before on a big one (the 200 px clock face still fits inside)
  box: { backgroundColor: '#FFF', borderRadius: moderateScale(24), padding: moderateScale(24), width: '90%', maxWidth: moderateScale(320), ...SHADOWS.medium },
  title: { fontSize: moderateScale(12), fontWeight: '700', color: '#6B7280', letterSpacing: 1, marginBottom: moderateScale(20) },
  displayRow: { flexDirection: 'row', alignItems: 'center', marginBottom: moderateScale(30) },
  timeBox: { backgroundColor: '#F3F4F6', paddingVertical: moderateScale(12), paddingHorizontal: moderateScale(20), borderRadius: moderateScale(12) },
  timeBoxInactive: { backgroundColor: 'transparent' },
  timeNumber: { fontSize: moderateScale(36), fontWeight: '400', color: '#111827' },
  timeNumberInactive: { color: '#6B7280' },
  colon: { fontSize: moderateScale(36), marginHorizontal: moderateScale(8), color: '#111827' },
  ampmBox: { marginLeft: 'auto', borderWidth: 1, borderColor: '#E5E7EB', borderRadius: moderateScale(8), overflow: 'hidden', flexDirection: 'column' },
  ampmActive: { backgroundColor: '#F3F4F6', paddingVertical: moderateScale(10), paddingHorizontal: moderateScale(12) },
  ampmInactive: { backgroundColor: '#FFF', paddingVertical: moderateScale(10), paddingHorizontal: moderateScale(12) },
  ampmTextActive: { fontSize: moderateScale(13), fontWeight: '700', color: '#111827' },
  ampmTextInactive: { fontSize: moderateScale(13), fontWeight: '600', color: '#9CA3AF' },

  clockWrap: { alignItems: 'center', marginBottom: moderateScale(20) },
  clockFace: { width: 200, height: 200, borderRadius: 100, backgroundColor: '#F9FAFB', position: 'relative' },
  centerDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#6B7280', position: 'absolute', top: 96, left: 96, zIndex: 10 },
  handContainer: { position: 'absolute', width: 2, height: 200, left: 99, top: 0, alignItems: 'center' },
  hand: { width: 2, height: 75, backgroundColor: '#4B5563', marginTop: 25, borderRadius: 1 },
  numNode: { width: 30, height: 30, borderRadius: 15, justifyContent: 'center', alignItems: 'center', position: 'absolute' },
  numNodeActive: { backgroundColor: '#4B5563' },
  numText: { fontSize: moderateScale(14), color: '#111827' },
  numTextActive: { color: '#FFF' },

  actions: { flexDirection: 'row', alignItems: 'center', marginTop: moderateScale(10), justifyContent: 'flex-end', gap: moderateScale(8) },
  btn: { paddingHorizontal: moderateScale(16), paddingVertical: moderateScale(10) },
  btnText: { fontSize: moderateScale(14), fontWeight: '600', color: '#4B5563' },
});

// Reason Picker Modal
const ReasonPickerModal = ({ visible, value, onClose, onConfirm }) => {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
  <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
    <Pressable style={[rp.overlay, { backgroundColor: theme.sheetOverlay }]} onPress={onClose}>
      <View style={[rp.sheet, theme.sheetShadow, { backgroundColor: theme.card, paddingBottom: Math.max(moderateScale(24), insets.bottom + moderateScale(8)) }]}>
        <View style={[rp.handle, { backgroundColor: theme.border }]} />
        <ScrollView>
          {REASONS.map((r) => (
            <TouchableOpacity key={r} style={[rp.item, { borderBottomColor: theme.divider }]} onPress={() => { onConfirm(r); onClose(); }}>
              <Text style={[rp.itemText, { color: theme.textLight }, r === value && { color: theme.text, fontWeight: '600' }]}>{r}</Text>
              {r === value && <Check color={theme.text} size={20} />}
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>
    </Pressable>
  </Modal>
  );
};
const rp = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#FFF', borderTopLeftRadius: moderateScale(24), borderTopRightRadius: moderateScale(24), padding: moderateScale(24), maxHeight: 400 },
  handle: { width: moderateScale(40), height: 4, backgroundColor: '#E5E7EB', borderRadius: 2, alignSelf: 'center', marginBottom: moderateScale(20) },
  item: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: moderateScale(16), borderBottomWidth: 1, borderBottomColor: '#F9FAFB' },
  itemText: { fontSize: moderateScale(15), color: '#4B5563' },
  itemTextActive: { color: '#111827', fontWeight: '600' },
});

// ─── Main Screen ──────────────────────────────────────────────────────────────
const AttendanceRegScreen = ({ navigation, route }) => {
  // The screen runs to the bottom edge; this keeps the last button clear of the home bar / gesture line
  const bottomPad = useFooterPadding();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const user = route?.params?.user;
  // The employee's months (attendance cycle, joining date to last working date); days outside them show NA and
  // can't be regularised — services/WorkPeriod.js
  const period = useWorkPeriod(user);
  const months = period || calendarPeriod(user?.user_id, user?.joining_date);

  useEffect(() => {
    if (!user) {
       navigation.reset({ index: 0, routes: [{ name: 'Splash' }] });
    }
  }, [user, navigation]);

  const [tab, setTab] = useState(route?.params?.initialTab || 'LOG');
  const [selectedMonth, setSelectedMonth] = useState(new Date());
  // Opens on the current cycle month once the period is known; moves on when a new
  // cycle starts (an older month the employee chose stays); a month no longer in the list moves to the newest
  const newestMonth = useRef(null);
  useEffect(() => {
    if (!period?.months?.length) return;
    const toDate = (ym) => new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 1);
    const shown = monthKey(selectedMonth);
    const next = monthAfterPeriod(period, newestMonth.current, shown);
    newestMonth.current = currentPeriodMonth(period);
    if (next !== shown) setSelectedMonth(toDate(next));
  }, [period]); // eslint-disable-line react-hooks/exhaustive-deps

  const [attLogs, setAttLogs] = useState([]);
  const [regLogs, setRegLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [alertCfg, setAlertCfg] = useState(null);

  const showAlert = (type, title, message, buttons) => setAlertCfg({ type, title, message, buttons });
  // Regularisation not in the company's plan under plan control View only: the log and past requests only
  const viewOnly = usePlanViewOnly(user?.user_id, 'requests.regularization');
  const blockViewOnly = () => {
    if (!viewOnly) return false;
    showAlert('info', VIEW_ONLY_MESSAGE.title, VIEW_ONLY_MESSAGE.message);
    return true;
  };

  const [view, setView] = useState('MAIN');
  const [selectedDay, setSelectedDay] = useState(null);

  const [direction, setDirection] = useState('IN');
  const [reason, setReason] = useState(REASONS[0]);
  const [logTime, setLogTime] = useState('18:30:00');
  const [remarks, setRemarks] = useState('');
  const [processing, setProcessing] = useState(false);

  const [showTimePicker, setShowTimePicker] = useState(false);
  const [showReasonPicker, setShowReasonPicker] = useState(false);
  const [showMonthPickerMain, setShowMonthPickerMain] = useState(false);

  useEffect(() => {
    if (route?.params?.initialTab) {
      setTab(route.params.initialTab);
    }
  }, [route?.params?.initialTab]);

  // iPhone swipe-back: the form / success go back to the main list, as Android's back button below
  const swipeBack = useSwipeBackToMainView(view === 'FORM' || view === 'SUCCESS', () => setView('MAIN'), 'MAIN');
  useEffect(() => {
    const onBack = () => {
      // edited by Bindhu 18-12-2026: only while this is the page on screen (not under a page opened above it)
      if (!navigation.isFocused()) return false;
      if (view === 'FORM' || view === 'SUCCESS') { setView('MAIN'); return true; }
      return false;
    };
    const sub = BackHandler.addEventListener('hardwareBackPress', onBack);
    return () => sub.remove();
  }, [view, navigation]);

  const kept = useKeptList(); // the month on screen stays while it loads again (edited by Bindhu 21-12-2026)
  const onRefresh = async () => {
    setRefreshing(true);
    await fetchData();
    setRefreshing(false);
  };

  const fetchData = useCallback(async () => {
    if (!user) return;
    const mk = monthKey(selectedMonth);
    const load = kept.start(mk);
    setLoading(load.isNew);
    try {
      const [attResp, regResp] = await Promise.all([
        axios.post(API_ENDPOINTS.ATTENDANCE_LOGS, { user_id: user.user_id, month: mk }, { timeout: 10000 }).catch(() => null),
        axios.post(API_ENDPOINTS.REGULARISATION_LOGS, { user_id: user.user_id, month: mk }, { timeout: 10000 }).catch(() => null)
      ]);

      const getSafeArray = (resp) => {
        if (!resp || !resp.data) return [];
        if (Array.isArray(resp.data.data)) return resp.data.data;
        if (Array.isArray(resp.data)) return resp.data;
        return [];
      };

      if (!load.latest()) return;
      // No answer to one of them: what is on screen stays
      if (attResp || load.isNew) setAttLogs(getSafeArray(attResp));
      if (regResp || load.isNew) setRegLogs(getSafeArray(regResp));
      if (attResp && regResp) load.loaded();
      else if (load.isNew) load.failed();
    } catch (e) {
      console.log('Error', e);
      if (load.latest() && load.isNew) { setAttLogs([]); setRegLogs([]); load.failed(); }
    } finally {
      if (load.latest()) setLoading(false);
    }
  }, [user?.user_id, selectedMonth]);

  // On opening, on coming back and on another month (it was asked twice each time)

  useFocusEffect(
    useCallback(() => {
      refreshIfNewCycle(user);
      fetchData();
    }, [fetchData])
  );

  if (!user) return null;

  // The month picker: only the employee's months (joining to last working date), attendance-cycle based
  const pastMonthsInfo = monthOptions(months).map(({ value, label }) => {
    const d = new Date(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, 1);
    return { label, date: d, key: `${d.getFullYear()}-${d.getMonth()}` };
  });

  const normalizeDate = (d) => {
    if (!d) return null;
    const s = String(d).trim();
    // Already YYYY-MM-DD
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    // DD-MM-YYYY or DD/MM/YYYY
    const dmy = s.match(/^(\d{2})[\/\-](\d{2})[\/\-](\d{4})$/);
    if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
    // YYYY/MM/DD
    const ymd = s.match(/^(\d{4})\/(\d{2})\/(\d{2})$/);
    if (ymd) return `${ymd[1]}-${ymd[2]}-${ymd[3]}`;
    // Try JS Date as last resort
    const parsed = new Date(s);
    if (!isNaN(parsed)) return format(parsed, 'yyyy-MM-dd');
    return s;
  };

  // Server sends the month oldest-first; show latest date on top. YYYY-MM-DD compares correctly as a string.
  const sortedAttLogs = attLogs.slice().sort((a, b) => String(normalizeDate(b.date) || '').localeCompare(String(normalizeDate(a.date) || '')));

  const regMap = {};
  regLogs.forEach(r => {
    const raw = r.date || r.dates;
    const d = normalizeDate(raw);
    if (!d) return;
    if (!regMap[d]) regMap[d] = [];
    regMap[d].push(r);
  });

  const openRegForm = (attItem, dir) => {
    if (blockViewOnly()) return;
    if (outsidePeriod(attItem.date, months)) {
      showAlert('warning', 'Not Allowed', 'This date can\'t be regularised.');
      return;
    }
    setSelectedDay(attItem);
    setDirection(dir);
    setReason(REASONS[0]);
    // Auto-set the time string to either beginning or end of day based on direction
    setLogTime(dir === 'IN' ? '09:00:00' : '18:30:00');
    setRemarks('');
    setView('FORM');
  };

  const handleSubmit = async () => {
    if (blockViewOnly()) return;
    if (!reason) { showAlert('warning', 'Reason Required', 'Please select a reason to continue.'); return; }
    if (!logTime) { showAlert('warning', 'Time Required', 'Please enter the time.'); return; }
    if (!remarks.trim()) { showAlert('warning', 'Remarks Required', 'Please enter remarks.'); return; }
    setProcessing(true);
    try {
      const payload = {
        user_id: user.user_id,
        direction,
        dates: selectedDay.date,
        log_time: logTime,
        // edited by Bindhu 18-12-2026: the server keeps only the remarks (employee_regularaization.C3, varchar(100)),
        // so the chosen reason goes in front of them — "Other Branch Visit - Went to Kochi branch" — and the approver
        // (app + web) sees it, for every reason alike (user 2026-12-18). Longest: 19 + 3 + 50 = 72 characters.
        remarks: `${reason} - ${remarks.trim()}`,
      };
      const res = await axios.post(API_ENDPOINTS.REGULARISE, payload, { timeout: 10000 });
      if (res.data?.success === 1 || res.data?.success === true) {
        setView('SUCCESS');
        NotificationManager.forceCheck().catch(() => {});
        setTab('REGULARISED');
        fetchData();
      } else {
        showAlert('error', 'Cannot Submit', res.data?.message || 'Request failed.');
      }
    } catch (e) {
      showAlert('error', 'Error', e?.response?.data?.message || e.message || 'Submission failed');
    } finally {
      setProcessing(false);
    }
  };

  // ─── Views ────────────────────────────────────────────────────────
  // The request form and the success page slide in from the right like other pages (edited by Bindhu 15-12-2026)
  const page = (el) => <InnerPages pageKey={view} depth={view === 'MAIN' ? 0 : view === 'SUCCESS' ? 2 : 1} swipeBack={swipeBack}>{el}</InnerPages>;

  if (view === 'FORM') {
    const isSubmitActive = !!reason && !!logTime && !!remarks.trim();

    return page(
      <SafeAreaView style={[s.container, { backgroundColor: theme.bg }]} edges={['top', 'left', 'right']}>
        <View style={[s.headerBar, { backgroundColor: theme.bg }]}>
          <TouchableOpacity onPress={() => setView('MAIN')} style={s.backBtn}>
            <ChevronLeft color={theme.text} size={28} />
          </TouchableOpacity>
          <Text style={[s.headerTitle, { color: theme.text }]}>Regularise Attendance</Text>
          <View style={{ width: 44 }} />
        </View>

        <KeyboardSafeView
          behavior={KEYBOARD_AVOID_BEHAVIOR}
          keyboardVerticalOffset={moderateScale(60)}
          style={{ flex: 1 }}
        >
          <ScrollView contentContainerStyle={[s.formScroll, { paddingBottom: bottomPad }]} keyboardShouldPersistTaps="handled" keyboardDismissMode="none">
            <View style={[s.formWrap, { backgroundColor: theme.card }]}>
              <FloatingInput
                label="Reason *"
                value={reason}
                editable={false}
                onPress={() => setShowReasonPicker(true)}
                icon={<ChevronDown color={theme.textMuted} size={18} />}
              />

              <FloatingInput
                label="Enter Time *"
                value={formatPunchTime(logTime, false)}
                onPress={() => setShowTimePicker(true)}
                editable={false}
                icon={<ClockIcon />}
              />

              <FloatingInput
                label="Remarks *"
                value={remarks}
                onChangeText={setRemarks}
                multiline
                active={true}
                maxLength={50}
              />

              <TouchableOpacity
                style={[s.submitBtn, { backgroundColor: theme.cardSoft }, isSubmitActive && s.submitBtnActive]}
                onPress={handleSubmit}
                disabled={processing}
              >
                {processing ? <ActivityIndicator color="#FFF" /> : <Text style={[s.submitText, { color: theme.textMuted }, isSubmitActive && s.submitTextActive]}>SUBMIT REQUEST</Text>}
              </TouchableOpacity>
            </View>
          </ScrollView>
        </KeyboardSafeView>

        <AnalogTimePicker
          visible={showTimePicker}
          value={logTime}
          onClose={() => setShowTimePicker(false)}
          onConfirm={(t) => setLogTime(t)}
        />
        <ReasonPickerModal
          visible={showReasonPicker}
          value={reason}
          onClose={() => setShowReasonPicker(false)}
          onConfirm={(r) => setReason(r)}
        />
        <CustomAlert config={alertCfg} onClose={() => setAlertCfg(null)} />
      </SafeAreaView>
    );
  }

  if (view === 'SUCCESS') {
    return page(
      <SafeAreaView style={[s.container, { backgroundColor: theme.bg }]} edges={['top', 'left', 'right']}>
        <View style={[s.successBox, { backgroundColor: theme.bg }]}>
          <View style={[s.successAura, { backgroundColor: theme.isDark ? '#14532D' : '#F0FDF4' }]}>
            <View style={[s.successCircleInner, { backgroundColor: theme.card }]}>
               <Check color="#10B981" size={48} strokeWidth={3} />
            </View>
          </View>
          <Text style={[s.successTitle, { color: theme.text }]}>Request Sent Successfully!</Text>
          <Text style={[s.successDesc, { color: theme.textLight }]}>Your Regularisation request has been sent successfully, We will get back to you shortly!</Text>

          <TouchableOpacity style={[s.homeBtn, { backgroundColor: theme.card, borderColor: theme.border }]} onPress={() => setView('MAIN')} activeOpacity={0.7}>
            <Text style={[s.homeBtnText, { color: theme.text }]}>Go Back Home</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return page(
    <SafeAreaView style={[s.container, { backgroundColor: theme.bg }]} edges={['top', 'left', 'right']}>
      <View style={[s.headerBar, { backgroundColor: theme.bg }]}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={s.backBtn}>
          <ChevronLeft color={theme.text} size={28} />
        </TouchableOpacity>
        <Text style={[s.headerTitle, { color: theme.text }]}>Attendance</Text>
        <View style={{ width: 44 }} />
      </View>
      <ViewOnlyBar visible={viewOnly} />

      <View style={[s.tabBox, { backgroundColor: theme.bg, borderBottomColor: theme.divider }]}>
        <View style={s.tabsWrap}>
          <TouchableOpacity style={s.tabItem} onPress={() => setTab('LOG')}>
            <Text style={[s.tabLabel, { color: theme.textMuted }, tab === 'LOG' && s.tabLabelActive, tab === 'LOG' && theme.isDark && { color: theme.primaryDeep }]}>Log</Text>
            {tab === 'LOG' && <View style={[s.tabLine, theme.isDark && { backgroundColor: theme.primaryDeep }]} />}
          </TouchableOpacity>

          <TouchableOpacity style={s.tabItem} onPress={() => setTab('REGULARISED')}>
            <Text style={[s.tabLabel, { color: theme.textMuted }, tab === 'REGULARISED' && s.tabLabelActive, tab === 'REGULARISED' && theme.isDark && { color: theme.primaryDeep }]}>Regularised</Text>
            {tab === 'REGULARISED' && <View style={[s.tabLine, theme.isDark && { backgroundColor: theme.primaryDeep }]} />}
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={[s.monthDropdown, { backgroundColor: theme.cardSoft }]}
          activeOpacity={0.7}
          onPress={() => setShowMonthPickerMain(true)}
        >
          <Text style={[s.monthText, { color: theme.text }]}>{fmtMonth(selectedMonth)}</Text>
          <ChevronDown color={theme.primary} size={16} style={{ marginLeft: 4 }} />
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator size="large" color={iconColor(COLORS.primaryDeep, theme)} /></View>
      ) : (
        <ScrollView contentContainerStyle={[s.listScroll, { paddingBottom: bottomPad }]} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#4F46E5']} tintColor={'#4F46E5'} />}>
          {tab === 'LOG' && sortedAttLogs.map((item, i) => (
            <LogCard key={item.date || i} item={item} isRegularisedTab={false} regsForDate={regMap[item.date] || []} onRegularise={openRegForm} preJoin={outsidePeriod(item.date, months)} />
          ))}
          {tab === 'REGULARISED' && regLogs.length === 0 ? (
             <View style={{ padding: 40, alignItems: 'center' }}><Text style={{ color: theme.textMuted }}>No regularised logs found.</Text></View>
          ) : (
             tab === 'REGULARISED' && sortedAttLogs.filter(a => (regMap[a.date] || []).length > 0).map((item, i) => (
               <LogCard key={`reg-${i}`} item={item} isRegularisedTab={true} regsForDate={regMap[item.date] || []} onRegularise={openRegForm} preJoin={outsidePeriod(item.date, months)} />
             ))
          )}
        </ScrollView>
      )}

      {/* ── Month Picker Modal for Regularisation Screen ── */}
      <Modal visible={showMonthPickerMain} transparent animationType="slide" onRequestClose={() => setShowMonthPickerMain(false)} statusBarTranslucent>
        <Pressable style={[s.modalOverlay, { backgroundColor: theme.sheetOverlay }]} onPress={() => setShowMonthPickerMain(false)}>
          <View style={[s.modalSheet, theme.sheetShadow, { backgroundColor: theme.card, paddingBottom: Math.max(moderateScale(24), insets.bottom + moderateScale(8)) }]}>
            <View style={[s.modalHandle, { backgroundColor: theme.border }]} />
            <Text style={[s.modalTitle, { color: theme.text }]}>Select Month</Text>
            <ScrollView showsVerticalScrollIndicator={false}>
              {pastMonthsInfo.map((m) => {
                const isActive = m.key === `${selectedMonth.getFullYear()}-${selectedMonth.getMonth()}`;
                return (
                  <TouchableOpacity
                    key={m.key}
                    style={[s.monthItem, { borderBottomColor: theme.divider }]}
                    onPress={() => {
                      setSelectedMonth(m.date);
                      setShowMonthPickerMain(false);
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
  container: { flex: 1, backgroundColor: '#F9FAFB' },
  headerBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: moderateScale(60), paddingHorizontal: moderateScale(8), backgroundColor: '#FFF' },
  backBtn: { width: moderateScale(44), height: moderateScale(44), justifyContent: 'center', alignItems: 'center' },
  headerTitle: { fontSize: moderateScale(18), fontWeight: '800', color: '#111827' },

  tabBox: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', paddingHorizontal: moderateScale(20), backgroundColor: '#FFF', borderBottomWidth: 1, borderBottomColor: '#F3F4F6' },
  tabsWrap: { flexDirection: 'row' },
  tabItem: { paddingVertical: moderateScale(14), marginRight: moderateScale(24), position: 'relative' },
  tabLabel: { fontSize: moderateScale(14), fontWeight: '500', color: '#9CA3AF' },
  tabLabelActive: { color: COLORS.primaryDeep, fontWeight: '700' },
  tabLine: { position: 'absolute', bottom: -1, left: 0, right: 0, height: 3, backgroundColor: COLORS.primaryDeep, borderTopLeftRadius: 3, borderTopRightRadius: 3 },
  monthDropdown: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#F3F4F6', paddingHorizontal: moderateScale(12), paddingVertical: moderateScale(8), borderRadius: moderateScale(12), marginBottom: moderateScale(10), alignSelf: 'center' },
  monthText: { fontSize: moderateScale(13), fontWeight: '700', color: '#111827' },

  listScroll: { padding: moderateScale(16), paddingBottom: moderateScale(32) },

  formScroll: { padding: moderateScale(20), paddingBottom: moderateScale(32) },
  formWrap: { backgroundColor: '#FFF', borderRadius: moderateScale(24), padding: moderateScale(24), paddingBottom: moderateScale(24), ...SHADOWS.light },
  submitBtn: { backgroundColor: '#F3F4F6', paddingVertical: moderateScale(16), borderRadius: moderateScale(50), alignItems: 'center', marginTop: moderateScale(8) },
  submitBtnActive: { backgroundColor: COLORS.primaryDeep },
  submitText: { color: '#9CA3AF', fontSize: moderateScale(14), fontWeight: '700', letterSpacing: 0.5 },
  submitTextActive: { color: '#FFF' },

  successBox: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: moderateScale(30), backgroundColor: '#FFF' },
  successAura: { width: moderateScale(180), height: moderateScale(180), borderRadius: moderateScale(90), backgroundColor: '#F0FDF4', justifyContent: 'center', alignItems: 'center', marginBottom: moderateScale(24) },
  successCircleInner: { width: moderateScale(90), height: moderateScale(90), borderRadius: moderateScale(45), borderWidth: 6, borderColor: '#10B981', backgroundColor: '#FFF', justifyContent: 'center', alignItems: 'center' },
  successTitle: { fontSize: moderateScale(20), fontWeight: '800', color: '#111827', marginBottom: moderateScale(12) },
  successDesc: { fontSize: moderateScale(13), color: '#6B7280', textAlign: 'center', lineHeight: 20, marginBottom: moderateScale(40), paddingHorizontal: moderateScale(10) },
  homeBtn: { width: '100%', paddingVertical: moderateScale(16), borderRadius: moderateScale(50), borderWidth: 1, borderColor: '#E5E7EB', alignItems: 'center', backgroundColor: '#FFF' },
  homeBtnText: { fontSize: moderateScale(15), fontWeight: '700', color: '#111827' },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  modalSheet: { backgroundColor: '#FFF', borderTopLeftRadius: moderateScale(24), borderTopRightRadius: moderateScale(24), padding: moderateScale(24), maxHeight: Dimensions.get('window').height * 0.5 },
  modalHandle: { width: moderateScale(40), height: 4, backgroundColor: '#E5E7EB', borderRadius: 2, alignSelf: 'center', marginBottom: moderateScale(20) },
  modalTitle: { fontSize: moderateScale(16), fontWeight: '800', color: '#111827', marginBottom: moderateScale(16), textAlign: 'center' },
  monthItem: { paddingVertical: moderateScale(16), borderBottomWidth: 1, borderBottomColor: '#F9FAFB', alignItems: 'center' },
  monthItemText: { fontSize: moderateScale(15), color: '#4B5563', fontWeight: '500' },
  monthItemTextActive: { color: COLORS.primaryDeep, fontWeight: '800' },
});

export default AttendanceRegScreen;

