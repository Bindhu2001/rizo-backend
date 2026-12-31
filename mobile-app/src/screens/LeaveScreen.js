import React, { useState, useCallback, useEffect } from 'react';
import {
  View, StyleSheet, TouchableOpacity,
  ActivityIndicator, Dimensions, Platform, RefreshControl, BackHandler
} from 'react-native';
import { duringSheet } from '../services/SystemSheet';
import Modal from '../components/AppModal'; // closes by itself at sign-out
import { Text, TextInput, badgeBg, iconColor, darkOnLight } from '../components/AppText';
import CustomAlert from '../components/CustomAlert';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ChevronLeft, Calendar as CalendarIcon, ChevronDown,
  ChevronRight, CheckCircle, Clock, Paperclip, X, FileText
} from 'lucide-react-native';
import { COLORS, SHADOWS , moderateScale, KEYBOARD_AVOID_BEHAVIOR } from '../components/Theme';
import KeyboardSafeView from '../components/KeyboardSafeView';
import ScrollView from '../components/KeyboardAwareScrollView'; // scrolls the focused field above the keyboard
import KeyboardDoneBar, { doneBarId, useKeyboardVisible, useFooterPadding } from '../components/KeyboardDoneBar';
import { useTheme } from '../components/ThemeContext';
import axios from 'axios';
import { useFocusEffect } from '@react-navigation/native';
import * as DocumentPicker from 'expo-document-picker';
import AttachmentSourceSheet from '../components/AttachmentSourceSheet';
import FileThumbnail from '../components/FileThumbnail';
import { useAttachmentOpener } from '../components/ImagePreview';
import { pickPhotoAttachment, takePhotoAttachment, MAX_ATTACHMENT_BYTES } from '../services/AttachmentPicker';

// ─── Constants ────────────────────────────────────────────────────────────────
import { useKeptList } from '../services/KeptList';
import { API_ENDPOINTS, IMAGE_ROOT, revampFileUrl } from '../constants/Config';
import { LeaveApprovalsApi } from '../services/RevampApi';
import { FilterBar, ALL, valueFilterOptions, monthOf, rangeInMonth, fmtMonth } from '../components/EssUi';
import { usePlanViewOnly, ViewOnlyBar } from '../components/PlanViewOnly';
import { useSwipeBackToMainView } from '../components/useSwipeBack';
import InnerPages from '../components/InnerPages';
import { VIEW_ONLY_MESSAGE } from '../services/MenuAccess';
import { useWorkPeriod, dateLimits } from '../services/WorkPeriod';
import { dmy } from '../services/DateText'; // dates as dd-mm-yyyy (edited by Bindhu 19-12-2026)

// Uploaded attachments are stored under a company-code folder derived the
// same way the backend does: the alphabetic prefix of the login user_id
// (e.g. "GLET101865" -> "glet"), lowercased.
const companyFolder = (userId) => (String(userId || '').match(/^([A-Za-z]+)/)?.[1] || '').toLowerCase();

const STATUS_COLORS = {
  Approved: { bg: '#DCFCE7', text: '#16A34A', side: '#16A34A' },
  Applied: { bg: '#DBEAFE', text: '#1D4ED8', side: '#1D4ED8' },
  Rejected: { bg: '#FEE2E2', text: '#DC2626', side: '#DC2626' },
  Authorised: { bg: '#F3F0FF', text: COLORS.primaryDeep, side: COLORS.primaryDeep },
  Cancelled: { bg: '#FEF3C7', text: '#D97706', side: '#D97706' },
};

// "07-11-2026 by Name" from rejected_date ('YYYY-MM-DD HH:MM:SS') / rejected_by_name
const formatRejected = (item) => {
  const [y, m, d] = String(item.rejected_date).slice(0, 10).split('-');
  return `${d}-${m}-${y}${item.rejected_by_name?.trim() ? ` by ${item.rejected_by_name.trim()}` : ''}`;
};

// Formats "YYYY-MM-DD" + half (1=Forenoon, 2=Afternoon) as "DD-MM-YYYY(FH)"/"(SH)"
const formatLeaveDate = (dateStr, half) => {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const [y, m, d] = parts;
  const ddmmyyyy = `${d}-${m}-${y}`;
  const h = parseInt(half, 10);
  const tag = h === 1 ? '(FH)' : h === 2 ? '(SH)' : '';
  return `${ddmmyyyy}${tag}`;
};

const statusColor = (s) => {
  const norm = (s || '').trim().toLowerCase();
  if (norm === 'approved' || norm === 'a') return STATUS_COLORS.Approved;
  if (norm === 'applied' || norm === 'pending' || norm === 'p') return STATUS_COLORS.Applied;
  if (norm === 'rejected' || norm === 'r' || norm === 'cancelledbyadmin') return STATUS_COLORS.Rejected;
  if (norm === 'authorised' || norm === 'authorized') return STATUS_COLORS.Authorised;
  if (norm === 'cancelled' || norm === 'canceled') return STATUS_COLORS.Cancelled;
  // A cancellation confirmed through the website's rules (the new-server approval screen) ends on these
  if (norm === 'cancellation authorized' || norm === 'cancellation approved') return STATUS_COLORS.Cancelled;
  return { bg: '#F3F4F6', text: '#6B7280', side: '#9CA3AF' };
};

const statusLabel = (s) => {
  const norm = (s || '').trim().toLowerCase();
  if (norm === 'approved') return 'Approved';
  if (norm === 'applied' || norm === 'pending') return 'Applied';
  if (norm === 'rejected') return 'Rejected';
  if (norm === 'cancelledbyadmin') return 'Rejected by Admin';
  if (norm === 'authorised' || norm === 'authorized') return 'Authorised';
  if (norm === 'cancelled' || norm === 'canceled') return 'Cancelled';
  if (norm === 'cancellationofauthorized') return 'Cancel Requested';
  if (norm === 'cancellationofapproved') return 'Cancel Requested';
  if (norm === 'cancellation authorized' || norm === 'cancellation approved') return 'Cancelled';
  return s || '';
};

// The website's rule (web employee login, Leave request > Cancel Leave): Applied, Authorised or Approved leave can be
// cancelled. Applied is cancelled at once; an authorised / approved one becomes a cancellation request for whoever
// signed it off — the authoriser while only authorised, the approver once approved (PHP leave_cancel).
const isAppliedStatus = (norm) => norm === 'applied' || norm === 'pending' || norm === 'p';
const isAuthorisedStatus = (norm) => norm === 'authorized' || norm === 'authorised';
const isCancellableStatus = (norm) => isAppliedStatus(norm) || isAuthorisedStatus(norm) || norm === 'approved';
// Who reviews the cancellation of an authorised / approved leave; null = Applied (no review)
const cancelReviewer = (item) => {
  const norm = (item.leave_status || '').trim().toLowerCase();
  if (norm === 'approved') return { step: 'approved', name: (item.approved_by_person || '').trim() || 'your approver' };
  if (isAuthorisedStatus(norm)) return { step: 'authorised', name: (item.authorized_by_person || '').trim() || 'your authoriser' };
  return null;
};

// ─── Helpers ──────────────────────────────────────────────────────────────────
const LeaveHeader = ({ title, onBack, theme }) => (
  <View style={[h.header, theme && { backgroundColor: theme.bg }]}>
    <TouchableOpacity onPress={onBack} style={h.back}>
      <ChevronLeft color={theme ? theme.text : COLORS.text} size={26} />
    </TouchableOpacity>
    <Text style={[h.title, theme && { color: theme.text }]}>{title}</Text>
    <View style={{ width: 44 }} />
  </View>
);
const h = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: moderateScale(8), height: moderateScale(56), backgroundColor: '#FFF' },
  back: { width: moderateScale(44), height: moderateScale(44), justifyContent: 'center', alignItems: 'center' },
  title: { fontSize: moderateScale(18), fontWeight: '800', color: COLORS.text },
});

// The leave reason's length, the same on the website (rizo-revamp lib/leaveReason.ts) — edited by Bindhu 21-12-2026
const REASON_MAX = 200;

