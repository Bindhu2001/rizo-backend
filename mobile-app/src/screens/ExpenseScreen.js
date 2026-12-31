import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, StyleSheet, TouchableOpacity,
  ActivityIndicator, Platform, Pressable, RefreshControl, BackHandler
} from 'react-native';
import { duringSheet } from '../services/SystemSheet';
import Modal from '../components/AppModal'; // closes by itself at sign-out
import { Text, TextInput, iconColor, tintBg } from '../components/AppText';
import CustomAlert from '../components/CustomAlert';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ChevronLeft, ChevronRight, Plus, Calendar as CalendarIcon, ChevronDown,
  CheckCircle, FileText, X, Paperclip, Clock
} from 'lucide-react-native';
import axios from 'axios';
import { useFocusEffect } from '@react-navigation/native';
import * as DocumentPicker from 'expo-document-picker';
import AttachmentSourceSheet from '../components/AttachmentSourceSheet';
import FileThumbnail from '../components/FileThumbnail';
import { useAttachmentOpener } from '../components/ImagePreview';
import { pickPhotoAttachment, takePhotoAttachment, MAX_ATTACHMENT_BYTES } from '../services/AttachmentPicker';
import { canReadBills, planBillFill, readBillFile, billReadError, BILL_LABELS } from '../services/BillReader';
import { useRizoNew } from '../services/CompanyFeatures';
import { COLORS, SHADOWS , moderateScale, hp, KEYBOARD_AVOID_BEHAVIOR } from '../components/Theme';
import KeyboardSafeView from '../components/KeyboardSafeView';
import ScrollView from '../components/KeyboardAwareScrollView'; // scrolls the focused field above the keyboard
import KeyboardDoneBar, { doneBarId, useKeyboardVisible, useFooterPadding } from '../components/KeyboardDoneBar';
import { useTheme } from '../components/ThemeContext';
import { useKeptList } from '../services/KeptList';
import { API_ENDPOINTS, IMAGE_ROOT, REVAMP_ORIGIN } from '../constants/Config';
import { ExpenseAttachmentApi, isWebsiteUpload, attachmentCacheName } from '../services/RevampApi';
import NotificationManager from '../services/NotificationManager';
import { usePlanViewOnly, ViewOnlyBar } from '../components/PlanViewOnly';
import { useSwipeBackToMainView } from '../components/useSwipeBack';
import InnerPages from '../components/InnerPages';
import { VIEW_ONLY_MESSAGE } from '../services/MenuAccess';
import { useWorkPeriod, dateLimits } from '../services/WorkPeriod';
import { dmy } from '../services/DateText'; // dates as dd-mm-yyyy (edited by Bindhu 19-12-2026)

// Uploaded expense/leave attachments are stored under a company-code folder
// derived the same way the backend does: the alphabetic prefix of the login
// user_id (e.g. "GLET101865" -> "glet"), lowercased.
const companyFolder = (userId) => (String(userId || '').match(/^([A-Za-z]+)/)?.[1] || '').toLowerCase();

const STATUS_COLORS = {
  Approved: { bg: '#DCFCE7', text: '#059669', side: '#D1FAE5' },
  Applied: { bg: '#DBEAFE', text: '#2563EB', side: '#DBEAFE' },
  Rejected: { bg: '#FEE2E2', text: '#DC2626', side: '#FEE2E2' },
  Authorised: { bg: '#FEF3C7', text: '#D97706', side: '#FEF3C7' },
};

const statusColor = (s) => {
  const norm = (s || '').trim().toLowerCase();
  if (norm === 'approved' || norm === 'a') return STATUS_COLORS.Approved;
  if (norm === 'applied' || norm === 'pending' || norm === 'p') return STATUS_COLORS.Applied;
  if (norm === 'rejected' || norm === 'r') return STATUS_COLORS.Rejected;
  if (norm === 'authorised' || norm === 'authorized') return STATUS_COLORS.Authorised;
  return { bg: '#F3F4F6', text: '#6B7280', side: '#9CA3AF' };
};

// ─── Helpers ──────────────────────────────────────────────────────────────────
const Header = ({ title, onBack, theme }) => (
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

// ─── File Thumbnail ───────────────────────────────────────────────────────────
// The attached-file thumbnail (photo preview, tap for full size): components/FileThumbnail.js

// ─── Calendar Modal ──────────────────────────────────────────────────────────
// minDate / maxDate: the employee's joining and last working dates (services/WorkPeriod.js dateLimits)
const CalendarModal = ({ visible, selectedDate, onClose, onConfirm, minDate, maxDate }) => {
  const theme = useTheme();
  const [currentMonth, setCurrentMonth] = useState(selectedDate ? new Date(selectedDate) : new Date());

  useEffect(() => {
    if (visible) setCurrentMonth(selectedDate ? new Date(selectedDate) : new Date());
  }, [visible]);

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
              const now = new Date();
              const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
              const isToday = !!d && !isSelected && dateStr === today;
              const todayColor = theme.isDark ? '#A78BFA' : COLORS.primaryDeep;
              const isDisabled = !d || (minDate && dateStr < minDate) || (maxDate && dateStr > maxDate);
              return (
                <TouchableOpacity key={i} style={cal.cell} onPress={() => !isDisabled && handleSelect(d)} disabled={isDisabled}>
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

// ─── Selection Modal ───────────────────────────────────────────────────────
const SelectionModal = ({ visible, options, selectedValue, onClose, onSelect, title, labelKey = 'label', valueKey = 'value' }) => {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
  <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
    <TouchableOpacity style={[sm.overlay, { backgroundColor: theme.sheetOverlay }]} activeOpacity={1} onPress={onClose}>
      <View style={[sm.sheet, theme.sheetShadow, { backgroundColor: theme.card, paddingBottom: Math.max(moderateScale(24), insets.bottom + moderateScale(8)) }]}>
        <View style={[sm.handle, { backgroundColor: theme.border }]} />
        {title && <Text style={[sm.title, { color: theme.text }]}>{title}</Text>}
        <ScrollView style={{ maxHeight: Math.min(300, hp(40)) }}>
          {options.map((opt, i) => {
            const isStr = typeof opt === 'string';
            const val = isStr ? opt : opt[valueKey];
            const lab = isStr ? opt : opt[labelKey];
            return (
              <TouchableOpacity key={i} style={[sm.item, { borderBottomColor: theme.divider }]} onPress={() => { onSelect(opt); onClose(); }}>
                <Text style={[sm.itemText, { color: theme.textLight }, val === selectedValue && { color: theme.text, fontWeight: '600' }]}>{lab}</Text>
                {val === selectedValue && <CheckCircle color={theme.primaryDeep} size={20} />}
              </TouchableOpacity>
            )
          })}
        </ScrollView>
      </View>
    </TouchableOpacity>
  </Modal>
  );
};
const sm = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#FFF', borderTopLeftRadius: moderateScale(24), borderTopRightRadius: moderateScale(24), padding: moderateScale(24) },
  handle: { width: moderateScale(40), height: 4, backgroundColor: '#E5E7EB', borderRadius: 2, alignSelf: 'center', marginBottom: moderateScale(20) },
  title: { fontSize: moderateScale(16), fontWeight: '800', color: '#111827', marginBottom: moderateScale(16) },
  item: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: moderateScale(16), borderBottomWidth: 1, borderBottomColor: '#F9FAFB' },
  itemText: { fontSize: moderateScale(15), color: '#4B5563' },
  itemTextActive: { color: '#111827', fontWeight: '600' },
});

// Amount box: digits and one decimal point, at most 2 decimals (a bill can be ₹1,563.50)
export const cleanAmount = (v) => {
  const s = String(v || '').replace(/^\s*(rs\.?|inr|₹)\s*/i, '').replace(/,/g, '').replace(/[^0-9.]/g, '');
  const [whole, ...rest] = s.split('.');
  return rest.length ? `${whole}.${rest.join('').slice(0, 2)}` : whole;
};

// ─── ExpenseScreen ─────────────────────────────────────────────────────────────
const ExpenseScreen = ({ navigation, route }) => {
  // The screen runs to the bottom edge; this keeps the last button clear of the home bar / gesture line
  const bottomPad = useFooterPadding();
  const fabInsets = useSafeAreaInsets();
  const theme = useTheme();
  const user = route?.params?.user;
  useRizoNew(user?.user_id); // redraw when the server's answer arrives: canReadBills follows it

  const [view, setView] = useState('LIST');
  const [expenses, setExpenses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [expenseType, setExpenseType] = useState(null);
  const [expenseTypes, setExpenseTypes] = useState([]);
  const [expenseDate, setExpenseDate] = useState('');
  const [amount, setAmount] = useState('');
  const [remarks, setRemarks] = useState('');
  const [purpose, setPurpose] = useState('');
  const [vendor, setVendor] = useState('');
  const [attachedFiles, setAttachedFiles] = useState([]);
  // The attached bill being read / what was filled from it (services/BillReader.js)
  const [billRead, setBillRead] = useState(null);
  const readSeq = useRef(0);
  const formNow = useRef({ amount: '', date: '', vendor: '', type: '', remarks: '' });
  useEffect(() => { formNow.current = { amount, date: expenseDate, vendor, type: expenseType?.name || '', remarks }; });
  const typesNow = useRef([]);
  useEffect(() => { typesNow.current = expenseTypes; });
  const typeByName = (name) => typesNow.current.find((t) => t.name === name) || null;
  const [showSourceSheet, setShowSourceSheet] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const kept = useKeptList(); // the expenses on screen stay while they load again (edited by Bindhu 21-12-2026)
  const [alertCfg, setAlertCfg] = useState(null);

  const showAlert = (type, title, message, buttons) => setAlertCfg({ type, title, message, buttons });
  // Expenses not in the company's plan under plan control View only: the claims list only (components/PlanViewOnly.js)
  const viewOnly = usePlanViewOnly(user?.user_id, 'requests.expenses');
  // The expense date stays between the joining and last working dates (services/WorkPeriod.js)
  const limits = dateLimits(useWorkPeriod(user));
  const blockViewOnly = () => {
    if (!viewOnly) return false;
    showAlert('info', VIEW_ONLY_MESSAGE.title, VIEW_ONLY_MESSAGE.message);
    return true;
  };
  const [showTypePicker, setShowTypePicker] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showAuthPicker, setShowAuthPicker] = useState(false);
  const [showAppPicker, setShowAppPicker] = useState(false);
  // authBy / appBy hold the full selected person object: { key, name, emp_id }
  const [authBy, setAuthBy] = useState(null);
  const [appBy, setAppBy] = useState(null);
  const [authPersons, setAuthPersons] = useState([]);
  const [appPersons, setAppPersons] = useState([]);
  const [detailModal, setDetailModal] = useState(null);
  // The claim's attachment: a photo opens in the app, a PDF outside it (components/ImagePreview.js)
  const { open: openAttachment, viewer: attachmentViewer, busy: attachmentBusy } = useAttachmentOpener(() => showAlert('error', 'Error', 'Could not open attachment.'));
  const [removingExpenseId, setRemovingExpenseId] = useState(null);

  useEffect(() => {
    if (!user) navigation.reset({ index: 0, routes: [{ name: 'Splash' }] });
  }, [user, navigation]);

  const resetExpenseForm = () => {
    setExpenseType(null);
    setExpenseDate('');
    setAmount('');
    setRemarks('');
    setPurpose('');
    setVendor('');
    setAttachedFiles([]);
    readSeq.current += 1;
    setBillRead(null);
  };

  // iPhone swipe-back: Apply Expense / success go back to the Expense list, as Android's back button below
  const swipeBack = useSwipeBackToMainView(view === 'APPLY' || view === 'SUCCESS', () => setView('LIST'), 'LIST');
  useEffect(() => {
    const onBack = () => {
      // edited by Bindhu 18-12-2026: only while this is the page on screen (not under a page opened above it)
      if (!navigation.isFocused()) return false;
      if (view === 'APPLY' || view === 'SUCCESS') { setView('LIST'); return true; }
      return false;
    };
    const sub = BackHandler.addEventListener('hardwareBackPress', onBack);
    return () => sub.remove();
  }, [view, navigation]);

  if (!user) return null;

  const onRefresh = async () => {
    setRefreshing(true);
    await fetchExpenses();
    setRefreshing(false);
  };

  // Normalises both authorized_persons (emp_key) and approved_persons (key)
  // into a single { key, name, emp_id } shape so the picker behaves uniformly.
  const normalizePerson = (p) => ({
    key: String(p.key ?? p.emp_key ?? ''),
    name: (p.name || '').trim(),
    emp_id: p.emp_id || '',
  });

  const fetchExpenses = async () => {
    const load = kept.start('all');
    setLoading(load.isNew);
    try {
      const [expRes, typeRes, approverRes] = await Promise.all([
        axios.post(API_ENDPOINTS.GET_SUBMITTED_EXPENSES, { user_id: user.user_id }).catch(() => null),
        axios.post(API_ENDPOINTS.GET_EXPENSE_TYPES, { user_id: user.user_id }).catch(() => null),
        // GET like the Leave screen (the API answers GET); POST only as a fallback
        axios.get(`${API_ENDPOINTS.APPROVERS}?user_id=${encodeURIComponent(user.user_id)}`)
          .then(res => (res?.data?.success ? res : Promise.reject(new Error('approvers GET unsuccessful'))))
          .catch(() => axios.post(`${API_ENDPOINTS.APPROVERS}?user_id=${encodeURIComponent(user.user_id)}`, null))
          .catch(() => null),
      ]);

      if (!load.latest()) return;
      if (expRes?.data?.success && Array.isArray(expRes?.data?.data)) {
        setExpenses(expRes.data.data.filter(Boolean));
        load.loaded();
      } else if (expRes || load.isNew) { // no answer at all: the list on screen stays
        setExpenses([]);
        load.failed();
      }

      if (typeRes?.data?.success && Array.isArray(typeRes?.data?.data)) {
        const mappedTypes = typeRes.data.data.map(t => ({
          id: t.expense_type_pkey,
          name: t.expense_type_name
        }));
        setExpenseTypes(mappedTypes);
      }

      if (approverRes?.data?.success) {
        // No approving your own expense — compared case-insensitively
        const selfId = String(user.user_id || '').trim().toUpperCase();
        const isUsable = (p) => p.key && p.key !== '0' && String(p.emp_id).trim().toUpperCase() !== selfId;
        const auths = (approverRes.data.data?.authorized_persons || [])
          .map(normalizePerson)
          .filter(isUsable);
        const apps = (approverRes.data.data?.approved_persons || [])
          .map(normalizePerson)
          .filter(isUsable);
        setAuthPersons(auths);
        setAppPersons(apps);
        setAuthBy(prev => prev || auths[0] || null);
        setAppBy(prev => prev || apps[0] || null);
      }
    } catch (e) {
      console.log('Error fetching expenses:', e);
    } finally {
      if (load.latest()) setLoading(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      fetchExpenses();
      // Reset apply form view if returning from success
      if (view === 'SUCCESS') setView('LIST');
    }, [user])
  );

  // "Add file" asks where from: Photos (Photo Library) or Files (PDF / JPG)
  const pickFile = () => setShowSourceSheet(true);
  // iOS won't present the picker while the chooser sheet is still closing
  const afterSheet = (pick) => { setShowSourceSheet(false); setTimeout(pick, Platform.OS === 'ios' ? 450 : 0); };

  // The attached bill is read on the server and the empty Amount / Date / Vendor / Expense Type / Remarks are filled from it
  const readAttached = async (file) => {
    if (!file || !canReadBills(user)) return;
    const mine = ++readSeq.current;
    setBillRead({ status: 'reading' });
    try {
      const reading = await readBillFile(file);
      if (mine !== readSeq.current) return; // another bill was attached (or the form reset) meanwhile
      const plan = planBillFill(reading?.fields, formNow.current, typesNow.current.map((t) => t.name));
      if (plan.fill.amount) setAmount(plan.fill.amount);
      if (plan.fill.date) setExpenseDate(plan.fill.date);
      if (plan.fill.vendor) setVendor(plan.fill.vendor);
      if (plan.fill.type && typeByName(plan.fill.type)) setExpenseType(typeByName(plan.fill.type));
      if (plan.fill.remarks) setRemarks(plan.fill.remarks);
      setBillRead({
        status: 'done', filled: plan.filled, matched: plan.matched, suggestions: plan.suggestions, source: reading?.source,
        billNo: reading?.fields?.billNo?.value || null, gstin: reading?.fields?.gstin?.value || null,
      });
    } catch (e) {
      if (mine === readSeq.current) setBillRead({ status: 'failed', message: billReadError(e) });
    }
  };

  const applySuggestion = (sg) => {
    if (sg.key === 'amount') setAmount(sg.value);
    else if (sg.key === 'date') setExpenseDate(sg.value);
    else if (sg.key === 'vendor') setVendor(sg.value);
    else if (sg.key === 'type' && typeByName(sg.value)) setExpenseType(typeByName(sg.value));
    setBillRead((b) => (b && b.status === 'done'
      ? { ...b, filled: [...b.filled.filter((k) => k !== sg.key), sg.key], suggestions: b.suggestions.filter((x) => x.key !== sg.key) }
      : b));
  };

  const attach = (file) => {
    setAttachedFiles([file]);
    readAttached(file);
  };

  const removeAttachment = (i) => {
    setAttachedFiles((prev) => prev.filter((_, idx) => idx !== i));
    readSeq.current += 1;
    setBillRead(null);
  };

  const takePhoto = async () => {
    const res = await takePhotoAttachment();
    if (res.canceled) return;
    if (res.error) { showAlert('error', res.error.title, res.error.message); return; }
    if (res.file.size != null && res.file.size > MAX_ATTACHMENT_BYTES) {
      showAlert('warning', 'File Too Large', 'File exceeds the 5MB limit. Please take the photo again.');
      return;
    }
    attach(res.file);
  };

  const pickFromPhotos = async () => {
    const res = await pickPhotoAttachment();
    if (res.canceled) return;
    if (res.error) { showAlert('error', res.error.title, res.error.message); return; }
    if (res.file.size != null && res.file.size > MAX_ATTACHMENT_BYTES) {
      showAlert('warning', 'File Too Large', 'File exceeds the 5MB limit. Please select a smaller file.');
      return;
    }
    attach(res.file);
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
        if (!['image/jpeg', 'image/jpg', 'application/pdf'].includes(file.mimeType)) {
          showAlert('warning', 'Invalid File', 'Only JPG, JPEG, and PDF files are allowed.');
          return;
        }
        attach(file);
      }
    } catch (e) {
      showAlert('error', 'Error', 'Could not open file picker.');
    }
  };

  const handleRemoveExpense = (expense) => {
    if (blockViewOnly()) return;
    const expenseId = expense.emp_expenses_pkey;
    showAlert('warning', 'Remove Expense', 'Are you sure you want to remove this expense?', [
      { text: 'No', style: 'cancel' },
      {
        text: 'Yes, Remove', style: 'destructive', onPress: async () => {
          setRemovingExpenseId(expenseId);
          try {
            const res = await axios.post(API_ENDPOINTS.EXPENSE_REMOVE, { expense_id: String(expenseId), user_id: user.user_id });
            if (res.data?.success === 1 || res.data?.success === true) {
              setDetailModal(null);
              showAlert('success', 'Removed', 'Expense removed successfully.');
              setExpenses((prev) => prev.filter((x) => String(x.emp_expenses_pkey) !== String(expenseId)));
              fetchExpenses();
            } else {
              showAlert('error', 'Failed', res.data?.message || 'Could not remove expense.');
            }
          } catch (e) {
            showAlert('error', 'Error', 'Failed to remove expense. Please try again.');
          } finally {
            setRemovingExpenseId(null);
          }
        }
      },
    ]);
  };

  const submitExpense = async () => {
    if (blockViewOnly()) return;
    if (!expenseType) { showAlert('warning', 'Missing Type', 'Please select Expense Type'); return; }
    const amtNum = parseFloat(amount);
    if (!amount.trim() || isNaN(amtNum) || amtNum <= 0) { showAlert('warning', 'Invalid Amount', 'Amount must be greater than 0'); return; }
    if (!expenseDate) { showAlert('warning', 'Missing Date', 'Please select Date'); return; }
    if (!remarks.trim() && !purpose.trim()) { showAlert('warning', 'Missing Details', 'Please enter Remarks or Purpose'); return; }
    if (authPersons.length === 0) { showAlert('warning', 'No Authoriser Assigned', 'No authorised person is assigned. Please contact HR.'); return; }
    if (appPersons.length === 0) { showAlert('warning', 'No Approver Assigned', 'No approved person is assigned. Please contact HR.'); return; }
    if (!authBy) { showAlert('warning', 'Authorised By Required', 'Please select an authorised person.'); return; }
    if (!appBy) { showAlert('warning', 'Approved By Required', 'Please select an approved person.'); return; }

    setSubmitting(true);
    try {
      const affectedMonth = expenseDate;
      const formData = new FormData();
      formData.append('user_id', user.user_id);
      formData.append('expense_type', expenseType.id);
      formData.append('expense_date', expenseDate);
      formData.append('affected_month', affectedMonth);
      formData.append('expenses_amount', amount);
      formData.append('remarks', remarks);
      formData.append('purpose', purpose);
      formData.append('vendor', vendor.trim());
      formData.append('authorized_by', authBy?.key || '0');
      formData.append('approved_by', appBy?.key || '0');

      // Send attachment as a real multipart binary upload under the field
      // name `pimage` (matches backend's $request->getUploadedFiles()['pimage']).
      if (attachedFiles.length > 0) {
        const file = attachedFiles[0];
        const mime = file.mimeType || 'image/jpeg';
        formData.append('pimage', {
          uri: file.uri,
          name: file.name || `expense.${mime === 'application/pdf' ? 'pdf' : 'jpg'}`,
          type: mime,
        });
      }

      const res = await axios.post(API_ENDPOINTS.SUBMIT_EXPENSE, formData, { headers: { 'Content-Type': 'multipart/form-data' } });
      if (res.data?.success === 1 || res.data?.success === true) {
        setView('SUCCESS');
        NotificationManager.forceCheck().catch(() => {});
        resetExpenseForm();
      } else {
        showAlert('error', 'Notice', res.data?.message || 'Submission failed.');
      }
    } catch (e) {
      showAlert('error', 'Error', 'Failed to submit expense.\n' + e.message);
    } finally {
      setSubmitting(false);
    }
  };

  const resolvedStatus = (item) => {
    const s = (item.expense_status || '').trim().toLowerCase();
    if ((s === 'authorised' || s === 'authorized') && item.authorized_by && item.approved_by && item.authorized_by === item.approved_by) {
      return 'Approved';
    }
    return item.expense_status;
  };

  // A function, not a component: a component made inside the page is a new one at every change of the page, so every
  // card was taken away and drawn again (the cards blinked) — edited by Bindhu 21-12-2026
  const expenseCard = (item, key) => {
    const sc = statusColor(resolvedStatus(item));
    return (
      <TouchableOpacity key={key} onPress={() => setDetailModal(item)} activeOpacity={0.8} style={[c.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <View style={[c.sideBar, { backgroundColor: tintBg(sc.text, theme, sc.side) }]}>
          <Text onTint style={[c.sideText, { color: sc.text }]}>{(resolvedStatus(item) || 'Applied').toUpperCase()}</Text>
        </View>
        <View style={c.body}>
          <View style={c.row}>
            <View style={{ flex: 1 }}>
              <Text style={[c.title, { color: theme.text }]}>{item.expense_type_name || `Expense Type ${item.expense_type}`}</Text>
              <Text style={[c.date, { color: theme.textLight }]}>{dmy(item.expense_date)}</Text>
              <Text style={[c.remarks, { color: theme.textMuted }]} numberOfLines={1}>Remarks : {item.remarks || 'None'}</Text>
            </View>
            <View style={{ alignItems: 'flex-end', justifyContent: 'center' }}>
              <Text style={[c.amount, theme.isDark && { color: theme.info }]}>₹{(!isNaN(parseFloat(item.expenses_amount)) ? parseFloat(item.expenses_amount) : 0).toFixed(2)}</Text>
            </View>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={[s.container, { backgroundColor: theme.bg }]} edges={['top', 'left', 'right']}>
      {/* Create Expenses / the success page slide in from the right like other pages (edited by Bindhu 15-12-2026) */}
      <InnerPages pageKey={view} depth={view === 'LIST' ? 0 : view === 'SUCCESS' ? 2 : 1} swipeBack={swipeBack}>
      {view === 'LIST' && (
        <View style={{ flex: 1 }}>
          <Header title="Expenses" onBack={() => navigation.goBack()} theme={theme} />
          <ViewOnlyBar visible={viewOnly} />
          {loading ? (
            <ActivityIndicator size="large" color={iconColor(COLORS.primaryDeep, theme)} style={{ marginTop: 60 }} />
          ) : (
            <ScrollView contentContainerStyle={[s.scroll, { paddingBottom: bottomPad }]} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#4F46E5']} tintColor={'#4F46E5'} />}>
              {expenses.length === 0 ? (
                <View style={s.emptyWrap}>
                  <FileText color={theme.textMuted} size={48} style={{ marginBottom: 16 }} />
                  <Text style={{ color: theme.textMuted, fontWeight: '600' }}>No expenses submitted yet</Text>
                </View>
              ) : (
                expenses.map((exp, idx) => expenseCard(exp, exp.emp_expenses_pkey || String(idx)))
              )}
            </ScrollView>
          )}

          <TouchableOpacity style={[s.fab, { bottom: 24 + fabInsets.bottom }]} activeOpacity={0.8} onPress={() => { if (blockViewOnly()) return; resetExpenseForm(); setView('APPLY'); }}>
            <Plus color="#FFF" size={28} />
          </TouchableOpacity>
        </View>
      )}

      {view === 'APPLY' && (
        <View style={{ flex: 1 }}>
          <Header title="Create Expenses" onBack={() => setView('LIST')} theme={theme} />
          <KeyboardSafeView behavior={KEYBOARD_AVOID_BEHAVIOR} keyboardVerticalOffset={Platform.OS === 'ios' ? 20 : 0} style={{ flex: 1 }}>
            <ScrollView contentContainerStyle={[s.scroll, { paddingBottom: bottomPad }]} keyboardShouldPersistTaps="handled" keyboardDismissMode="none">

            {/* Bill first: attaching it fills Amount / Date / Vendor below (Rizo-new companies (the server decides: $doCompanyCodes)) */}
            <View style={s.fileBox}>
              <Text style={[s.label, { color: theme.textMuted }]}>Bill / Receipt</Text>
              {attachedFiles.length === 0 && (
                <>
                  <TouchableOpacity style={s.addFilesBtn} onPress={pickFile}>
                    <Paperclip color={iconColor(COLORS.primaryDeep, theme)} size={14} />
                    <Text style={s.addFilesText}> Add file  (JPG, JPEG, PDF)</Text>
                  </TouchableOpacity>
                  {canReadBills(user) && (
                    <Text style={[s.billHint, { color: theme.textMuted }]}>Attach the bill first: Amount, Date, Vendor, Expense Type and Remarks are filled from it.</Text>
                  )}
                </>
              )}

              {attachedFiles.length > 0 && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: moderateScale(12), overflow: 'visible', flexGrow: 0 }} contentContainerStyle={{ paddingTop: moderateScale(2), overflow: 'visible', alignItems: 'flex-start' }}>
                  {attachedFiles.map((f, i) => (
                    <FileThumbnail key={i} file={f} onRemove={() => removeAttachment(i)} />
                  ))}
                </ScrollView>
              )}

              {!!billRead && (
                <View style={[s.billNote, billRead.status === 'failed' ? s.billNoteBad : billRead.status === 'done' && (billRead.filled.length || (billRead.matched.length && !billRead.suggestions.length)) ? s.billNoteGood : { borderColor: theme.inputBorder }]}>
                  {billRead.status === 'reading' && (
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                      <ActivityIndicator size="small" color={iconColor(COLORS.primaryDeep, theme)} />
                      <Text style={[s.billNoteText, { color: theme.text, marginLeft: 8 }]}>Reading the bill…</Text>
                    </View>
                  )}
                  {billRead.status === 'failed' && <Text style={[s.billNoteText, { color: theme.text }]}>{billRead.message}</Text>}
                  {billRead.status === 'done' && (
                    <>
                      {billRead.filled.length > 0 && (
                        <Text style={[s.billNoteText, { color: theme.text }]}>
                          <Text style={{ fontWeight: '800' }}>Filled from the bill: </Text>
                          {billRead.filled.map((k) => BILL_LABELS[k]).join(', ')}. Please check before submitting.
                        </Text>
                      )}
                      {!billRead.filled.length && billRead.matched.length > 0 && (
                        <Text style={[s.billNoteText, { color: theme.text }]}>The bill matches what you entered: {billRead.matched.map((k) => BILL_LABELS[k]).join(', ')}.</Text>
                      )}
                      {!billRead.filled.length && !billRead.suggestions.length && !billRead.matched.length && (
                        <Text style={[s.billNoteText, { color: theme.text }]}>
                          {billRead.source === 'none' ? 'This PDF couldn’t be opened to read it. Please type the details, or attach a photo of it.' : 'Couldn’t find the details on this bill. Please type them.'}
                        </Text>
                      )}
                      {billRead.suggestions.map((sg) => (
                        <View key={sg.key} style={s.billSuggestion}>
                          <Text style={[s.billNoteText, { color: theme.text, flex: 1 }]}>
                            The bill may show {BILL_LABELS[sg.key]} <Text style={{ fontWeight: '800' }}>{sg.key === 'amount' ? `₹${sg.value}` : sg.value}</Text>
                          </Text>
                          <TouchableOpacity style={s.billUseBtn} onPress={() => applySuggestion(sg)} accessibilityLabel={`Use ${BILL_LABELS[sg.key]} from the bill`}>
                            <Text style={s.billUseText}>Use</Text>
                          </TouchableOpacity>
                        </View>
                      ))}
                      {!!(billRead.billNo || billRead.gstin) && (
                        <Text style={[s.billMeta, { color: theme.textMuted }]}>
                          {[billRead.billNo && `Bill no. ${billRead.billNo}`, billRead.gstin && `GSTIN ${billRead.gstin}`].filter(Boolean).join(' · ')}
                        </Text>
                      )}
                    </>
                  )}
                </View>
              )}
            </View>

            {/* Expense Type */}
            <View style={s.inputBox}>
              <Text style={[s.label, { color: theme.textMuted }]}>Expense Type *</Text>
              <TouchableOpacity style={[s.inputRow, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]} onPress={() => setShowTypePicker(true)}>
                <Text style={[s.inputVal, { color: theme.text }, !expenseType && { color: theme.textMuted }]}>{expenseType?.name || 'Select Type'}</Text>
                <ChevronDown color={theme.textMuted} size={16} />
              </TouchableOpacity>
            </View>

            {/* Amount */}
            <View style={s.inputBox}>
              <Text style={[s.label, { color: theme.textMuted }]}>Amount (₹) *</Text>
              <TextInput style={[s.inputRow, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder, color: theme.text }]} value={amount} onChangeText={(v) => setAmount(cleanAmount(v))} placeholder="e.g. 500" keyboardType="decimal-pad" inputAccessoryViewID={doneBarId('decimal-pad')} placeholderTextColor={theme.textMuted} maxLength={12} />
            </View>

            {/* Date */}
            <View style={s.inputBox}>
              <Text style={[s.label, { color: theme.textMuted }]}>Select Date *</Text>
              <TouchableOpacity style={[s.inputRow, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]} onPress={() => setShowDatePicker(true)}>
                <Text style={[s.inputVal, { color: theme.text }, !expenseDate && { color: theme.textMuted }]}>{expenseDate || 'YYYY-MM-DD'}</Text>
                <CalendarIcon color={theme.textMuted} size={16} />
              </TouchableOpacity>
            </View>

            {/* Vendor (the shop / company on the bill) */}
            <View style={s.inputBox}>
              <Text style={[s.label, { color: theme.textMuted }]}>Vendor</Text>
              <TextInput style={[s.inputRow, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder, color: theme.text }]} value={vendor} onChangeText={setVendor} placeholder="Shop / company name" placeholderTextColor={theme.textMuted} maxLength={100} />
            </View>

            {/* Authorised By */}
            <View style={s.inputBox}>
              <Text style={[s.label, { color: theme.textMuted }]}>Authorised By *</Text>
              {authPersons.length === 0 ? (
                <View style={[s.inputRow, { backgroundColor: theme.isDark ? '#D9770626' : '#FEF3C7', borderColor: '#D97706' }]}>
                  <Text style={[s.inputVal, { color: theme.isDark ? '#FCD34D' : '#92400E' }]}>Not assigned — contact HR</Text>
                </View>
              ) : authPersons.length === 1 ? (
                <View style={[s.inputRow, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]}>
                  <Text style={[s.inputVal, { color: theme.text }]}>{authBy?.name || 'Not Defined'}</Text>
                </View>
              ) : (
                <TouchableOpacity style={[s.inputRow, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]} onPress={() => setShowAuthPicker(true)}>
                  <Text style={[s.inputVal, { color: theme.text }, !authBy && { color: theme.textMuted }]}>{authBy?.name || 'Select Authoriser'}</Text>
                  <ChevronDown color={theme.textMuted} size={16} />
                </TouchableOpacity>
              )}
            </View>

            {/* Approved By */}
            <View style={s.inputBox}>
              <Text style={[s.label, { color: theme.textMuted }]}>Approved By *</Text>
              {appPersons.length === 0 ? (
                <View style={[s.inputRow, { backgroundColor: theme.isDark ? '#D9770626' : '#FEF3C7', borderColor: '#D97706' }]}>
                  <Text style={[s.inputVal, { color: theme.isDark ? '#FCD34D' : '#92400E' }]}>Not assigned — contact HR</Text>
                </View>
              ) : appPersons.length === 1 ? (
                <View style={[s.inputRow, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]}>
                  <Text style={[s.inputVal, { color: theme.text }]}>{appBy?.name || 'Not Defined'}</Text>
                </View>
              ) : (
                <TouchableOpacity style={[s.inputRow, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]} onPress={() => setShowAppPicker(true)}>
                  <Text style={[s.inputVal, { color: theme.text }, !appBy && { color: theme.textMuted }]}>{appBy?.name || 'Select Approver'}</Text>
                  <ChevronDown color={theme.textMuted} size={16} />
                </TouchableOpacity>
              )}
            </View>

            {/* Remarks */}
            <View style={s.inputBox}>
              <Text style={[s.label, { color: theme.textMuted }]}>Remarks *</Text>
              <TextInput style={[s.inputRow, s.textArea, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder, color: theme.text }]} value={remarks} onChangeText={setRemarks} multiline placeholder="Enter remarks..." placeholderTextColor={theme.textMuted} maxLength={50} />
            </View>

            {/* Purpose */}
            <View style={s.inputBox}>
              <Text style={[s.label, { color: theme.textMuted }]}>Purpose</Text>
              <TextInput style={[s.inputRow, s.textArea, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder, color: theme.text }]} value={purpose} onChangeText={setPurpose} multiline placeholder="Enter purpose..." placeholderTextColor={theme.textMuted} maxLength={50} />
            </View>

            <View style={{ flex: 1 }} />
            <TouchableOpacity style={[s.submitBtn, submitting && { opacity: 0.7 }]} onPress={submitExpense} disabled={submitting}>
              {submitting ? <ActivityIndicator color="#FFF" /> : <Text style={s.submitText}>SUBMIT REQUEST</Text>}
            </TouchableOpacity>

          </ScrollView>
          <KeyboardDoneBar />
        </KeyboardSafeView>
        </View>
      )}

      {view === 'SUCCESS' && (
        <View style={[s.successWrap, { backgroundColor: theme.bg }]}>
          <View style={[s.successCircle, { backgroundColor: theme.isDark ? '#14532D' : '#F0FDF4' }]}><CheckCircle color="#10B981" size={80} strokeWidth={2} /></View>
          <Text style={[s.successTitle, { color: theme.text }]}>Request Sent Successfully!</Text>
          <Text style={[s.successSub, { color: theme.textLight }]}>Your expense request has been sent successfully, We will get back to you shortly!</Text>
          <TouchableOpacity style={[s.goHomeBtn, { borderColor: theme.border }]} onPress={() => { setView('LIST'); fetchExpenses(); }}>
            <Text style={[s.goHomeText, { color: theme.text }]}>Go Back Home</Text>
          </TouchableOpacity>
        </View>
      )}
      </InnerPages>

      {/* Pickers */}
      <SelectionModal visible={showTypePicker} title="Select Expense Type" options={expenseTypes} selectedValue={expenseType?.id} labelKey="name" valueKey="id" onClose={() => setShowTypePicker(false)} onSelect={(t) => setExpenseType(t)} />
      <SelectionModal visible={showAuthPicker} title="Authorised By" options={authPersons} selectedValue={authBy?.key} labelKey="name" valueKey="key" onClose={() => setShowAuthPicker(false)} onSelect={setAuthBy} />
      <SelectionModal visible={showAppPicker} title="Approved By" options={appPersons} selectedValue={appBy?.key} labelKey="name" valueKey="key" onClose={() => setShowAppPicker(false)} onSelect={setAppBy} />

      <CalendarModal visible={showDatePicker} selectedDate={expenseDate} minDate={limits.minDate || user?.joining_date || undefined} maxDate={limits.maxDate} onClose={() => setShowDatePicker(false)} onConfirm={(d) => { setExpenseDate(d); setShowDatePicker(false); }} />

      {/* Detail Expanding Modal */}
      {detailModal && (
        <Modal visible={!!detailModal} transparent animationType="fade" onRequestClose={() => setDetailModal(null)} statusBarTranslucent>
          <TouchableOpacity style={[dm.overlay, { backgroundColor: theme.modalOverlay }]} activeOpacity={1} onPress={() => setDetailModal(null)}>
            <View style={[dm.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <View style={[dm.sideBar, { backgroundColor: statusColor(resolvedStatus(detailModal)).side }]}>
                <Text style={[dm.sideText, { color: statusColor(resolvedStatus(detailModal)).text }]}>{(resolvedStatus(detailModal) || 'Applied').toUpperCase()}</Text>
              </View>
              <View style={dm.body}>
                <Text style={[dm.title, { color: theme.text }]}>{detailModal.expense_type_name}</Text>
                <Text style={[dm.date, { color: theme.textLight }]}>{dmy(detailModal.expense_date)}</Text>

                <Text style={[dm.info, { color: theme.textLight }]}>Authorised By : {detailModal.authorized_name || detailModal.authorized_by || '-'}</Text>
                {!!detailModal.authorized_remarks && (
                  <Text style={[dm.remark, { color: theme.textMuted }]}>{detailModal.authorized_remarks}</Text>
                )}
                <Text style={[dm.info, { color: theme.textLight }]}>Approved By : {detailModal.approved_name || detailModal.approved_by || '-'}</Text>
                {!!detailModal.approved_remarks && (
                  <Text style={[dm.remark, { color: theme.textMuted }]}>{detailModal.approved_remarks}</Text>
                )}
                <Text style={[dm.info, { color: theme.textLight }]}>Remarks : {detailModal.remarks}</Text>

                {!!detailModal.image && (
                  <TouchableOpacity
                    style={[dm.fileChip, { backgroundColor: theme.cardSoft, borderColor: theme.border }]}
                    onPress={() => (isWebsiteUpload(detailModal.image)
                      // uploaded on the website: shown only behind its login, so fetched with the app's token
                      ? openAttachment(`${REVAMP_ORIGIN}${String(detailModal.image).trim()}`, detailModal.expense_type_name,
                        () => ExpenseAttachmentApi.download(detailModal.emp_expenses_pkey, attachmentCacheName(detailModal)))
                      : openAttachment(`${IMAGE_ROOT}/expense/${companyFolder(user.user_id)}/${detailModal.image}`, detailModal.expense_type_name))}
                    disabled={attachmentBusy}
                    activeOpacity={0.7}
                  >
                    {attachmentBusy
                      ? <ActivityIndicator size="small" color="#DC2626" style={{ marginRight: 6 }} />
                      : <FileText color="#DC2626" size={14} style={{ marginRight: 6 }} />}
                    <Text style={[dm.fileChipText, { color: theme.textLight }]}>View Attachment</Text>
                  </TouchableOpacity>
                )}

                <Text style={[dm.amountLabel, { color: theme.textLight }]}>Claimed Amount: <Text style={{ color: theme.text }}>₹{(!isNaN(parseFloat(detailModal.expenses_amount)) ? parseFloat(detailModal.expenses_amount) : 0).toFixed(2)}</Text></Text>

                {['applied', 'pending', 'p'].includes((detailModal.expense_status || '').toLowerCase()) && (
                  <TouchableOpacity
                    style={[dm.removeBtn, removingExpenseId === detailModal.emp_expenses_pkey && { opacity: 0.6 }]}
                    onPress={() => handleRemoveExpense(detailModal)}
                    disabled={removingExpenseId === detailModal.emp_expenses_pkey}
                    activeOpacity={0.75}
                  >
                    {removingExpenseId === detailModal.emp_expenses_pkey
                      ? <ActivityIndicator size="small" color="#DC2626" />
                      : <Text style={dm.removeBtnText}>Remove Expense</Text>}
                  </TouchableOpacity>
                )}
              </View>
            </View>
          </TouchableOpacity>
          {/* Inside this Modal so the photo shows on top of it */}
          {attachmentViewer}
        </Modal>
      )}

      <AttachmentSourceSheet
        visible={showSourceSheet}
        onCamera={() => afterSheet(takePhoto)}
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
  fab: { position: 'absolute', bottom: 24, right: 24, width: moderateScale(60), height: moderateScale(60), borderRadius: moderateScale(30), backgroundColor: COLORS.primaryDeep, justifyContent: 'center', alignItems: 'center', ...SHADOWS.medium },

  // Inputs
  inputBox: { marginBottom: moderateScale(16) },
  label: { fontSize: moderateScale(12), fontWeight: '600', color: '#9CA3AF', marginBottom: moderateScale(8), marginLeft: moderateScale(6) },
  inputRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E5E7EB', borderRadius: moderateScale(12), paddingHorizontal: moderateScale(16), height: moderateScale(50), color: '#111827' },
  inputVal: { fontSize: moderateScale(14), fontWeight: '600', color: COLORS.text, flex: 1 },
  textArea: { height: moderateScale(100), textAlignVertical: 'top', paddingTop: moderateScale(16), borderStyle: 'solid' }, // If it's active field we could tint border

  fileBox: { marginBottom: moderateScale(20), paddingHorizontal: 4 },
  billHint: { fontSize: moderateScale(11), marginLeft: moderateScale(6), marginTop: 2 },
  billNote: { marginTop: moderateScale(10), padding: moderateScale(10), borderRadius: moderateScale(10), borderWidth: 1 },
  billNoteGood: { borderColor: 'rgba(34,181,115,0.45)', backgroundColor: 'rgba(34,181,115,0.10)' },
  billNoteBad: { borderColor: 'rgba(220,38,38,0.35)', backgroundColor: 'rgba(220,38,38,0.07)' },
  billNoteText: { fontSize: moderateScale(12), lineHeight: moderateScale(18) },
  billSuggestion: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  billUseBtn: { marginLeft: 8, paddingHorizontal: moderateScale(12), paddingVertical: moderateScale(5), borderRadius: moderateScale(8), backgroundColor: COLORS.primaryDeep },
  billUseText: { color: '#FFF', fontWeight: '800', fontSize: moderateScale(12) },
  billMeta: { fontSize: moderateScale(11), marginTop: 4 },
  addFilesBtn: { flexDirection: 'row', alignItems: 'center', paddingVertical: moderateScale(8), alignSelf: 'flex-start' },
  addFilesText: { color: COLORS.primaryDeep, fontWeight: '700', fontSize: moderateScale(13) },
  addMoreThumb: { width: moderateScale(64), height: moderateScale(64), borderRadius: moderateScale(10), backgroundColor: '#F3F4F6', justifyContent: 'center', alignItems: 'center', borderWidth: 1.5, borderColor: '#D1D5DB', borderStyle: 'dashed' },
  addMorePlus: { fontSize: moderateScale(24), color: '#9CA3AF', fontWeight: '300' },

  submitBtn: { backgroundColor: COLORS.primaryDeep, height: moderateScale(60), borderRadius: moderateScale(30), justifyContent: 'center', alignItems: 'center', marginTop: moderateScale(16) },
  submitText: { color: '#FFF', fontWeight: '800', fontSize: moderateScale(14), letterSpacing: 1 },

  emptyWrap: { alignItems: 'center', marginTop: moderateScale(80) },

  // Success
  successWrap: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: moderateScale(40), backgroundColor: '#FFF' },
  successCircle: { width: moderateScale(140), height: moderateScale(140), borderRadius: moderateScale(70), backgroundColor: '#F0FDF4', justifyContent: 'center', alignItems: 'center', marginBottom: moderateScale(32) },
  successTitle: { fontSize: moderateScale(22), fontWeight: '900', color: COLORS.text, textAlign: 'center', marginBottom: moderateScale(14) },
  successSub: { fontSize: moderateScale(14), color: '#6B7280', textAlign: 'center', lineHeight: 22, marginBottom: moderateScale(50) },
  goHomeBtn: { width: '100%', height: moderateScale(54), borderRadius: moderateScale(30), borderWidth: 1, borderColor: '#E5E7EB', justifyContent: 'center', alignItems: 'center' },
  goHomeText: { color: COLORS.text, fontWeight: '800' },
});