// ─── History Card ─────────────────────────────────────────────────────────────
const HistoryCard = ({ item, onCancel, cancelling, userId, onFileError }) => {
  const theme = useTheme();
  const [expanded, setExpanded] = useState(false);
  const sc = statusColor(item.leave_status);
  const norm = (item.leave_status || '').trim().toLowerCase();
  // Attendance verified for the leave's month (PHP leave_history attendance_verified): no Cancel, the website's note.
  // An older server sends no flag — the button shows and the server refuses with the same words.
  const attendanceLocked = isCancellableStatus(norm) && Number(item.attendance_verified) === 1;
  const canCancel = isCancellableStatus(norm) && !attendanceLocked;
  const fileName = (item.file_name || '').split(',')[0].trim();

  // A photo and a PDF both open in the app (components/ImagePreview.js)
  // edited by Bindhu 21-12-2026: fileBusy = the file is downloading (spinner on the button); a file that can't be opened
  // is said, both as on My Expense
  const { open: openFile, viewer, busy: fileBusy } = useAttachmentOpener(onFileError);
  const openAttachment = () => {
    // A document uploaded on the website (/uploads/...: by HR or on the web login) is on the new server behind its
    // login: saved with the app's token, then shown in the app (edited by Bindhu 18-12-2026)
    if (fileName.startsWith('/uploads/') && item.leave_id) {
      const ext = ((fileName.split('?')[0].match(/\.([A-Za-z0-9]+)$/) || [])[1] || '').toLowerCase();
      const label = decodeURIComponent(fileName.split('/').pop() || 'Document');
      openFile(revampFileUrl(fileName), label, () => LeaveApprovalsApi.document(item.leave_id, 0, `leave_${item.leave_id}_0${ext ? `.${ext}` : ''}`));
      return;
    }
    openFile(`${IMAGE_ROOT}/leaveupload/${companyFolder(userId)}/${fileName}`, fileName);
  };

  return (
    <View style={[hc.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
      {/* Coloured Sidebar */}
      <View style={[hc.sideBar, { backgroundColor: sc.side }]}>
        <Text style={hc.sideText}>{statusLabel(item.leave_status).toUpperCase()}</Text>
      </View>

      <View style={hc.body}>
        {/* ── Collapsed Row — only this toggles expand/collapse ── */}
        <TouchableOpacity onPress={() => setExpanded(e => !e)} activeOpacity={0.85} style={hc.topRow}>
          <View style={{ flex: 1 }}>
            <Text style={[hc.leaveName, { color: theme.text }]}>{item.leave_name?.trim()}</Text>
            <Text style={[hc.dateText, { color: theme.textLight }]}>{formatLeaveDate(item.from_date, item.fromhalf)} - {formatLeaveDate(item.to_date, item.tohalf)}</Text>
            {item.approved_by_person
              ? <Text style={[hc.approverText, { color: theme.textMuted }]}>Approved By : {item.approved_by_person?.trim()}</Text>
              : null}
          </View>
          <View style={hc.daysBadge}>
            <Text style={[hc.daysNum, { color: theme.primaryDeep }]}>{item.leave_count}</Text>
            <Text style={[hc.daysLabel, { color: theme.textMuted }]}>Days</Text>
          </View>
        </TouchableOpacity>

        {/* ── Expanded Detail ── */}
        {expanded && (
          <View style={hc.expandedBox}>
            <View style={[hc.divider, { backgroundColor: theme.divider }]} />

            {/* Row 1: Leave Date */}
            <View style={hc.detailRow}>
              <View style={{ flex: 1 }}>
                <Text style={[hc.detailLabel, { color: theme.textMuted }]}>Leave Date</Text>
                <View style={hc.dateRangeRow}>
                  <Text style={[hc.detailValue, { color: theme.text }]}>{formatLeaveDate(item.from_date, item.fromhalf)}</Text>
                  <Text style={[hc.detailValue, { color: theme.text }, hc.dateRangeGap]}>- {formatLeaveDate(item.to_date, item.tohalf)}</Text>
                </View>
              </View>
            </View>

            {/* Row 2: Authorised By + Approved By, each with its own remark */}
            <View style={hc.detailRow}>
              {item.authorized_by_person ? (
                <View style={{ flex: 1 }}>
                  <Text style={[hc.detailLabel, { color: theme.textMuted }]}>Authorised By</Text>
                  <Text style={[hc.detailValue, { color: theme.text }]}>{item.authorized_by_person?.trim()}</Text>
                  {item.authorized_remarks?.trim() ? (
                    <Text style={[hc.remarkText, { color: theme.textMuted }]}>{item.authorized_remarks.trim()}</Text>
                  ) : null}
                </View>
              ) : null}
              {item.approved_by_person ? (
                <View style={{ flex: 1 }}>
                  <Text style={[hc.detailLabel, { color: theme.textMuted }]}>Approved By</Text>
                  <Text style={[hc.detailValue, { color: theme.text }]}>{item.approved_by_person?.trim()}</Text>
                  {item.approved_remarks?.trim() ? (
                    <Text style={[hc.remarkText, { color: theme.textMuted }]}>{item.approved_remarks.trim()}</Text>
                  ) : null}
                </View>
              ) : null}
            </View>

            {/* Who rejected and when (stored since 2026-11-07; older rejections have no date) */}
            {item.leave_status === 'Rejected' && item.rejected_date ? (
              <View style={hc.metaRow}>
                <Text style={[hc.metaLabel, { color: theme.textLight }]}>Rejected :</Text>
                <Text style={[hc.metaValue, { color: '#DC2626' }]}> {formatRejected(item)}</Text>
              </View>
            ) : null}

            {/* Leave Days */}
            <View style={hc.metaRow}>
              <Text style={[hc.metaLabel, { color: theme.textLight }]}>Leave Days :</Text>
              <Text style={[hc.metaValue, { color: theme.text }]}> {item.leave_count} Days</Text>
            </View>

            {/* Status Tag */}
            <View style={[hc.statusTag, { backgroundColor: badgeBg(sc.text, sc.bg, theme) }]}>
              <Text onPurple style={[hc.statusTagText, { color: sc.text }]}>{statusLabel(item.leave_status)}</Text>
            </View>

            {/* Attachment */}
            {!!fileName && (
              <TouchableOpacity
                style={[hc.fileChip, { backgroundColor: theme.cardSoft, borderColor: theme.border }]}
                onPress={openAttachment}
                disabled={fileBusy}
                activeOpacity={0.7}
              >
                {fileBusy
                  ? <ActivityIndicator size="small" color="#DC2626" style={{ marginRight: 6 }} />
                  : <FileText color="#DC2626" size={14} style={{ marginRight: 6 }} />}
                <Text style={[hc.fileChipText, { color: theme.textLight }]}>View Attachment</Text>
              </TouchableOpacity>
            )}
            {!!fileName && viewer}

            {attendanceLocked && (
              <View style={[hc.lockNote, { backgroundColor: badgeBg('#DC2626', '#FEF2F2', theme), borderColor: theme.isDark ? '#DC262655' : '#DC262633' }]}>
                <Text onTint style={hc.lockNoteText}>Leave cannot be cancelled, Attendance Verified for this Month</Text>
              </View>
            )}

            {/* Cancel Button — Applied / Authorised / Approved, as on the website */}
            {canCancel && (
              <TouchableOpacity
                style={[hc.cancelBtn, cancelling && { opacity: 0.6 }]}
                onPress={() => onCancel?.(item)}
                disabled={cancelling}
                activeOpacity={0.75}
              >
                {cancelling
                  ? <ActivityIndicator size="small" color="#DC2626" />
                  : <Text onTint style={hc.cancelBtnText}>Cancel Leave</Text>}
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>
    </View>
  );
};

const hc = StyleSheet.create({
  card: {
    flexDirection: 'row', backgroundColor: '#FFF', borderRadius: moderateScale(16),
    marginBottom: moderateScale(12), overflow: 'hidden', ...SHADOWS.light,
    borderWidth: 1, borderColor: '#F3F4F6',
  },
  sideBar: { width: moderateScale(36), justifyContent: 'center', alignItems: 'center' },
  sideText: {
    color: '#FFF', fontSize: moderateScale(8), fontWeight: '900', letterSpacing: 1,
    transform: [{ rotate: '-90deg' }], width: moderateScale(80), textAlign: 'center',
  },
  body: { flex: 1, padding: moderateScale(14) },
  topRow: { flexDirection: 'row', alignItems: 'flex-start' },
  leaveName: { fontSize: moderateScale(14), fontWeight: '800', color: '#111827', marginBottom: 3 },
  dateText: { fontSize: moderateScale(12), color: '#6B7280', marginBottom: 3 },
  approverText: { fontSize: moderateScale(11), color: '#9CA3AF', fontWeight: '500' },
  daysBadge: { alignItems: 'flex-end', marginLeft: moderateScale(8), justifyContent: 'center' },
  daysNum: { fontSize: moderateScale(28), fontWeight: '900', color: COLORS.primaryDeep, lineHeight: 30 },
  daysLabel: { fontSize: moderateScale(10), color: '#9CA3AF', fontWeight: '700', textAlign: 'right' },
  // Expanded
  expandedBox: { marginTop: moderateScale(14) },
  divider: { height: 1, backgroundColor: '#F3F4F6', marginBottom: moderateScale(14) },
  detailRow: { flexDirection: 'row', marginBottom: moderateScale(14) },
  detailLabel: { fontSize: moderateScale(10), color: '#9CA3AF', fontWeight: '600', marginBottom: 4, textTransform: 'uppercase', letterSpacing: 0.5 },
  detailValue: { fontSize: moderateScale(13), fontWeight: '700', color: '#111827' },
  dateRangeRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  dateRangeGap: { marginLeft: moderateScale(14) },
  remarkText: { fontSize: moderateScale(11), fontStyle: 'italic', marginTop: 2, color: '#9CA3AF' },
  metaRow: { flexDirection: 'row', alignItems: 'center', marginBottom: moderateScale(14) },
  metaLabel: { fontSize: moderateScale(12), color: '#6B7280', fontWeight: '600' },
  metaValue: { fontSize: moderateScale(13), color: '#111827', fontWeight: '700', flexShrink: 1 },
  statusTag: { alignSelf: 'flex-start', paddingHorizontal: moderateScale(12), paddingVertical: 5, borderRadius: moderateScale(20) },
  statusTagText: { fontSize: moderateScale(11), fontWeight: '800', letterSpacing: 0.5 },
  fileChip: {
    flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', marginTop: moderateScale(12),
    borderWidth: 1, borderRadius: moderateScale(10), paddingHorizontal: moderateScale(12), paddingVertical: moderateScale(8),
  },
  fileChipText: { fontSize: moderateScale(12), fontWeight: '700' },
  cancelBtn: {
    marginTop: moderateScale(12), borderWidth: 1.5, borderColor: '#DC2626', borderRadius: moderateScale(10),
    paddingVertical: moderateScale(10), alignItems: 'center', justifyContent: 'center',
  },
  cancelBtnText: { fontSize: moderateScale(13), fontWeight: '800', color: '#DC2626', letterSpacing: 0.5 },
  lockNote: {
    marginTop: moderateScale(12), borderWidth: 1, borderRadius: moderateScale(10),
    paddingHorizontal: moderateScale(12), paddingVertical: moderateScale(9),
  },
  lockNoteText: { fontSize: moderateScale(12), fontWeight: '700', color: '#DC2626' },
});

// ─── File Thumbnail ───────────────────────────────────────────────────────────
// The attached-file thumbnail (photo preview, tap for full size): components/FileThumbnail.js

// ─── Calendar Modal ──────────────────────────────────────────────────────────
// Today on the phone's own calendar, as 'YYYY-MM-DD' (not toISOString, which is UTC)
const localToday = () => {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
};

// minDate / maxDate: the employee's joining and last working dates (services/WorkPeriod.js dateLimits)
const CalendarModal = ({ visible, selectedDate, onClose, onConfirm, minDate, maxDate }) => {
  const theme = useTheme();
  const [currentMonth, setCurrentMonth] = useState(selectedDate ? new Date(selectedDate) : new Date());

  const daysInMonth = new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 0).getDate();
  const firstDayIndex = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 1).getDay();

  const days = [];
  for (let i = 0; i < firstDayIndex; i++) days.push(null);
  for (let i = 1; i <= daysInMonth; i++) days.push(i);

  const minYM = minDate ? minDate.slice(0, 7) : null;
  const curYM = `${currentMonth.getFullYear()}-${String(currentMonth.getMonth() + 1).padStart(2, '0')}`;
  const atMinMonth = !!minYM && curYM <= minYM;
  const maxYM = maxDate ? maxDate.slice(0, 7) : null;
  const atMaxMonth = !!maxYM && curYM >= maxYM;

  const prevMonth = () => { if (!atMinMonth) setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1)); };
  const nextMonth = () => { if (!atMaxMonth) setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1)); };

  const handleSelect = (d) => {
    const yyyy = currentMonth.getFullYear();
    const mm = String(currentMonth.getMonth() + 1).padStart(2, '0');
    const dd = String(d).padStart(2, '0');
    onConfirm(`${yyyy}-${mm}-${dd}`);
  };

  const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <TouchableOpacity style={[cal.overlay, { backgroundColor: theme.modalOverlay }]} activeOpacity={1} onPress={onClose}>
        <View style={[cal.box, { backgroundColor: theme.card }]}>
          <View style={cal.header}>
            <TouchableOpacity onPress={prevMonth} style={[cal.arrowBtn, atMinMonth && { opacity: 0.25 }]} disabled={atMinMonth}><ChevronLeft color={theme.text} size={24} /></TouchableOpacity>
            <Text style={[cal.headerTitle, { color: theme.text }]}>{monthNames[currentMonth.getMonth()]} {currentMonth.getFullYear()}</Text>
            <TouchableOpacity onPress={nextMonth} style={[cal.arrowBtn, atMaxMonth && { opacity: 0.25 }]} disabled={atMaxMonth}><ChevronRight color={theme.text} size={24} /></TouchableOpacity>
          </View>
          <View style={[cal.daysHeader, { borderBottomColor: theme.divider }]}>
            {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(x => <Text key={x} style={[cal.dhText, { color: theme.textLight }]}>{x}</Text>)}
          </View>
          <View style={cal.grid}>
            {days.map((d, i) => {
              const dateStr = d ? `${currentMonth.getFullYear()}-${String(currentMonth.getMonth() + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null;
              const isSelected = dateStr === selectedDate;
              // Today: a ring (the picked date keeps the filled circle)
              const isToday = !!d && !isSelected && dateStr === localToday();
              const todayColor = theme.isDark ? '#A78BFA' : COLORS.primaryDeep;
              const isDisabled = !d || (minDate && dateStr < minDate) || (maxDate && dateStr > maxDate);
              return (
                <TouchableOpacity
                  key={i}
                  style={cal.cell}
                  onPress={() => !isDisabled && handleSelect(d)}
                  disabled={isDisabled}
                >
                  <View style={[cal.dayCircle, isSelected && cal.dayCircleSelected, isToday && { borderColor: todayColor }]}>
                    <Text maxFontSizeMultiplier={1.15} style={[cal.cellText, { color: theme.text }, isToday && { color: todayColor, fontWeight: '800' }, isSelected && cal.cellTextSelected, isDisabled && d && { opacity: 0.25 }]}>{d || ''}</Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </TouchableOpacity>
    </Modal>
  );
};
const cal = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: moderateScale(24) },
  box: { backgroundColor: '#FFF', borderRadius: moderateScale(24), padding: moderateScale(20), ...SHADOWS.medium },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: moderateScale(20) },
  headerTitle: { fontSize: moderateScale(16), fontWeight: '800', color: '#111827' },
  arrowBtn: { padding: 4 },
  daysHeader: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#F3F4F6', paddingBottom: moderateScale(10), marginBottom: moderateScale(10) },
  dhText: { flex: 1, textAlign: 'center', fontSize: moderateScale(13), fontWeight: '700', color: '#6B7280' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  // Fixed height (Android doesn't keep aspectRatio cells square in a wrapping row) and a fixed circle per day
  cell: { width: '14.28%', height: moderateScale(44), justifyContent: 'center', alignItems: 'center' },
  dayCircle: { width: moderateScale(36), height: moderateScale(36), borderRadius: moderateScale(18), borderWidth: 1.5, borderColor: 'transparent', justifyContent: 'center', alignItems: 'center' },
  dayCircleSelected: { backgroundColor: COLORS.primaryDeep, borderColor: COLORS.primaryDeep },
  cellText: { fontSize: moderateScale(14), color: '#111827', fontWeight: '500', textAlign: 'center', includeFontPadding: false, textAlignVertical: 'center' },
  cellTextSelected: { color: '#FFF', fontWeight: '800' }
});

// ─── Half Picker Modal ───────────────────────────────────────────────────────
const SelectionModal = ({ visible, options, selectedValue, onClose, onSelect, title }) => {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
  <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
    <TouchableOpacity style={[sm.overlay, { backgroundColor: theme.sheetOverlay }]} activeOpacity={1} onPress={onClose}>
      <View style={[sm.sheet, theme.sheetShadow, { backgroundColor: theme.card, paddingBottom: Math.max(moderateScale(24), insets.bottom + moderateScale(8)) }]}>
        <View style={[sm.handle, { backgroundColor: theme.border }]} />
        {title && <Text style={[sm.title, { color: theme.text }]}>{title}</Text>}
        {/* Scrolls when the list is longer than the sheet (e.g. many Comp Off available dates) */}
        <ScrollView style={{ flexGrow: 0 }} showsVerticalScrollIndicator={options.length > 5}>
        {options.map((opt, idx) => {
          const isObj = opt && typeof opt === 'object';
          const itemKey = isObj ? String(opt.id ?? idx) : String(opt);
          const label = isObj ? opt.name : opt;
          const isSelected = isObj ? (selectedValue != null && selectedValue === opt.id) : opt === selectedValue;
          return (
            <TouchableOpacity key={itemKey} style={[sm.item, { borderBottomColor: theme.divider }]} onPress={() => { onSelect(opt); onClose(); }}>
              <Text style={[sm.itemText, { color: theme.textLight }, isSelected && { color: theme.text, fontWeight: '600' }]}>{label}</Text>
              {isSelected && <CheckCircle color={theme.primaryDeep} size={20} />}
            </TouchableOpacity>
          );
        })}
        </ScrollView>
      </View>
    </TouchableOpacity>
  </Modal>
  );
};

// Leave days for a From/To date + session pick — the same count the server (leave_apply) makes
const leaveDaysFor = (from, to, fromHalf, toHalf) => {
  if (!from) return 0;
  const fh = fromHalf === 'Second Half' ? 2 : 1;
  const th = toHalf === 'First Half' ? 1 : 2;
  let minus = 0;
  if ((fh === 2 && th === 2) || (fh === 1 && th === 1)) minus = 0.5;
  if (fh === 2 && th === 1) minus = 1;
  const end = to || from;
  if (end === from) return 1 - minus;
  const diff = Math.round((new Date(`${end}T00:00:00`) - new Date(`${from}T00:00:00`)) / 86400000);
  return diff - minus + 1;
};

// A Comp Off available date with its count, as on the website: "2026-10-05 (1 day)" / "2026-10-05 (0.5 days)"
const compOffLabel = (d) => {
  const n = Number(d.days);
  return `${dmy(d.date)} (${n} day${n === 1 ? '' : 's'})`;
};

const sm = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#FFF', borderTopLeftRadius: moderateScale(24), borderTopRightRadius: moderateScale(24), padding: moderateScale(24), maxHeight: 400 },
  handle: { width: moderateScale(40), height: 4, backgroundColor: '#E5E7EB', borderRadius: 2, alignSelf: 'center', marginBottom: moderateScale(20) },
  title: { fontSize: moderateScale(16), fontWeight: '800', color: '#111827', marginBottom: moderateScale(16) },
  item: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: moderateScale(16), borderBottomWidth: 1, borderBottomColor: '#F9FAFB' },
  itemText: { fontSize: moderateScale(15), color: '#4B5563' },
  itemTextActive: { color: '#111827', fontWeight: '600' },
});

// ─── Main LeaveScreen ─────────────────────────────────────────────────────────
const LeaveScreen = ({ navigation, route }) => {
  // The screen runs to the bottom edge; this keeps the last button clear of the home bar / gesture line
  const bottomPad = useFooterPadding();
  const theme = useTheme();
  const user = route?.params?.user;

  const [view, setView] = useState('DASHBOARD');
  // Leaves and Leave History stay on screen while they load again (edited by Bindhu 21-12-2026)
  const keptLeaves = useKeptList();
  const keptHistory = useKeptList();
  const [selectedLeave, setSelectedLeave] = useState(null);
  const [leaveBalances, setLeaveBalances] = useState([]);
  const [loading, setLoading] = useState(true);
  const [histFilter, setHistFilter] = useState('all');
  const [histLoading, setHistLoading] = useState(false);
  const [histLeaves, setHistLeaves] = useState([]);
  // History filters (leave type, month), the same pills as the approval pages (EssUi FilterBar)
  const [histType, setHistType] = useState(ALL);
  const [histMonth, setHistMonth] = useState(ALL);
  const [authorizedByList, setAuthorizedByList] = useState([]);
  const [approvedByList, setApprovedByList] = useState([]);
  const [selectedAuthBy, setSelectedAuthBy] = useState(null);
  const [selectedAppBy, setSelectedAppBy] = useState(null);
  const [showAuthPicker, setShowAuthPicker] = useState(false);
  const [showAppPicker, setShowAppPicker] = useState(false);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [calendarTarget, setCalendarTarget] = useState(null);
  const [halfTarget, setHalfTarget] = useState(null);
  const [fromHalf, setFromHalf] = useState('First Half');
  const [toHalf, setToHalf] = useState('Second Half');
  const [reason, setReason] = useState('');
  const [contactNo, setContactNo] = useState('');
  const [handoverTo, setHandoverTo] = useState('');
  const [attachedFiles, setAttachedFiles] = useState([]);
  const [showSourceSheet, setShowSourceSheet] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // Comp Off: the earned days (Available Dates) the leave can be taken against, loaded for the chosen From Date.
  // manual = the employee's shift is "Comp Off - Manual": a date must be picked and there must be one.
  const [compOff, setCompOff] = useState({ loading: false, loaded: false, manual: false, dates: [] });
  const [compOffId, setCompOffId] = useState(null);
  const [showCompOffPicker, setShowCompOffPicker] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [alertCfg, setAlertCfg] = useState(null);
  const [cancellingId, setCancellingId] = useState(null);

  const showAlert = (type, title, message, buttons) => setAlertCfg({ type, title, message, buttons });
  // Leave not in the company's plan under plan control View only: balances and history only (components/PlanViewOnly.js)
  const viewOnly = usePlanViewOnly(user?.user_id, 'requests.leave');
  // The employee's joining / last working dates (date picker limits) and cycle months (history filter) — services/WorkPeriod.js
  const period = useWorkPeriod(user);
  const limits = dateLimits(period);
  const blockViewOnly = () => {
    if (!viewOnly) return false;
    showAlert('info', VIEW_ONLY_MESSAGE.title, VIEW_ONLY_MESSAGE.message);
    return true;
  };

  const resetApplyForm = () => {
    // Authorised/Approved-by are left alone — they're auto-defaulted from
    // authorizedByList/approvedByList (see fetchAll), not typed content, and
    // that default-selection logic only runs once when those lists load, not
    // every time this form reopens.
    setFromDate('');
    setToDate('');
    setFromHalf('First Half');
    setToHalf('Second Half');
    setReason('');
    setContactNo('');
    setHandoverTo('');
    setAttachedFiles([]);
    setCompOff({ loading: false, loaded: false, manual: false, dates: [] });
    setCompOffId(null);
  };

  useEffect(() => {
    if (!user || !user.user_id) {
      navigation.reset({ index: 0, routes: [{ name: 'Splash' }] });
    }
  }, [user, navigation]);

  // iPhone swipe-back: Apply Leave / Leave History go back to Leaves, as Android's back button (BackHandler below)
  const swipeBack = useSwipeBackToMainView(view === 'APPLY' || view === 'HISTORY', () => setView('DASHBOARD'), 'DASHBOARD');

  if (!user || !user.user_id) return null;

  const onRefresh = async () => {
    setRefreshing(true);
    await fetchAll();
    setRefreshing(false);
  };

  // ── Fetch ────────────────────────────────────────────────────────────────────
  const fetchAll = async () => {
    const load = keptLeaves.start('all');
    setLoading(load.isNew);
    try {
      const [itemsRes, approversRes] = await Promise.all([
        axios.post(API_ENDPOINTS.LEAVE_ITEMS, { user_id: user.user_id }),
        axios.get(`${API_ENDPOINTS.APPROVERS}?user_id=${user.user_id}`).catch(() => null),
      ]);

      if (!load.latest()) return;
      if (itemsRes.data?.success) {
        setLeaveBalances(itemsRes.data.data?.leave_types || []);
        load.loaded();
      }

      let authList = [];
      let appList = [];

      // The same person may be both authoriser and approver — only the
      // logged-in employee is ever filtered out (no approving your own leave)
      const selfId = String(user.user_id || '').trim().toUpperCase();
      const toPersons = (list) => (Array.isArray(list) ? list : [])
        .filter(p => String(p.emp_id || '').trim().toUpperCase() !== selfId)
        .map(p => ({ id: p.emp_key || p.key || p.emp_id, name: (p.name || '').trim(), emp_id: p.emp_id }))
        .filter(p => p.id && String(p.id) !== '0');
      const parsePersons = (idsStr, namesStr) => {
        if (!idsStr) return [];
        const ids = String(idsStr).split(',').map(s => s.trim()).filter(id => id && id !== '0');
        const names = namesStr ? String(namesStr).split(',').map(s => s.trim()) : [];
        return ids.map((id, i) => ({ id, name: names[i] || id }));
      };

      const items = itemsRes.data?.success ? itemsRes.data.data : null;
      const ap = approversRes?.data?.success ? approversRes.data.data : null;
      if (items && (Array.isArray(items.authorized_persons) || Array.isArray(items.approved_persons))) {
        // 1. leave_items' own person lists
        authList = toPersons(items.authorized_persons);
        appList = toPersons(items.approved_persons);
      } else if (ap) {
        // 2. approvers API
        authList = toPersons(ap.authorized_persons);
        appList = toPersons(ap.approved_persons);
      } else if (items) {
        // 3. comma-separated ids/names from leave_items
        authList = parsePersons(items.authorized_by, items.authorized_by_person);
        appList = parsePersons(items.approved_by, items.approved_by_person);
      }

      setAuthorizedByList(authList);
      setApprovedByList(appList);
      setSelectedAuthBy(prev => {
        if (prev && authList.find(p => p.id === prev.id)) return prev;
        return authList[0] || null;
      });
      setSelectedAppBy(prev => {
        if (prev && appList.find(p => p.id === prev.id)) return prev;
        return appList[0] || null;
      });
    } catch (e) { console.log('leave_items error', e.message); }
    finally { if (load.latest()) setLoading(false); }
  };

  const handleCancelLeave = (item) => {
    if (blockViewOnly()) return;
    const leaveId = item.leave_id;
    // An authorised / approved leave isn't cancelled at once: a request goes to whoever signed it off (cancelReviewer)
    const reviewer = cancelReviewer(item);
    const question = reviewer
      ? `This leave is already ${reviewer.step}. A cancellation request will go to ${reviewer.name} for review.`
      : 'Are you sure you want to cancel this leave?';
    showAlert('warning', 'Cancel Leave', question, [
      { text: 'No', style: 'cancel' },
      {
        text: reviewer ? 'Send Request' : 'Yes, Cancel', style: 'destructive', onPress: async () => {
          setCancellingId(leaveId);
          // Defer the result alert past the confirmation modal's close animation —
          // a fast failure response (e.g. attendance-verified, a single COUNT(*))
          // can otherwise fire before it's done closing and silently fail to show.
          const showResultAlert = (...args) => setTimeout(() => showAlert(...args), 300);
          try {
            const res = await axios.post(API_ENDPOINTS.LEAVE_CANCEL, { user_id: user.user_id, leave_id: String(leaveId) });
            if (res.data?.success === 1 || res.data?.success === true) {
              if (reviewer) showResultAlert('success', 'Request Sent', `Your cancellation request has been sent to ${reviewer.name} for review.`);
              else showResultAlert('success', 'Cancelled', 'Your leave has been cancelled successfully.');
              await fetchHistory(histFilter); // the button stays busy until the list has the new status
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

  const fetchHistory = async (filter) => {
    const load = keptHistory.start(filter);
    setHistLoading(load.isNew);
    try {
      const url = `${API_ENDPOINTS.LEAVE_HISTORY}?user_id=${user.user_id}${filter !== 'all' ? `&filter=${filter}` : ''}`;
      const res = await axios.post(url, { user_id: user.user_id, filter: filter !== 'all' ? filter : undefined });
      if (!load.latest()) return;
      if (res.data?.success) { setHistLeaves(res.data.data || []); load.loaded(); }
      else if (load.isNew) { setHistLeaves([]); load.failed(); }
    } catch (e) {
      console.log('leave_history error', e.message);
      if (load.latest() && load.isNew) { setHistLeaves([]); load.failed(); }
    } finally { if (load.latest()) setHistLoading(false); }
  };

  useFocusEffect(
    useCallback(() => {
      setView('DASHBOARD');
      fetchAll();
    }, [])
  );

  useEffect(() => {
    const onBack = () => {
      if (view === 'APPLY' || view === 'HISTORY') { setView('DASHBOARD'); return true; }
      return false;
    };
    const sub = BackHandler.addEventListener('hardwareBackPress', onBack);
    return () => sub.remove();
  }, [view]);

  // Comp Off: the Available Dates for the chosen From Date (the earned days in the Comp Off policy's cycle that
  // contains it), as on the website's Apply Leave form. Reloaded whenever the From Date changes.
  const isCompOffType = String(selectedLeave?.occurance || '').trim().toUpperCase() === 'COFF';
  useEffect(() => {
    if (view !== 'APPLY' || !isCompOffType || !fromDate) {
      setCompOff({ loading: false, loaded: false, manual: false, dates: [] });
      return undefined;
    }
    let stale = false;
    setCompOff((c) => ({ ...c, loading: true }));
    axios.post(API_ENDPOINTS.LEAVE_ITEMS, {
      user_id: user.user_id, compoff_dates: 1, salary_head_item_fkey: selectedLeave.leave_id, from_date: fromDate,
    })
      .then((res) => {
        if (stale) return;
        const d = res.data?.success ? res.data.data || {} : {};
        const dates = Array.isArray(d.dates) ? d.dates : [];
        setCompOff({ loading: false, loaded: true, manual: Number(d.manual) === 1, dates });
        // Keep the picked date only while it is still in the list
        setCompOffId((prev) => (dates.some((x) => x.id === prev) ? prev : null));
      })
      .catch(() => { if (!stale) setCompOff({ loading: false, loaded: false, manual: false, dates: [] }); });
    return () => { stale = true; };
  }, [view, isCompOffType, fromDate, selectedLeave?.leave_id]);
  const selectedCompOff = compOff.dates.find((d) => d.id === compOffId) || null;

  // ── File Picker ──────────────────────────────────────────────────────────────
  // "Add file" asks where from: the camera (Take Photo), Photos (Photo Library) or Files (PDF / JPG)
  const pickFile = () => setShowSourceSheet(true);
  // iOS won't present the picker while the chooser sheet is still closing
  const afterSheet = (pick) => { setShowSourceSheet(false); setTimeout(pick, Platform.OS === 'ios' ? 450 : 0); };

  // A new photo with the camera (e.g. a medical certificate), JPEG under 5 MB like a Photos pick
  const takePhoto = async () => {
    const res = await takePhotoAttachment();
    if (res.canceled) return;
    if (res.error) { showAlert('error', res.error.title, res.error.message); return; }
    if (res.file.size != null && res.file.size > MAX_ATTACHMENT_BYTES) {
      showAlert('warning', 'File Too Large', 'File exceeds the 5MB limit. Please take the photo again.');
      return;
    }
    setAttachedFiles([res.file]);
  };

  const pickFromPhotos = async () => {
    const res = await pickPhotoAttachment();
    if (res.canceled) return;
    if (res.error) { showAlert('error', res.error.title, res.error.message); return; }
    if (res.file.size != null && res.file.size > MAX_ATTACHMENT_BYTES) {
      showAlert('warning', 'File Too Large', 'File exceeds the 5MB limit. Please select a smaller file.');
      return;
    }
    setAttachedFiles([res.file]);
  };

  const pickFromFiles = async () => {
    try {
      const result = await duringSheet(DocumentPicker.getDocumentAsync({
        type: ['image/jpeg', 'image/jpg', 'application/pdf'],
        multiple: false,
        copyToCacheDirectory: true,
      }));
      if (!result.canceled && result.assets?.length > 0) {
        const file = result.assets[0];
        if (file.size > 5 * 1024 * 1024) {
          showAlert('warning', 'File Too Large', 'File exceeds the 5MB limit. Please select a smaller file.');
          return;
        }

        const ext = file.name?.split('.').pop()?.toLowerCase();
        if (!['jpg', 'jpeg', 'pdf'].includes(ext)) {
          showAlert('warning', 'Invalid File', 'Only JPG, JPEG, and PDF files are allowed.');
          return;
        }
        setAttachedFiles([file]);
      }
    } catch (e) { showAlert('error', 'Error', 'Could not open file picker.'); }
  };

  // ── Submit ───────────────────────────────────────────────────────────────────
  const handleSubmit = async () => {
    if (blockViewOnly()) return;
    if (!selectedLeave) { showAlert('warning', 'Leave Type Required', 'Please select a leave type to continue.'); return; }
    if (!fromDate.trim()) { showAlert('warning', 'Date Required', 'Please enter a From Date.'); return; }
    if (!reason.trim()) { showAlert('warning', 'Missing Reason', 'Please provide a reason for your leave.'); return; }
    if (authorizedByList.length === 0) { showAlert('warning', 'No Authoriser Assigned', 'No authorised person is assigned. Please contact HR.'); return; }
    if (approvedByList.length === 0) { showAlert('warning', 'No Approver Assigned', 'No approved person is assigned. Please contact HR.'); return; }
    if (!selectedAuthBy) { showAlert('warning', 'Authorised By Required', 'Please select an authorised person to continue.'); return; }
    if (!selectedAppBy) { showAlert('warning', 'Approved By Required', 'Please select an approved person to continue.'); return; }
    // Comp Off (same checks as the website's form): an Available Date must be picked when there are any, a Manual
    // employee needs one, and the leave can't be longer than the picked date's earned days
    if (isCompOffType) {
      if (compOff.loading) { showAlert('warning', 'Please Wait', 'Checking the Comp Off available dates.'); return; }
      if (compOff.manual && compOff.dates.length === 0) {
        showAlert('warning', 'No Comp Off Available', 'Leave cannot be applied, no Comp Off available date found for this date.');
        return;
      }
      if (compOff.dates.length > 0 && !selectedCompOff) {
        showAlert('warning', 'Available Date Required', 'Please select an available comp-off date.');
        return;
      }
      const days = leaveDaysFor(fromDate, toDate, fromHalf, toHalf);
      if (selectedCompOff && days > Number(selectedCompOff.days)) {
        showAlert('warning', 'Not Enough Balance', `You do not have enough leave balance. Available: ${selectedCompOff.days} day(s), requested: ${days}.`);
        return;
      }
    }
    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('user_id', user.user_id);
      formData.append('from_date', fromDate);
      formData.append('to_date', toDate || fromDate);
      formData.append('salary_head_item_fkey', selectedLeave.leave_id);
      formData.append('reason', reason);
      formData.append('from_session', fromHalf === 'Second Half' ? '2' : '1');
      formData.append('to_session', toHalf === 'First Half' ? '1' : '2');
      formData.append('contact_number', contactNo || 'N/A');
      formData.append('duties_handed_over', handoverTo || 'N/A');
      formData.append('authorized_by', selectedAuthBy?.id || '0');
      formData.append('approved_by', selectedAppBy?.id || '0');
      if (isCompOffType && selectedCompOff) formData.append('compoff_id', String(selectedCompOff.id));

      // Send attachments as real multipart binary uploads under the field
      // name `document` (matches backend). React Native's fetch/axios accepts
      // a { uri, name, type } object on FormData and uploads the file as-is.
      for (let i = 0; i < attachedFiles.length; i++) {
        const file = attachedFiles[i];
        const ext = file.name?.split('.').pop()?.toLowerCase();
        const mime = file.mimeType
          || (ext === 'pdf' ? 'application/pdf'
              : ext === 'png' ? 'image/png'
              : 'image/jpeg');
        formData.append('document', {
          uri: file.uri,
          name: file.name || `document_${i}.${ext || 'jpg'}`,
          type: mime,
        });
      }

      const res = await axios.post(API_ENDPOINTS.LEAVES, formData, { headers: { 'Content-Type': 'multipart/form-data' } });
      if (res.data?.success === 1 || res.data?.success === true || res.data?.message?.toLowerCase().includes('success')) {
        setView('SUCCESS');
        setAttachedFiles([]);
        setReason(''); setContactNo(''); setFromDate(''); setToDate('');
        setCompOffId(null);
      } else {
        showAlert('error', 'Submission Failed', res.data?.message || 'Submission failed.');
      }
    } catch (e) {
      showAlert('error', 'System Error', 'Failed to submit leave. Please check your connection.');
    } finally { setSubmitting(false); }
  };

  // ─── VIEWS ────────────────────────────────────────────────────────────────────
  const DashboardView = () => (
    <View style={{ flex: 1 }}>
      <LeaveHeader title="Leaves" onBack={() => navigation.goBack()} theme={theme} />
      <ViewOnlyBar visible={viewOnly} />
      {loading ? (
        <ActivityIndicator size="large" color={iconColor(COLORS.primaryDeep, theme)} style={{ marginTop: 60 }} />
      ) : (
        <ScrollView contentContainerStyle={[s.scroll, { paddingBottom: bottomPad }]} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#4F46E5']} tintColor={'#4F46E5'} />}>
          {leaveBalances.map((item, idx) => {
            const BAR_COLORS = ['#8B5CF6', '#0EA5E9', '#10B981', '#F59E0B', '#EF4444', '#6366F1'];
            const taken = parseFloat(item.leave_taken) || 0;
            const bal = parseFloat(item.leave_balance) || 0;
            const total = taken + bal;
            const barColor = BAR_COLORS[idx % BAR_COLORS.length];
            return (
              <TouchableOpacity key={item.leave_id} style={[s.balCard, { backgroundColor: theme.card }]} onPress={() => { if (blockViewOnly()) return; resetApplyForm(); setSelectedLeave(item); setView('APPLY'); }}>
                <View style={[s.balBar, { backgroundColor: barColor }]} />
                <View style={s.balBody}>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.balType, { color: theme.text }]}>{item.leave_name?.trim()}</Text>
                    <Text style={[s.balUsed, { color: theme.textMuted }]}>{taken} used · {total} total</Text>
                  </View>
                  <View style={s.balRight}>
                    <Text style={[s.balBalance, { color: theme.isDark ? barColor : darkOnLight(barColor, 0.25) }]}>{bal}</Text>
                    <Text style={[s.balBalLabel, { color: theme.textMuted }]}>remaining</Text>
                  </View>
                  <ChevronRight color={theme.textMuted} size={18} style={{ marginLeft: moderateScale(6) }} />
                </View>
              </TouchableOpacity>
            );
          })}
          <TouchableOpacity style={[s.histBtn, theme.isDark && { backgroundColor: '#2E1065' }]} onPress={() => { fetchHistory('all'); setHistFilter('all'); setView('HISTORY'); }}>
            <Text style={[s.histBtnText, { color: theme.primaryDeep }]}>View applied & past leaves</Text>
            <ChevronRight color={theme.primaryDeep} size={18} />
          </TouchableOpacity>
        </ScrollView>
      )}
    </View>
  );

  const ApplyView = () => (
    <View style={{ flex: 1 }}>
      <LeaveHeader title={`Apply ${selectedLeave?.leave_name?.trim() || ''}`} onBack={() => setView('DASHBOARD')} theme={theme} />
      {/* Dark mode: a purple tint of the page with lavender text instead of the bright lavender strip */}
      <View style={[s.remBanner, theme.isDark && { backgroundColor: '#7C3AED26' }]}>
        <Text style={[s.remText, theme.isDark && { color: '#C4B5FD' }]}>{selectedLeave?.leave_name?.trim().toLowerCase()} remaining : {selectedLeave?.leave_balance || 0}</Text>
      </View>
      <KeyboardSafeView behavior={KEYBOARD_AVOID_BEHAVIOR} keyboardVerticalOffset={Platform.OS === 'ios' ? 20 : 0} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={[s.scroll, { paddingBottom: bottomPad }]} keyboardShouldPersistTaps="handled" keyboardDismissMode="none">

        {/* From Row */}
        <View style={s.dateRow}>
          <View style={[s.inputBox, { flex: 1.2, marginRight: 8 }]}>
            <Text style={[s.label, { color: theme.textMuted }]}>From Date *</Text>
            <TouchableOpacity style={[s.inputRow, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]} onPress={() => setCalendarTarget('FROM')}>
              <Text style={[s.dateText, { color: theme.text }, !fromDate && { color: theme.textMuted }]}>{fromDate || 'YYYY-MM-DD'}</Text>
              <CalendarIcon color={theme.textMuted} size={16} />
            </TouchableOpacity>
          </View>
          <View style={[s.inputBox, { flex: 1 }]}>
            <Text style={[s.label, { color: theme.textMuted }]}> </Text>
            <TouchableOpacity style={[s.inputRow, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]} onPress={() => setHalfTarget('FROM')}>
              <Text style={[s.inputVal, { color: theme.text }]}>{fromHalf}</Text>
              <ChevronDown color={theme.textMuted} size={16} />
            </TouchableOpacity>
          </View>
        </View>

        {/* To Row */}
        <View style={s.dateRow}>
          <View style={[s.inputBox, { flex: 1.2, marginRight: 8 }]}>
            <Text style={[s.label, { color: theme.textMuted }]}>To Date</Text>
            <TouchableOpacity style={[s.inputRow, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]} onPress={() => setCalendarTarget('TO')}>
              <Text style={[s.dateText, { color: theme.text }, !toDate && { color: theme.textMuted }]}>{toDate || 'YYYY-MM-DD'}</Text>
              <CalendarIcon color={theme.textMuted} size={16} />
            </TouchableOpacity>
          </View>
          <View style={[s.inputBox, { flex: 1 }]}>
            <Text style={[s.label, { color: theme.textMuted }]}> </Text>
            <TouchableOpacity style={[s.inputRow, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]} onPress={() => setHalfTarget('TO')}>
              <Text style={[s.inputVal, { color: theme.text }]}>{toHalf}</Text>
              <ChevronDown color={theme.textMuted} size={16} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Comp Off: the earned day this leave is taken against (needs the From Date first) */}
        {isCompOffType && !!fromDate && (compOff.loading || compOff.dates.length > 0 || compOff.manual) && (
          <View style={s.inputBox}>
            <Text style={[s.label, { color: theme.textMuted }]}>Available Date{compOff.dates.length > 0 || compOff.manual ? ' *' : ''}</Text>
            {compOff.loading ? (
              <View style={[s.inputRow, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]}>
                <ActivityIndicator size="small" color={iconColor(COLORS.primaryDeep, theme)} />
                <Text style={[s.inputVal, { color: theme.textMuted, marginLeft: 8, flex: 1 }]}>Checking available dates…</Text>
              </View>
            ) : compOff.dates.length > 0 ? (
              <TouchableOpacity style={[s.inputRow, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]} onPress={() => setShowCompOffPicker(true)}>
                <Text style={[s.inputVal, { color: selectedCompOff ? theme.text : theme.textMuted }]}>
                  {selectedCompOff ? compOffLabel(selectedCompOff) : 'Select available date'}
                </Text>
                <ChevronDown color={theme.textMuted} size={16} />
              </TouchableOpacity>
            ) : (
              <View style={[s.inputRow, { backgroundColor: theme.isDark ? '#D9770626' : '#FEF3C7', borderColor: '#D97706' }]}>
                <Text style={[s.inputVal, { color: theme.isDark ? '#FCD34D' : '#92400E', flex: 1 }]}>No Comp Off available date for this date</Text>
              </View>
            )}
          </View>
        )}

        {/* Authorised By */}
        <View style={s.inputBox}>
          <Text style={[s.label, { color: theme.textMuted }]}>Authorised By *</Text>
          {authorizedByList.length === 0 ? (
            <View style={[s.inputRow, { backgroundColor: theme.isDark ? '#D9770626' : '#FEF3C7', borderColor: '#D97706' }]}>
              <Text style={[s.inputVal, { color: theme.isDark ? '#FCD34D' : '#92400E' }]}>Not assigned — contact HR</Text>
            </View>
          ) : authorizedByList.length === 1 ? (
            <View style={[s.inputRow, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]}>
              <Text style={[s.inputVal, { color: theme.text }]}>{selectedAuthBy?.name || 'Not Defined'}</Text>
            </View>
          ) : (
            <TouchableOpacity style={[s.inputRow, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]} onPress={() => setShowAuthPicker(true)}>
              <Text style={[s.inputVal, { color: theme.text }]}>{selectedAuthBy?.name || 'Select'}</Text>
              <ChevronDown color={theme.textMuted} size={16} />
            </TouchableOpacity>
          )}
        </View>

        {/* Approved By */}
        <View style={s.inputBox}>
          <Text style={[s.label, { color: theme.textMuted }]}>Approved By *</Text>
          {approvedByList.length === 0 ? (
            <View style={[s.inputRow, { backgroundColor: theme.isDark ? '#D9770626' : '#FEF3C7', borderColor: '#D97706' }]}>
              <Text style={[s.inputVal, { color: theme.isDark ? '#FCD34D' : '#92400E' }]}>Not assigned — contact HR</Text>
            </View>
          ) : (
            <TouchableOpacity style={[s.inputRow, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]} onPress={() => setShowAppPicker(true)}>
              <Text style={[s.inputVal, { color: theme.text }]}>{selectedAppBy?.name || 'Select'}</Text>
              <ChevronDown color={theme.textMuted} size={16} />
            </TouchableOpacity>
          )}
        </View>

        {/* Contact Number */}
        <View style={s.inputBox}>
          <Text style={[s.label, { color: theme.textMuted }]}>Contact Number</Text>
          <TextInput
            style={[s.inputRow, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder, color: theme.text }]}
            value={contactNo}
            onChangeText={setContactNo}
            placeholder="+91 0000000000"
            keyboardType="phone-pad"
            inputAccessoryViewID={doneBarId('phone-pad')}
            placeholderTextColor={theme.textMuted}
            maxLength={20}
          />
        </View>

        {/* Duties Handed Over */}
        <View style={s.inputBox}>
          <Text style={[s.label, { color: theme.textMuted }]}>Duties Handed Over To</Text>
          <TextInput
            style={[s.inputRow, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder, color: theme.text }]}
            value={handoverTo}
            onChangeText={setHandoverTo}
            placeholder="e.g. Handed over to Team Lead"
            autoCapitalize="words"
            returnKeyType="done"
            placeholderTextColor={theme.textMuted}
            maxLength={20}
          />
        </View>

        {/* Reason */}
        <View style={s.inputBox}>
          <Text style={[s.label, { color: theme.textMuted }]}>Reason *</Text>
          <TextInput
            style={[s.inputRow, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder, color: theme.text, height: 'auto', minHeight: 90, textAlignVertical: 'top', paddingTop: 12, paddingBottom: 12 }]}
            value={reason}
            onChangeText={setReason}
            multiline
            placeholder="Enter reason..."
            placeholderTextColor={theme.textMuted}
            maxLength={REASON_MAX}
          />
          {/* edited by Bindhu 22-12-2026: no "0/200" counter — the box just takes up to 200 characters (user 2026-12-22) */}
        </View>

        {/* File attachment */}
        {attachedFiles.length === 0 && (
          <TouchableOpacity style={s.addFilesBtn} onPress={pickFile}>
            <Paperclip color={iconColor(COLORS.primaryDeep, theme)} size={14} />
            <Text style={s.addFilesText}> Add file  (JPG, JPEG, PDF)</Text>
          </TouchableOpacity>
        )}
        {attachedFiles.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: moderateScale(12), marginBottom: moderateScale(16), overflow: 'visible', flexGrow: 0 }} contentContainerStyle={{ paddingTop: moderateScale(2), overflow: 'visible' }}>
            {attachedFiles.map((f, i) => (
              <FileThumbnail key={i} file={f} onRemove={() => setAttachedFiles(prev => prev.filter((_, idx) => idx !== i))} />
            ))}
          </ScrollView>
        )}

        <View style={{ flex: 1 }} />
        <TouchableOpacity style={[s.submitBtn, submitting && { opacity: 0.7 }]} onPress={handleSubmit} disabled={submitting}>
          {submitting ? <ActivityIndicator color="#FFF" /> : <Text style={s.submitText}>SUBMIT REQUEST</Text>}
        </TouchableOpacity>
      </ScrollView>
      <KeyboardDoneBar />
        </KeyboardSafeView>

      <CalendarModal
        visible={!!calendarTarget}
        selectedDate={calendarTarget === 'FROM' ? fromDate : toDate}
        minDate={limits.minDate || user?.joining_date || undefined}
        maxDate={limits.maxDate}
        onClose={() => setCalendarTarget(null)}
        onConfirm={(val) => {
          if (calendarTarget === 'FROM') {
            setFromDate(val);
            if (!toDate || toDate < val) setToDate(val);
          } else {
            if (fromDate && val < fromDate) {
              showAlert('warning', 'Invalid Date', 'End date cannot be before the start date.');
              return;
            }
            setToDate(val);
          }
          setCalendarTarget(null);
        }}
      />

      <SelectionModal
        visible={!!halfTarget}
        title={`Select ${halfTarget === 'FROM' ? 'From' : 'To'} Half`}
        options={['First Half', 'Second Half']}
        selectedValue={halfTarget === 'FROM' ? fromHalf : toHalf}
        onClose={() => setHalfTarget(null)}
        onSelect={(val) => {
          if (halfTarget === 'FROM') setFromHalf(val);
          else setToHalf(val);
        }}
      />

      <SelectionModal
        visible={showCompOffPicker}
        title="Select Available Date"
        options={compOff.dates.map((d) => ({ id: d.id, name: compOffLabel(d) }))}
        selectedValue={compOffId}
        onClose={() => setShowCompOffPicker(false)}
        onSelect={(item) => {
          setCompOffId(item ? item.id : null);
          setShowCompOffPicker(false);
        }}
      />

      <SelectionModal
        visible={showAuthPicker}
        title="Select Authorised By"
        options={authorizedByList}
        selectedValue={selectedAuthBy?.id}
        onClose={() => setShowAuthPicker(false)}
        onSelect={(item) => {
          setSelectedAuthBy(item || null);
          setShowAuthPicker(false);
        }}
      />

      <SelectionModal
        visible={showAppPicker}
        title="Select Approved By"
        options={approvedByList}
        selectedValue={selectedAppBy?.id}
        onClose={() => setShowAppPicker(false)}
        onSelect={(item) => {
          setSelectedAppBy(item || null);
          setShowAppPicker(false);
        }}
      />
    </View>
  );

  const HistoryView = () => {
    const tabs = [
      { key: 'all', label: 'All' },
      { key: 'upcoming', label: 'Upcoming' },
      { key: 'past', label: 'Past' },
    ];
    // Leave type and month filters over the tab's list. The months come from the leaves themselves (so an
    // upcoming leave's future month can be picked); a leave spanning two months is in both.
    const typeOf = (l) => String(l.leave_name || '').trim();
    const typeOptions = valueFilterOptions('All leave types', histLeaves.map(typeOf));
    const monthSet = new Set();
    histLeaves.forEach((l) => {
      const a = monthOf(l.from_date);
      const b = monthOf(l.to_date) || a;
      if (!a) return;
      let [y, m] = a.split('-').map(Number);
      for (let i = 0; i < 24; i++) {
        const key = `${y}-${String(m).padStart(2, '0')}`;
        monthSet.add(key);
        if (key >= b) break;
        m += 1;
        if (m > 12) { m = 1; y += 1; }
      }
    });
    const monthOptions = [{ value: ALL, label: 'All months' }, ...[...monthSet].sort().reverse().map((v) => ({ value: v, label: fmtMonth(v) }))];
    const shown = histLeaves.filter((l) => (histType === ALL || typeOf(l) === histType)
      && rangeInMonth(l.from_date, l.to_date, histMonth));
    return (
      <View style={{ flex: 1 }}>
        <LeaveHeader title="Leave History" onBack={() => setView('DASHBOARD')} theme={theme} />
        {/* Tab Bar */}
        <View style={[s.tabBar, { backgroundColor: theme.card, borderBottomColor: theme.divider }]}>
          {tabs.map(t => (
            <TouchableOpacity key={t.key} style={[s.tab, histFilter === t.key && s.tabActive, histFilter === t.key && theme.isDark && { borderBottomColor: theme.primaryDeep }]} onPress={() => { setHistFilter(t.key); setHistType(ALL); setHistMonth(ALL); fetchHistory(t.key); }}>
              <Text style={[s.tabText, { color: theme.textMuted }, histFilter === t.key && s.tabTextActive, histFilter === t.key && theme.isDark && { color: theme.primaryDeep }]}>{t.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        {!histLoading && histLeaves.length > 0 && (
          <View style={{ paddingTop: moderateScale(12) }}>
            <FilterBar filters={[
              { key: 'type', kind: 'list', value: histType, options: typeOptions, onChange: setHistType },
              { key: 'month', kind: 'month', value: histMonth, options: monthOptions, onChange: setHistMonth },
            ]} />
          </View>
        )}
        {histLoading ? (
          <ActivityIndicator size="large" color={iconColor(COLORS.primaryDeep, theme)} style={{ marginTop: 60 }} />
        ) : shown.length === 0 ? (
          <View style={s.emptyWrap}>
            <Clock color={theme.textMuted} size={48} />
            <Text style={[s.emptyText, { color: theme.textMuted }]}>
              {histLeaves.length === 0 ? 'No leaves found' : 'No leaves match these filters'}
            </Text>
          </View>
        ) : (
          <ScrollView contentContainerStyle={[s.scroll, { paddingBottom: bottomPad }]}>
            {shown.map((item, idx) => (
              <HistoryCard
                key={item.leave_id || idx}
                item={item}
                onCancel={handleCancelLeave}
                cancelling={cancellingId === (item.leave_id)}
                userId={user.user_id}
                onFileError={() => showAlert('error', 'Error', 'Could not open attachment.')}
              />
            ))}
          </ScrollView>
        )}
      </View>
    );
  };

  const SuccessView = () => (
    <View style={[s.successWrap, { backgroundColor: theme.bg }]}>
      <View style={[s.successCircle, { backgroundColor: theme.isDark ? '#14532D' : '#F0FDF4' }]}><CheckCircle color="#22C55E" size={80} strokeWidth={1.5} /></View>
      <Text style={[s.successTitle, { color: theme.text }]}>Request Sent Successfully!</Text>
      <Text style={[s.successSub, { color: theme.textLight }]}>Your leave request has been sent successfully. We will get back to you shortly!</Text>
      <TouchableOpacity style={[s.goHomeBtn, { borderColor: theme.border }]} onPress={() => { setView('DASHBOARD'); fetchAll(); }}>
        <Text style={[s.goHomeText, { color: theme.text }]}>Go Back Home</Text>
      </TouchableOpacity>
    </View>
  );

  return (
    <SafeAreaView style={[s.container, { backgroundColor: theme.bg }]} edges={['top', 'left', 'right']}>
      {/* Apply Leave / Leave History / the success page slide in from the right like other pages (edited by Bindhu 15-12-2026) */}
      <InnerPages pageKey={view} depth={view === 'DASHBOARD' ? 0 : view === 'SUCCESS' ? 2 : 1} swipeBack={swipeBack}>
        {view === 'DASHBOARD' && DashboardView()}
        {view === 'APPLY' && ApplyView()}
        {view === 'HISTORY' && HistoryView()}
        {view === 'SUCCESS' && SuccessView()}
      </InnerPages>
      <AttachmentSourceSheet
        visible={showSourceSheet}
        onCamera={() => afterSheet(takePhoto)}
        cameraNote="Take a photo of your document"
        onPhotos={() => afterSheet(pickFromPhotos)}
        onFiles={() => afterSheet(pickFromFiles)}
        onClose={() => setShowSourceSheet(false)}
      />
      <CustomAlert config={alertCfg} onClose={() => setAlertCfg(null)} />
    </SafeAreaView>
  );
};

// ─── Styles ───────────────────────────────────────────────────────────────────
const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F9FAFB' },
  scroll: { flexGrow: 1, padding: moderateScale(20), paddingBottom: moderateScale(48) },

  // Balance cards
  balCard: { flexDirection: 'row', backgroundColor: '#FFF', borderRadius: moderateScale(16), marginBottom: moderateScale(12), overflow: 'hidden', minHeight: moderateScale(80), ...SHADOWS.light },
  balBar: { width: 5 },
  balBody: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: moderateScale(16), paddingVertical: moderateScale(10) },
  balType: { fontSize: moderateScale(14), fontWeight: '800', color: COLORS.text, marginBottom: 3 },
  balUsed: { fontSize: moderateScale(11), color: '#9CA3AF', fontWeight: '500' },
  balRight: { alignItems: 'flex-end', marginRight: moderateScale(4) },
  balBalance: { fontSize: moderateScale(22), fontWeight: '900', lineHeight: 26 },
  balBalLabel: { fontSize: moderateScale(10), fontWeight: '600', color: '#9CA3AF' },
  histBtn: { backgroundColor: '#F5F3FF', padding: moderateScale(16), borderRadius: moderateScale(16), flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: moderateScale(24) },
  histBtnText: { color: COLORS.primaryDeep, fontWeight: '700', marginRight: moderateScale(8) },

  // Apply form
  remBanner: { backgroundColor: '#F5F3FF', paddingVertical: moderateScale(10), alignItems: 'center' },
  remText: { color: COLORS.primaryDeep, fontSize: moderateScale(12), fontWeight: '600' },
  dateRow: { flexDirection: 'row', marginBottom: moderateScale(16) },
  inputBox: { marginBottom: moderateScale(16) },
  label: { fontSize: moderateScale(11), fontWeight: '600', color: '#9CA3AF', marginBottom: moderateScale(6), marginLeft: 2 },
  inputRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E5E7EB',
    borderRadius: moderateScale(12), paddingHorizontal: moderateScale(14), height: moderateScale(48), color: '#000'
  },
  inputVal: { fontSize: moderateScale(14), fontWeight: '600', color: COLORS.text, flex: 1 },
  dateText: { fontSize: moderateScale(14), fontWeight: '600', color: COLORS.text, flex: 1 },

  // Files
  addFilesBtn: { flexDirection: 'row', alignItems: 'center', paddingVertical: moderateScale(10), marginBottom: moderateScale(12), alignSelf: 'flex-start' },
  addFilesText: { color: COLORS.primaryDeep, fontWeight: '700', fontSize: moderateScale(13) },
  addMoreThumb: { width: moderateScale(64), height: moderateScale(64), borderRadius: moderateScale(10), backgroundColor: '#F3F4F6', justifyContent: 'center', alignItems: 'center', borderWidth: 1.5, borderColor: '#D1D5DB', borderStyle: 'dashed' },
  addMorePlus: { fontSize: moderateScale(24), color: '#9CA3AF', fontWeight: '300' },

  submitBtn: { backgroundColor: COLORS.primaryDeep, height: moderateScale(60), borderRadius: moderateScale(30), justifyContent: 'center', alignItems: 'center', marginTop: moderateScale(8) },
  submitText: { color: '#FFF', fontWeight: '900', fontSize: moderateScale(13), letterSpacing: 1.5 },

  // Approver Dropdown
  ddOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'center', padding: moderateScale(32) },
  ddBox: { backgroundColor: '#FFF', borderRadius: moderateScale(20), padding: moderateScale(20), ...SHADOWS.medium },
  ddTitle: { fontSize: moderateScale(15), fontWeight: '800', color: COLORS.text, marginBottom: moderateScale(16) },
  ddItem: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: moderateScale(14), borderBottomWidth: 1, borderBottomColor: '#F3F4F6' },
  ddItemText: { fontSize: moderateScale(14), fontWeight: '600', color: COLORS.text },

  // History Tabs
  tabBar: { flexDirection: 'row', backgroundColor: '#FFF', borderBottomWidth: 1, borderBottomColor: '#F3F4F6' },
  tab: { flex: 1, paddingVertical: moderateScale(14), alignItems: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabActive: { borderBottomColor: COLORS.primaryDeep },
  tabText: { fontSize: moderateScale(13), fontWeight: '700', color: '#9CA3AF' },
  tabTextActive: { color: COLORS.primaryDeep },

  emptyWrap: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: moderateScale(60) },
  emptyText: { fontSize: moderateScale(14), color: '#9CA3AF', fontWeight: '600', marginTop: moderateScale(12) },

  // Success
  successWrap: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: moderateScale(40), backgroundColor: '#FFF' },
  successCircle: { width: moderateScale(140), height: moderateScale(140), borderRadius: moderateScale(70), backgroundColor: '#F0FDF4', justifyContent: 'center', alignItems: 'center', marginBottom: moderateScale(32) },
  successTitle: { fontSize: moderateScale(22), fontWeight: '900', color: COLORS.text, textAlign: 'center', marginBottom: moderateScale(14) },
  successSub: { fontSize: moderateScale(14), color: '#6B7280', textAlign: 'center', lineHeight: 22, marginBottom: moderateScale(50) },
  goHomeBtn: { width: '100%', height: moderateScale(54), borderRadius: moderateScale(30), borderWidth: 1, borderColor: '#E5E7EB', justifyContent: 'center', alignItems: 'center' },
  goHomeText: { color: COLORS.text, fontWeight: '800' },
});

export default LeaveScreen;