const c = StyleSheet.create({
  card: { flexDirection: 'row', backgroundColor: '#FFF', borderRadius: moderateScale(16), marginBottom: moderateScale(12), overflow: 'hidden', ...SHADOWS.light, borderWidth: 1, borderColor: '#F3F4F6', height: moderateScale(86) },
  sideBar: { width: moderateScale(32), justifyContent: 'center', alignItems: 'center' },
  sideText: { fontSize: moderateScale(8), fontWeight: '900', letterSpacing: 1, transform: [{ rotate: '-90deg' }], width: moderateScale(80), textAlign: 'center' },
  body: { flex: 1, paddingHorizontal: moderateScale(16), paddingTop: moderateScale(14), paddingBottom: moderateScale(14), justifyContent: 'center' },
  row: { flexDirection: 'row' },
  title: { fontSize: moderateScale(13), fontWeight: '800', color: '#111827', marginBottom: 3 },
  date: { fontSize: moderateScale(11), color: '#6B7280', marginBottom: moderateScale(6), fontWeight: '500' },
  remarks: { fontSize: moderateScale(11), color: '#9CA3AF' },
  amount: { fontSize: moderateScale(15), fontWeight: '900', color: '#1D4ED8' }
});

const dm = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: moderateScale(24) },
  card: { flexDirection: 'row', backgroundColor: '#FFF', borderRadius: moderateScale(16), overflow: 'hidden', ...SHADOWS.medium, borderWidth: 1, borderColor: '#F3F4F6' },
  sideBar: { width: moderateScale(36), justifyContent: 'center', alignItems: 'center' },
  sideText: { fontSize: moderateScale(10), fontWeight: '900', letterSpacing: 2, transform: [{ rotate: '-90deg' }], width: moderateScale(140), textAlign: 'center' },
  body: { flex: 1, padding: moderateScale(20) },
  title: { fontSize: moderateScale(15), fontWeight: '800', color: '#111827', marginBottom: 4 },
  date: { fontSize: moderateScale(12), color: '#6B7280', marginBottom: moderateScale(16), fontWeight: '500' },
  info: { fontSize: moderateScale(12), color: '#4B5563', marginBottom: moderateScale(8), lineHeight: 18, fontWeight: '500' },
  remark: { fontSize: moderateScale(11), fontStyle: 'italic', marginTop: -moderateScale(4), marginBottom: moderateScale(8) },
  amountLabel: { fontSize: moderateScale(13), color: '#4B5563', fontWeight: '800', marginTop: moderateScale(16) },
  fileChip: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', marginTop: moderateScale(8), backgroundColor: '#F9FAFB', paddingHorizontal: moderateScale(10), paddingVertical: moderateScale(6), borderRadius: moderateScale(8), borderWidth: 1, borderColor: '#E5E7EB' },
  fileChipText: { fontSize: moderateScale(11), color: '#4B5563', fontWeight: '600' },
  removeBtn: { marginTop: moderateScale(20), borderWidth: 1.5, borderColor: '#DC2626', borderRadius: moderateScale(12), paddingVertical: moderateScale(12), alignItems: 'center', justifyContent: 'center' },
  removeBtnText: { fontSize: moderateScale(13), fontWeight: '800', color: '#DC2626', letterSpacing: 0.5 },
});

export default ExpenseScreen;

