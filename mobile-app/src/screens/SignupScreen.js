import { useState, useEffect, useRef } from 'react';
import {
  View, TouchableOpacity, StyleSheet,
  Platform,
  FlatList, StatusBar, Image, ActivityIndicator, Switch, BackHandler,
} from 'react-native';
import Modal from '../components/AppModal'; // closes by itself at sign-out
import { Text, TextInput, iconColor } from '../components/AppText';
import DateTimePicker from '@react-native-community/datetimepicker';
import CustomAlert from '../components/CustomAlert';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft, Trash2, ChevronRight, Camera, Check, ChevronDown } from 'lucide-react-native';
import axios from 'axios';
import * as ImagePicker from 'expo-image-picker';
import { SHADOWS, moderateScale, wp, hp, SCREEN_WIDTH as width, KEYBOARD_AVOID_BEHAVIOR } from '../components/Theme';
import KeyboardSafeView from '../components/KeyboardSafeView';
import ScrollView from '../components/KeyboardAwareScrollView'; // scrolls the focused field above the keyboard
import KeyboardDoneBar, { doneBarId, useKeyboardVisible } from '../components/KeyboardDoneBar';
import SignupExtraDetails, { EMPTY_SIGNUP_DETAILS, documentPayload, signupRows } from '../components/SignupExtraDetails';
import SignupScan from '../components/SignupScan';
import AttachmentSourceSheet from '../components/AttachmentSourceSheet';
import { useTheme } from '../components/ThemeContext';
import { useSwipeBackToMainView } from '../components/useSwipeBack';
import InnerPages from '../components/InnerPages';
import { API_ENDPOINTS } from '../constants/Config';
import { setSignupCompany, isSignupRizoNew } from '../services/SignupScan';
import {
  cfKey, fieldLabel, loadOfferValues, loadSignupFields, saveSignupValues, formatHint, cleanInput, inputMax, keyboardFor, capitalizeFor, valueError, dateText, isoDate,
} from '../services/AdditionalFields';

const MAX_DOB = (() => { const d = new Date(); d.setFullYear(d.getFullYear() - 18); return d; })();
const PURPLE = '#4A148C';
const PURPLE_BG = '#F5F0FF';

// ─── Floating Label Input ──────────────────────────────────────────────────────
const FloatInput = ({ label, value, onChangeText, keyboardType = 'default', secureTextEntry = false, maxLength, placeholder = '', validation, autoCapitalize }) => {
  const theme = useTheme();
  return (
  <View style={st.inputWrap}>
    <Text style={[st.floatLabel, { backgroundColor: theme.card, color: theme.textMuted }]}>{label}</Text>
    <TextInput
      style={[st.input, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.inputBorder }, (validation?.status === 'exists' || validation?.status === 'error') && { borderColor: '#DC2626' }, validation?.status === 'valid' && { borderColor: '#16A34A' }]}
      value={value}
      onChangeText={onChangeText}
      keyboardType={keyboardType}
      secureTextEntry={secureTextEntry}
      placeholder={placeholder}
      placeholderTextColor={theme.textMuted}
      maxLength={maxLength}
      returnKeyType="done"
      // names / places start each word with a capital; email, numbers and codes don't (an explicit prop wins)
      autoCapitalize={autoCapitalize || (keyboardType === 'default' && !secureTextEntry ? 'words' : 'none')}
      autoCorrect={false}
      inputAccessoryViewID={doneBarId(keyboardType)}
    />
    {validation?.status&& validation.status !== 'idle' && (
      <View style={st.vRow}>
        {validation.status === 'checking'
          ? <ActivityIndicator size="small" color={theme.textMuted} style={{ marginRight: 5 }} />
          : <Text style={validation.status === 'valid' ? st.vDotGreen : st.vDotRed}>●</Text>}
        <Text style={[st.vText, { color: theme.textLight }, validation.status === 'valid' && { color: '#16A34A' }, (validation.status === 'exists' || validation.status === 'error') && { color: '#DC2626' }, validation.status === 'checking' && { color: theme.textMuted }]}>
          {validation.status === 'checking' ? 'Checking...' : validation.message}
        </Text>
      </View>
    )}
  </View>
  );
};

// ─── Picker Row (dropdown trigger) ────────────────────────────────────────────
const PickerRow = ({ label, value, onPress }) => {
  const theme = useTheme();
  return (
  <View style={st.inputWrap}>
    <Text style={[st.floatLabel, { backgroundColor: theme.card, color: theme.textMuted }]}>{label}</Text>
    <TouchableOpacity style={[st.pickerRow, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]} onPress={onPress} activeOpacity={0.75}>
      <Text style={[st.pickerText, { color: theme.text }, !value && { color: theme.textMuted }]}>{value || `Select ${label}`}</Text>
      <ChevronDown color={theme.textMuted} size={18} />
    </TouchableOpacity>
  </View>
  );
};

// ─── Checkbox Row ──────────────────────────────────────────────────────────────
const CheckRow = ({ label, value, onToggle }) => {
  const theme = useTheme();
  return (
  <TouchableOpacity style={st.checkRow} onPress={onToggle} activeOpacity={0.75}>
    <View style={[st.checkBox, { backgroundColor: theme.card, borderColor: theme.border }, value && st.checkBoxActive]}>
      {value && <Check color="#FFF" size={13} strokeWidth={3} />}
    </View>
    <Text style={[st.checkLabel, { color: theme.text }]}>{label}</Text>
  </TouchableOpacity>
  );
};

// ─── Step Progress Bar ─────────────────────────────────────────────────────────
const StepBar = ({ current, total }) => {
  const theme = useTheme();
  return (
  <View style={st.stepBarRow}>
    {Array.from({ length: total }).map((_, i) => (
      <View
        key={i}
        style={[st.stepBarItem, { backgroundColor: theme.border }, i < current && st.stepBarActive, { marginRight: i < total - 1 ? 6 : 0 }]}
      />
    ))}
  </View>
  );
};

// ─── Simple Option Picker Modal ────────────────────────────────────────────────
const SimplePickerModal = ({ visible, title, options, selected, onClose, onSelect }) => {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
  <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
    <TouchableOpacity style={[st.modalOverlay, { backgroundColor: theme.sheetOverlay }]} activeOpacity={1} onPress={onClose}>
      <View style={[st.modalSheet, theme.sheetShadow, { backgroundColor: theme.card, paddingBottom: Math.max(moderateScale(24), insets.bottom + moderateScale(8)) }]}>
        <View style={[st.modalHandle, { backgroundColor: theme.border }]} />
        <Text style={[st.modalTitle, { color: theme.textMuted }]}>{title}</Text>
        <ScrollView style={{ maxHeight: Math.min(320, hp(40)) }}>
          {options.map((opt, i) => (
            <TouchableOpacity
              key={i}
              style={[st.countryItem, { borderBottomColor: theme.divider }]}
              onPress={() => { onSelect(opt); onClose(); }}
            >
              <Text style={[st.countryItemText, { color: theme.textLight }, selected === opt && st.countryItemActive]}>{opt}</Text>
              {selected === opt && <Check color={iconColor(PURPLE, theme)} size={18} />}
            </TouchableOpacity>
          ))}
        </ScrollView>
        <TouchableOpacity style={[st.modalCloseBtn, { borderColor: theme.border }]} onPress={onClose}>
          <Text style={[st.modalCloseText, { color: theme.text }]}>Cancel</Text>
        </TouchableOpacity>
      </View>
    </TouchableOpacity>
  </Modal>
  );
};

// ─── Country Picker Modal ──────────────────────────────────────────────────────
const CountryPickerModal = ({ visible, countries, selected, onClose, onSelect, title = 'Select Country', searchPlaceholder = 'Search country...' }) => {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const filtered = query.trim()
    ? countries.filter(c => c.country_name.toLowerCase().includes(query.toLowerCase()))
    : countries;
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      {/* The sheet rides above the keyboard while searching */}
      <KeyboardSafeView behavior={KEYBOARD_AVOID_BEHAVIOR} style={{ flex: 1 }}>
      <TouchableOpacity style={[st.modalOverlay, { backgroundColor: theme.sheetOverlay }]} activeOpacity={1} onPress={onClose}>
        <View style={[st.modalSheet, theme.sheetShadow, { backgroundColor: theme.card, maxHeight: '80%', paddingBottom: Math.max(moderateScale(24), insets.bottom + moderateScale(8)) }]}>
          <View style={[st.modalHandle, { backgroundColor: theme.border }]} />
          <Text style={[st.modalTitle, { color: theme.textMuted }]}>{title}</Text>
          <TextInput
            style={[st.countrySearch, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.inputBorder }]}
            placeholder={searchPlaceholder}
            placeholderTextColor={theme.textMuted}
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
            returnKeyType="search"
          />
          <FlatList
            data={filtered}
            keyExtractor={c => String(c.id)}
            // Shrinks (and scrolls) when the keyboard leaves less room, so Cancel stays on screen
            style={{ maxHeight: Math.min(320, hp(40)), flexShrink: 1 }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="none"
            ListEmptyComponent={<Text style={[st.countryItemText, { color: theme.textMuted, textAlign: 'center', paddingVertical: 20 }]}>{query ? 'No results found' : 'Loading countries…'}</Text>}
            renderItem={({ item: c }) => (
              <TouchableOpacity
                style={[st.countryItem, { borderBottomColor: theme.divider }]}
                onPress={() => { setQuery(''); onSelect(c); onClose(); }}
              >
                <Text style={[st.countryItemText, { color: theme.textLight }, selected?.id === c.id && st.countryItemActive]}>
                  {c.country_name}
                </Text>
                {selected?.id === c.id && <Check color={iconColor(PURPLE, theme)} size={18} />}
              </TouchableOpacity>
            )}
          />
          <TouchableOpacity style={[st.modalCloseBtn, { borderColor: theme.border }]} onPress={() => { setQuery(''); onClose(); }}>
            <Text style={[st.modalCloseText, { color: theme.text }]}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </TouchableOpacity>
      </KeyboardSafeView>
    </Modal>
  );
};

// ─── Welcome Slides ────────────────────────────────────────────────────────────
const SLIDES = [
  { id: '1', title: 'Transform your career', subtitle: 'Transform your career with a portable HR profile that travels with you! Streamline your info sharing securely', img: require('../../assets/signup/group.png') },
  { id: '2', title: 'Seamless Connections', subtitle: 'Enjoy seamless connections with instant profile sharing! Streamline your work life and elevate your experience!', img: require('../../assets/signup/group-1.png') },
  { id: '3', title: 'Document Management', subtitle: 'Streamline document management! Easily store and share important papers in one app.', img: require('../../assets/signup/illustration-3.png') },
];

// ─── SignupScreen ──────────────────────────────────────────────────────────────
const SignupScreen = ({ navigation }) => {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  // The white form card stops above the phone's own navigation bar (Back / Home / gesture line) instead of
  // scrolling behind it: its bottom padding is the bar's height, filled with the card colour. While the keyboard
  // is open it covers that bar, so no padding then (no empty strip above the keyboard).
  const keyboardOpen = useKeyboardVisible();
  const cardBottomPad = keyboardOpen ? 0 : insets.bottom;
  const [step, setStep] = useState(0);

  // edited by Bindhu 16-12-2026: the Login buttons go back to the Login page underneath (sign-up slides out to the
  // right, like Back). React Navigation 7's navigate opened a second Login from the right instead (user 2026-12-16),
  // as Forgot Password's Login button already does. popTo is not turned into a step back by the swipe-back hook.
  const backToLogin = () => (navigation.popTo ? navigation.popTo('Login') : navigation.navigate('Login'));

  // iPhone swipe-back: a later step goes back one step (keeping what was typed), as Android's back button below
  // the step prevStep goes back to (below): 3 → 1, else one step. Not on the "registered" page (step 8): its back
  // leaves sign-up (prevStep's goBack), and turning that into prevStep again went round and round on iPhone
  const swipeBack = useSwipeBackToMainView(step > 0 && step !== 8, () => prevStep(), step === 3 ? 1 : step - 1);
  useEffect(() => {
    const onBack = () => {
      if (step > 0) { prevStep(); return true; }
      return false;
    };
    const sub = BackHandler.addEventListener('hardwareBackPress', onBack);
    return () => sub.remove();
  }, [step]);

  const [loading, setLoading] = useState(false);
  const [carouselIndex, setCarouselIndex] = useState(0);
  const [slideW, setSlideW] = useState(width); // the welcome carousel's real width on screen (set by its onLayout)
  const [alertCfg, setAlertCfg] = useState(null);

  const showAlert = (type, title, message, buttons) =>
    setAlertCfg({ type, title, message, buttons });

  // Step 1
  const [email, setEmail] = useState('');
  const [companyCode, setCompanyCode] = useState('');
  // Optional: given to a candidate who accepted an offer letter. It ties this sign-up to that offer.
  const [offerId, setOfferId] = useState('');

  // Step 7 – Education, experience, family and documents (optional)
  const [extraDetails, setExtraDetails] = useState(EMPTY_SIGNUP_DETAILS);
  // Photos scanned on the earlier steps, offered in the Documents step so they are not taken twice (one per scan)
  const [scannedDocs, setScannedDocs] = useState([]);
  const [documentsFailed, setDocumentsFailed] = useState(0);
  const [submitNote, setSubmitNote] = useState('');

  // Step 3 – Personal
  const [name, setName] = useState('');
  const [mobileNo, setMobileNo] = useState('');
  const [dob, setDob] = useState('');
  const [dobDate, setDobDate] = useState(null);
  const [showDobPicker, setShowDobPicker] = useState(false);
  const [gender, setGender] = useState('');
  const [maritalStatus, setMaritalStatus] = useState('');
  const [bloodGroup, setBloodGroup] = useState('');
  const [showGenderPicker, setShowGenderPicker] = useState(false);
  const [showMaritalPicker, setShowMaritalPicker] = useState(false);
  const [showBloodPicker, setShowBloodPicker] = useState(false);
  const [photoUri, setPhotoUri] = useState(null);
  const [photoBase64, setPhotoBase64] = useState('');
  const [showPicModal, setShowPicModal] = useState(false);

  // Step 4 – Address
  const [address, setAddress] = useState({ house: '', line2: '', city: '', pincode: '', state: '', district: '' });
  const [addrCountry, setAddrCountry] = useState(null);
  const [showAddrCountryPicker, setShowAddrCountryPicker] = useState(false);

  // Step 5 – KYC
  const [aadhaarNumber, setAadhaarNumber] = useState('');
  const [panNumber, setPanNumber] = useState('');

  // Inline field validation
  const IDLE = { status: 'idle', message: '' };
  const [aadharV, setAadharV] = useState(IDLE);
  const [panV, setPanV] = useState(IDLE);
  const [uanV, setUanV] = useState(IDLE);
  const [pfV, setPfV] = useState(IDLE);
  const [esiV, setEsiV] = useState(IDLE);
  const [lwfV, setLwfV] = useState(IDLE);
  const [ifscV, setIfscV] = useState(IDLE);
  const vTimers = useRef({});

  const validateField = (key, endpoint, value, setV, minLen = 3) => {
    clearTimeout(vTimers.current[key]);
    if (!value || value.length < minLen) { setV(IDLE); return; }
    setV({ status: 'checking', message: '' });
    vTimers.current[key] = setTimeout(async () => {
      try {
        const res = await axios.post(endpoint, { company_code: companyCode, value }, { timeout: 8000 });
        if (res.data?.success === 1) {
          setV({ status: res.data.exists ? 'exists' : 'valid', message: res.data.message || '' });
        } else {
          setV(IDLE);
        }
      } catch (_) { setV(IDLE); }
    }, 800);
  };

  // Step 6 – Other Details
  const [guardianName, setGuardianName] = useState('');
  const [guardianRelation, setGuardianRelation] = useState('');
  const [bankName, setBankName] = useState('');
  const [branch, setBranch] = useState('');
  const [ifscCode, setIfscCode] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [esiNo, setEsiNo] = useState('');
  const [esiDispensary, setEsiDispensary] = useState('');
  const [pfNo, setPfNo] = useState('');
  const [uanNo, setUanNo] = useState('');
  const [prevMemberId, setPrevMemberId] = useState('');
  const [wpsId, setWpsId] = useState('');
  const [lwfRegNo, setLwfRegNo] = useState('');
  const [epsEligibility, setEpsEligibility] = useState(false);
  const [intlWorker, setIntlWorker] = useState(false);
  const [originCountry, setOriginCountry] = useState(null);
  const [showOriginCountryPicker, setShowOriginCountryPicker] = useState(false);
  const [physHandicap, setPhysHandicap] = useState(false);
  const [locomotive, setLocomotive] = useState(false);
  const [hearing, setHearing] = useState(false);
  const [visual, setVisual] = useState(false);

  // The numbers are checked the same way typed or scanned (components/SignupScan.js)
  const changeAadhaar = (t) => {
    const v = t.replace(/[^0-9]/g, '');
    setAadhaarNumber(v);
    if (v.length === 0) { clearTimeout(vTimers.current['aadhar']); setAadharV(IDLE); }
    else if (v.length < 12) { clearTimeout(vTimers.current['aadhar']); setAadharV({ status: 'error', message: 'Aadhaar must be exactly 12 digits!' }); }
    else { validateField('aadhar', API_ENDPOINTS.CHECK_AADHAR, v, setAadharV, 12); }
  };
  const changePan = (t) => {
    const v = t.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    setPanNumber(v);
    if (v.length === 0) {
      setPanV(IDLE);
    } else if (!/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(v)) {
      setPanV({ status: 'error', message: 'Invalid PAN format! (e.g. ABCDE1234F)' });
    } else {
      validateField('pan', API_ENDPOINTS.CHECK_PAN, v, setPanV, 10);
    }
  };
  const changeIfsc = (t) => {
    const v = t.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    setIfscCode(v);
    if (v.length === 0) setIfscV(IDLE);
    else if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(v)) setIfscV({ status: 'error', message: 'IFSC must be 11 characters, e.g. SBIN0001234' });
    else setIfscV({ status: 'valid', message: 'Looks good' });
  };
  const changeEsi = (t) => {
    const v = t.replace(/[^0-9]/g, '');
    setEsiNo(v);
    if (v.length === 0) { clearTimeout(vTimers.current['esi']); setEsiV(IDLE); }
    else if (v.length < 10) { clearTimeout(vTimers.current['esi']); setEsiV({ status: 'error', message: 'ESI must be exactly 10 digits!' }); }
    else validateField('esi', API_ENDPOINTS.CHECK_ESI, v, setEsiV);
  };
  const changeUan = (t) => {
    const v = t.replace(/[^0-9]/g, '');
    setUanNo(v);
    if (v.length === 0) { clearTimeout(vTimers.current['uan']); setUanV(IDLE); }
    else if (v.length < 12) { clearTimeout(vTimers.current['uan']); setUanV({ status: 'error', message: 'UAN must be exactly 12 digits!' }); }
    else validateField('uan', API_ENDPOINTS.CHECK_UAN, v, setUanV);
  };

  // Scanning: the sign-up's values now, and how a scanned value goes in
  const isoDob = dobDate ? `${dobDate.getFullYear()}-${String(dobDate.getMonth() + 1).padStart(2, '0')}-${String(dobDate.getDate()).padStart(2, '0')}` : '';
  const scanNow = {
    name, dob: isoDob, gender, aadhaar: aadhaarNumber, pan: panNumber, bankName, ifsc: ifscCode, account: accountNumber, uan: uanNo, esi: esiNo,
    house: address.house, line2: address.line2, city: address.city, district: address.district, state: address.state, pincode: address.pincode,
    guardianName, guardianRelation,
  };
  const isoToDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
  const scanAllow = (key, v) => key !== 'dob' || isoToDate(v) <= MAX_DOB; // the sign-up takes 18 and over only
  const scanFill = (v) => {
    if (v.name) setName(v.name.replace(/[^A-Za-z0-9.\s]/g, '').slice(0, 50));
    if (v.dob) { setDobDate(isoToDate(v.dob)); setDob(v.dob.split('-').reverse().join('-')); }
    if (v.gender) setGender(v.gender);
    if (v.aadhaar) changeAadhaar(v.aadhaar);
    if (v.pan) changePan(v.pan);
    if (v.bankName) setBankName(v.bankName.replace(/[^A-Za-z0-9\s.&-]/g, '').slice(0, 100));
    if (v.ifsc) changeIfsc(v.ifsc);
    if (v.account) setAccountNumber(v.account.replace(/[^0-9]/g, '').slice(0, 18));
    if (v.uan) changeUan(v.uan);
    if (v.esi) changeEsi(v.esi);
    // The Aadhaar's back: address, PIN and the S/O / W/O / C/O name — through the same character rules as typing
    const addr = {};
    if (v.house) addr.house = v.house.replace(/[^A-Za-z0-9\s,./#()-]/g, '').slice(0, 60);
    if (v.line2) addr.line2 = v.line2.replace(/[^A-Za-z0-9\s,./#()-]/g, '').slice(0, 60);
    if (v.city) addr.city = v.city.replace(/[^A-Za-z\s]/g, '').slice(0, 30);
    if (v.district) addr.district = v.district.replace(/[^A-Za-z\s]/g, '').slice(0, 50);
    if (v.state) addr.state = v.state.replace(/[^A-Za-z\s]/g, '').slice(0, 50);
    if (v.pincode) addr.pincode = v.pincode.replace(/[^0-9]/g, '').slice(0, 6);
    if (Object.keys(addr).length) {
      setAddress((a) => ({ ...a, ...addr }));
      // An Aadhaar address is in India
      if (!addrCountry) { const india = countries.find((c) => /^india$/i.test(String(c.country_name || '').trim())); if (india) setAddrCountry(india); }
    }
    if (v.guardianName) setGuardianName(v.guardianName.replace(/[^A-Za-z\s]/g, '').slice(0, 50));
    if (v.guardianRelation) setGuardianRelation(v.guardianRelation.replace(/[^A-Za-z\s]/g, '').slice(0, 100));
  };
  const keepScanned = (doc) => setScannedDocs((list) => [...list.filter((d) => d.scan !== doc.scan), doc]);
  const scanButton = (scan) => <SignupScan scan={scan} companyCode={companyCode} now={scanNow} onFill={scanFill} onDocument={keepScanned} allow={scanAllow} />;

  // Countries list
  const [countries, setCountries] = useState([]);

  // Additional Details: the company's own extra fields (website Company Profile > Additional Fields), for a company on
  // the new Rizo server. Built from the server's list (services/AdditionalFields.js), so new fields need no app build.
  const [extraFields, setExtraFields] = useState([]);
  const [extraValues, setExtraValues] = useState({});
  const [extraErrors, setExtraErrors] = useState({});
  const [offerValuesFor, setOfferValuesFor] = useState(''); // "company|offer" whose values were filled in
  const [extraPicker, setExtraPicker] = useState(null); // the dropdown field whose list is open
  const [extraDateField, setExtraDateField] = useState(null); // the date field whose calendar is open
  const [extraSaveFailed, setExtraSaveFailed] = useState(false);
  const setExtraValue = (f, raw) => {
    const v = f.field_type === 'text' || f.field_type === 'number' ? cleanInput(f, raw) : raw;
    setExtraValues((prev) => ({ ...prev, [cfKey(f)]: v }));
    setExtraErrors((prev) => ({ ...prev, [cfKey(f)]: valueError(f, v) }));
  };
  const renderExtraField = (f) => {
    const key = cfKey(f);
    const v = extraValues[key] || '';
    const err = extraErrors[key];
    const errorLine = err ? <Text style={[st.vText, { color: '#DC2626', marginTop: -6, marginBottom: 10 }]}>{err}</Text> : null;
    if (f.field_type === 'checkbox') {
      // edited by Bindhu 22-12-2026: the same gap below as the field boxes (st.inputWrap) — the next field's label sat on
      // the tick box's line (user 2026-12-22)
      return (
        <View key={key} style={{ marginBottom: moderateScale(20) }}>
          <CheckRow label={f.field_label} value={v === 'Y'} onToggle={() => setExtraValue(f, v === 'Y' ? '' : 'Y')} />
        </View>
      );
    }
    if (f.field_type === 'dropdown' || f.field_type === 'date') {
      return (
        <View key={key}>
          <PickerRow
            label={fieldLabel(f)}
            value={f.field_type === 'date' ? dateText(v) : v}
            onPress={() => (f.field_type === 'date' ? setExtraDateField(f) : setExtraPicker(f))}
          />
          {errorLine}
        </View>
      );
    }
    return (
      <FloatInput
        key={key}
        label={fieldLabel(f)}
        value={v}
        onChangeText={(t) => setExtraValue(f, t)}
        keyboardType={keyboardFor(f)}
        autoCapitalize={capitalizeFor(f)}
        placeholder={formatHint(f)}
        maxLength={inputMax(f)}
        validation={err ? { status: 'error', message: err } : undefined}
      />
    );
  };
  // Nothing here needs filling and nothing is filled: the last page can be skipped
  const canSkipExtras = extraFields.every((f) => !String(extraValues[cfKey(f)] || '').trim() && !(f.required && f.field_type !== 'checkbox'));
  const pickExtraDate = (date) => {
    const f = extraDateField;
    if (f && date) setExtraValue(f, isoDate(date));
  };

  const fetchCountries = async (code) => {
    try {
      const res = await axios.get(API_ENDPOINTS.GET_COUNTRIES_BY_CODE, {
        params: { company_code: code },
        timeout: 10000,
      });
      const ok = res.data?.success === 1 || res.data?.success === true || res.data?.success === '1';
      const raw = res.data?.data;
      // The server says whether this company is on the new Rizo server (photo upload, document reading)
      const flag = res.data?.rizo_new;
      const rizoNew = ok && (flag === 1 || flag === '1' || flag === true);
      setSignupCompany(code, rizoNew);
      // This company's Additional Details (only companies on the new server have them)
      if (rizoNew) {
        loadSignupFields(code).then(setExtraFields);
        // With an Offer ID: what HR already filled in on the offer, to confirm or correct. Anything typed stays.
        const offerCode = offerId.trim();
        if (offerCode && offerValuesFor !== `${code}|${offerCode}`) {
          loadOfferValues(code, offerCode).then((values) => {
            if (!Object.keys(values).length) return;
            setExtraValues((prev) => ({ ...values, ...Object.fromEntries(Object.entries(prev).filter(([, v]) => v)) }));
            setOfferValuesFor(`${code}|${offerCode}`);
          });
        }
      } else setExtraFields([]);
      if (ok && Array.isArray(raw) && raw.length > 0) {
        setCountries(raw.map(c => ({ id: c.id, country_name: c.country_name })));
      } else {
        console.warn('[fetchCountries] unexpected response:', JSON.stringify(res.data));
      }
    } catch (e) {
      console.warn('[fetchCountries] error:', e.message);
    }
  };

  // ── Step 1: Verify email + company code ──────────────────────────────────
  const handleStep1Submit = async () => {
    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    const offerCode = offerId.trim();
    // With an Offer ID the email can come from the offer.
    if (!companyCode.trim() || (!email.trim() && !offerCode)) {
      showAlert('error', 'Missing Details', 'Please enter your Company Code and Email to continue.');
      return;
    }
    if (email.trim() && !emailRegex.test(email.trim())) {
      showAlert('warning', 'Invalid Email', 'Please enter a valid email address (e.g. employee@gmail.com).');
      return;
    }
    if (offerCode && !/^OFR-[A-Z0-9]{6}$/.test(offerCode)) {
      showAlert('warning', 'Invalid Offer ID', 'An Offer ID looks like OFR-7K3QMX. Please check it, or leave it empty.');
      return;
    }
    setLoading(true);
    try {
      let emailToCheck = email.trim();
      if (offerCode) {
        const offerRes = await axios.post(API_ENDPOINTS.CHECK_OFFER_ID, {
          company_code: companyCode.trim(),
          offer_code: offerCode,
        });
        if (offerRes.data?.success !== true) {
          showAlert('error', 'Offer ID', offerRes.data?.message || 'This Offer ID could not be verified. Please check it and try again.');
          return;
        }
        // Fill in what HR already has; anything the person typed stays.
        const offer = offerRes.data.data || {};
        if (!emailToCheck && offer.email) {
          emailToCheck = offer.email;
          setEmail(offer.email);
        }
        if (offer.name) setName((v) => v || offer.name);
        if (offer.mobile) setMobileNo((v) => v || offer.mobile);
        setAddress((a) => ({
          ...a,
          house: a.house || (offer.address || '').slice(0, 60),
          district: a.district || (offer.district || '').replace(/[^A-Za-z\s]/g, '').slice(0, 30),
          state: a.state || (offer.state || '').replace(/[^A-Za-z\s]/g, '').slice(0, 30),
          pincode: a.pincode || (offer.pincode || '').replace(/\D/g, '').slice(0, 6),
        }));
      }
      const res = await axios.post(API_ENDPOINTS.CHECK_EMAIL_EXISTS, {
        company_code: companyCode.trim(),
        email: emailToCheck,
      });
      if (res.data) {
        const isSuccess = res.data.success === true || res.data.success === 1 || res.data.success === 'true';
        if (res.data.exists || res.data.data?.exists) {
          showAlert('warning', 'Account Exists', 'An account already exists with this email. Please try a different email or login.', [
            { text: 'Try Another', style: 'cancel' },
            { text: 'Login', style: 'destructive', onPress: backToLogin },
          ]);
        } else if (isSuccess) {
          fetchCountries(companyCode.trim());
          showAlert('success', offerCode ? 'Offer Verified' : 'Valid Email', offerCode ? 'Your offer is verified. We have filled in the details we already have.' : 'Your email has been verified successfully.', [
            { text: 'OK', onPress: () => setStep(3) },
          ]);
        } else {
          showAlert('error', 'Verification Failed', res.data.message || 'Please check your company code and email.');
        }
      } else {
        showAlert('error', 'Server Error', 'No response from server. Please try again.');
      }
    } catch (e) {
      const msg = e.response?.data?.message || e.message || 'Failed to verify. Please check your connection.';
      showAlert('error', 'Connection Error', msg);
    } finally {
      setLoading(false);
    }
  };

  // ── Step 6: Final submit ──────────────────────────────────────────────────
  const handleFinalSubmit = async () => {
    setLoading(true);
    try {
      // Format DOB as YYYY-MM-DD for the API
      const dobFormatted = dobDate
        ? `${dobDate.getFullYear()}-${String(dobDate.getMonth() + 1).padStart(2, '0')}-${String(dobDate.getDate()).padStart(2, '0')}`
        : dob;

      const payload = {
        company_code: companyCode,
        name: name,
        mobile_no: mobileNo,
        email: email,
        date_of_birth: dobFormatted,
        gender: gender,
        maritual_status: maritalStatus,
        blood: bloodGroup,
        country_id: addrCountry?.id || null,
        aadhar: aadhaarNumber,
        pan_no: panNumber,
        address: [address.house, address.line2, address.city].filter(Boolean).join(', '),
        pincode: address.pincode,
        district: address.district,
        state: address.state,
        guardian: guardianName,
        relation_guardian: guardianRelation,
        bank: bankName,
        bank_branch: branch,
        ifsc_code: ifscCode,
        account_no: accountNumber,
        esi: esiNo,
        esi_dispensary: esiDispensary,
        pf: pfNo,
        uan: uanNo,
        previous_member_id: prevMemberId,
        wps_code: wpsId,
        lwf_code: lwfRegNo,
        eps: epsEligibility ? 'Y' : 'N',
        international_worker: intlWorker ? 'Y' : 'N',
        // Country of origin only sent when international_worker = Y.
        country_origin: intlWorker && originCountry?.id ? originCountry.id : null,
        physical_handicap: physHandicap ? 'Y' : 'N',
        locomotive: physHandicap && locomotive ? 'Y' : 'N',
        hearing: physHandicap && hearing ? 'Y' : 'N',
        visual: physHandicap && visual ? 'Y' : 'N',
      };
      if (photoBase64) payload.profile_pic = `data:image/jpeg;base64,${photoBase64}`;
      if (offerId.trim()) payload.offer_code = offerId.trim();
      Object.assign(payload, signupRows(extraDetails));

      const res = await axios.post(API_ENDPOINTS.REGISTER, payload, { headers: { 'Content-Type': 'application/json' } });
      if (res.data?.success === 1 || res.data?.success === true) {
        // Company on the new Rizo server (the server says, see fetchCountries): the photo also goes to the website's own storage (rizo-revamp
        // api/mobile/signup/photo, checked with the PHP's upload token), which then points the Employee Joining
        // record at that copy, so it shows in Employee Joining / Onboarding. The copy the PHP saved on the old
        // server stays as the fallback: if this upload fails, that one still shows (through the v1 path).
        if (photoBase64 && isSignupRizoNew(companyCode) && res.data.upload_token) {
          setSubmitNote('Uploading photo...');
          try {
            await axios.post(API_ENDPOINTS.SIGNUP_PHOTO, {
              company_code: companyCode,
              emp_join_id: res.data.emp_join_id,
              upload_token: res.data.upload_token,
              image: `data:image/jpeg;base64,${photoBase64}`,
            }, { headers: { 'Content-Type': 'application/json' }, timeout: 60000 });
          } catch (e) {
            console.log('Signup photo upload failed; the old-server copy stays', e.message);
          }
        }
        // Additional Details go to the website, on the sign-up the PHP just made (checked with its upload token).
        const extraToSave = Object.fromEntries(
          extraFields.map((f) => [cfKey(f), String(extraValues[cfKey(f)] || '').trim()]).filter(([, v]) => v),
        );
        const offerShown = !!offerId.trim() && offerValuesFor === `${companyCode.trim()}|${offerId.trim()}`;
        if ((Object.keys(extraToSave).length || offerShown) && res.data.upload_token) {
          setSubmitNote('Saving additional details...');
          const extraError = await saveSignupValues({
            companyCode, empJoinId: res.data.emp_join_id, uploadToken: res.data.upload_token, values: extraToSave, offerShown,
          });
          if (extraError) { console.log('Additional details not saved', extraError); setExtraSaveFailed(true); }
        }
        // The sign-up is saved. Documents go one at a time, and one failing doesn't undo it.
        let failed = 0;
        for (const [i, doc] of extraDetails.documents.entries()) {
          setSubmitNote(`Uploading document ${i + 1} of ${extraDetails.documents.length}...`);
          try {
            const up = await axios.post(API_ENDPOINTS.SIGNUP_DOCUMENT, {
              company_code: companyCode,
              emp_join_id: res.data.emp_join_id,
              upload_token: res.data.upload_token,
              ...documentPayload(doc),
            }, { headers: { 'Content-Type': 'application/json' }, timeout: 120000 });
            if (up.data?.success !== 1) failed += 1;
          } catch (e) {
            failed += 1;
          }
        }
        setDocumentsFailed(failed);
        setStep(8);
      } else {
        showAlert('error', 'Submission Failed', res.data?.message || 'Could not complete signup. Please try again.');
      }
    } catch (e) {
      console.log('Signup error', e.message);
      showAlert('error', 'Error', 'Something went wrong. Please try again.');
    } finally {
      setSubmitNote('');
      setLoading(false);
    }
  };

  const nextStep = () => {
    if (step === 1) {
      handleStep1Submit();
    } else if (step === 3) {
      if (!name.trim()) { showAlert('warning', 'Name Required', 'Please enter your name to continue.'); return; }
      if (!/^\d{10,15}$/.test(mobileNo)) { showAlert('warning', 'Invalid Mobile', 'Mobile number must be 10 to 15 digits.'); return; }
      if (!dob.trim()) { showAlert('warning', 'DOB Required', 'Please enter your date of birth.'); return; }
      if (!gender) { showAlert('warning', 'Gender Required', 'Please select your gender.'); return; }
      setStep(4);
    } else if (step === 4) {
      if (!address.house.trim()) { showAlert('warning', 'Address Required', 'Please enter your house or flat address to continue.'); return; }
      if (address.pincode && !/^[1-9]\d{5}$/.test(address.pincode)) { showAlert('warning', 'Invalid PIN Code', 'PIN Code must be 6 digits.'); return; }
      if (!addrCountry) { showAlert('warning', 'Country Required', 'Please select your country to continue.'); return; }
      setStep(5);
    } else if (step === 5) {
      if (!aadhaarNumber.trim() || !/^\d{12}$/.test(aadhaarNumber)) {
        showAlert('warning', 'Aadhaar Required', 'Aadhaar must be exactly 12 digits.');
        return;
      }
      if (aadharV.status === 'exists') {
        showAlert('error', 'Aadhaar Already Registered', aadharV.message || 'This Aadhaar number is already registered. Please check and try again.');
        return;
      }
      if (aadharV.status === 'checking') {
        showAlert('info', 'Please Wait', 'Validating Aadhaar number, please wait a moment.');
        return;
      }
      // PAN is optional; validate format only if entered.
      if (panNumber.trim() && !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(panNumber)) {
        showAlert('warning', 'Invalid PAN', 'PAN must be in the format ABCDE1234F (5 letters, 4 digits, 1 letter).');
        return;
      }
      if (panV.status === 'exists') {
        showAlert('error', 'PAN Already Registered', panV.message || 'This PAN number is already registered.');
        return;
      }
      setStep(6);
    } else if (step === 6) {
      // All step-6 fields are optional, but if filled they must match format.
      if (ifscCode.trim() && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifscCode)) {
        showAlert('warning', 'Invalid IFSC', 'IFSC must be 11 characters, e.g. SBIN0001234.');
        return;
      }
      if (esiNo.trim() && !/^\d{10}$/.test(esiNo)) {
        showAlert('warning', 'Invalid ESI', 'ESI must be exactly 10 digits.');
        return;
      }
      if (esiV.status === 'exists') {
        showAlert('error', 'ESI Already Registered', esiV.message || 'This ESI number is already registered.');
        return;
      }
      if (pfV.status === 'exists') {
        showAlert('error', 'PF Already Registered', pfV.message || 'This PF number is already registered.');
        return;
      }
      if (uanNo.trim() && !/^\d{12}$/.test(uanNo)) {
        showAlert('warning', 'Invalid UAN', 'UAN must be exactly 12 digits.');
        return;
      }
      if (uanV.status === 'exists') {
        showAlert('error', 'UAN Already Registered', uanV.message || 'This UAN number is already registered.');
        return;
      }
      if (lwfRegNo.trim() && !/^[A-Za-z0-9]{5,15}$/.test(lwfRegNo)) {
        showAlert('warning', 'Invalid LWF', 'LWF must be 5-15 alphanumeric characters.');
        return;
      }
      if (lwfV.status === 'exists') {
        showAlert('error', 'LWF Already Registered', lwfV.message || 'This LWF number is already registered.');
        return;
      }
      setStep(7);
    } else if (step === 7) {
      // Additional Details: a mandatory one must be filled, a filled-in value must fit its field
      const extraErrs = Object.fromEntries(extraFields.map((f) => [cfKey(f), valueError(f, extraValues[cfKey(f)])]));
      const firstExtraError = Object.values(extraErrs).find(Boolean);
      if (firstExtraError) {
        setExtraErrors(extraErrs);
        showAlert('warning', 'Check Additional Details', firstExtraError);
        return;
      }
      handleFinalSubmit();
    }
  };

  const prevStep = () => {
    if (step === 3) setStep(1);
    else if (step === 4) setStep(3);
    else if (step === 5) setStep(4);
    else if (step === 6) setStep(5);
    else if (step === 7) setStep(6);
    else if (step === 1) setStep(0);
    else navigation.goBack();
  };

  const afterPicSheet = (pick) => { setShowPicModal(false); setTimeout(pick, Platform.OS === 'ios' ? 450 : 0); };
  const pickImage = async (useCamera = false) => {
    const { status } = useCamera
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') { showAlert('error', 'Permission Denied', 'Camera or gallery access is required.'); return; }
    const result = useCamera
      ? await ImagePicker.launchCameraAsync({ allowsEditing: true, aspect: [1, 1], quality: 0.6, base64: true })
      : await ImagePicker.launchImageLibraryAsync({ allowsEditing: true, aspect: [1, 1], quality: 0.6, base64: true });
    if (!result.canceled) {
      const asset = result.assets[0];
      if (asset.fileSize && asset.fileSize > 5 * 1024 * 1024) {
        showAlert('warning', 'File Too Large', 'The selected image exceeds the 5MB limit. Please choose a smaller image.');
        return;
      }
      setPhotoUri(asset.uri);
      setPhotoBase64(asset.base64);
      setShowPicModal(false);
    }
  };

  const getStepNum = () => {
    if (step === 3) return 1;
    if (step === 4) return 2;
    if (step === 5) return 3;
    if (step === 6) return 4;
    if (step === 7) return 5;
    return 0;
  };

  // Each step slides in from the right like other pages; Back slides it out to the right (edited by Bindhu 15-12-2026)
  const page = (el) => <InnerPages pageKey={step} depth={step} swipeBack={swipeBack}>{el}</InnerPages>;

  // ════════════════════════════════════════════════════════════════════════════
  // ── STEP 0: WELCOME CAROUSEL
  // ════════════════════════════════════════════════════════════════════════════
  if (step === 0) {
    return page(
      <View style={[st.container, { backgroundColor: theme.bg }]}>
        <StatusBar barStyle={theme.statusBarStyle} backgroundColor={theme.bg} />
        {/* Each slide is exactly as wide as the list on screen (measured), not the width read when the app started:
            on some Android phones those differ, and the next slide showed at the side while paging. */}
        <FlatList
          data={SLIDES}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onLayout={e => { const w = Math.round(e.nativeEvent.layout.width); if (w > 0 && w !== slideW) setSlideW(w); }}
          getItemLayout={(_, i) => ({ length: slideW, offset: slideW * i, index: i })}
          onMomentumScrollEnd={e => setCarouselIndex(Math.round(e.nativeEvent.contentOffset.x / slideW))}
          renderItem={({ item }) => (
            <View style={{ width: slideW }}>
              <View style={[st.carouselTop, { backgroundColor: theme.bg }]}>
                <Image source={item.img} style={st.carouselImg} resizeMode="contain" />
              </View>
              <View style={[st.carouselCard, { backgroundColor: theme.card, paddingBottom: Math.max(moderateScale(36), insets.bottom + moderateScale(16)) }]}>
                <View style={st.dotRow}>
                  {SLIDES.map((_, i) => (
                    <View key={i} style={[st.dot, { backgroundColor: theme.border }, carouselIndex === i && st.dotActive]} />
                  ))}
                </View>
                <Text style={[st.slideTitle, { color: theme.text }]}>{item.title}</Text>
                <Text style={[st.slideSub, { color: theme.textLight }]}>{item.subtitle}</Text>
                <TouchableOpacity style={st.getStartedBtn} onPress={() => setStep(1)}>
                  <Text style={st.getStartedText}>Get Started</Text>
                  <ChevronRight color="#FFF" size={20} />
                </TouchableOpacity>
              </View>
            </View>
          )}
          keyExtractor={i => i.id}
        />
      </View>
    );
  }

  // ════════════════════════════════════════════════════════════════════════════
  // ── STEP 1: EMAIL + COMPANY CODE
  // ════════════════════════════════════════════════════════════════════════════
  if (step === 1) {
    return page(
      <View style={[st.container, { backgroundColor: theme.bg }]}>
        <StatusBar barStyle={theme.statusBarStyle} backgroundColor={theme.bg} />
        <CustomAlert config={alertCfg} onClose={() => setAlertCfg(null)} />
        <KeyboardSafeView behavior={KEYBOARD_AVOID_BEHAVIOR} keyboardVerticalOffset={Platform.OS === 'ios' ? 20 : 0} style={{ flex: 1 }}>
          <View style={[st.step1Top, { backgroundColor: theme.bg }]}>
            <TouchableOpacity onPress={prevStep} style={[st.backBtnLight, { top: insets.top + 8 }]}>
              <ChevronLeft color={theme.isDark ? theme.text : PURPLE} size={28} />
            </TouchableOpacity>
            <Image source={require('../../assets/signup/group.png')} style={st.step1Img} resizeMode="contain" />
          </View>
          <View style={[st.bottomCard, { backgroundColor: theme.card, paddingBottom: cardBottomPad }]}>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: moderateScale(28) }} keyboardShouldPersistTaps="handled" keyboardDismissMode="none">
              <Text style={[st.cardTitle, { color: theme.text }]}>Hello,</Text>
              <Text style={[st.cardSub, { color: theme.textLight }]}>Enter your details to continue</Text>
              <View style={{ marginTop: 28 }}>
                <FloatInput label="Company Code *" value={companyCode} onChangeText={t => setCompanyCode(t.replace(/[^A-Za-z0-9]/g, '').toUpperCase())} placeholder="ABCD" maxLength={50} />
              </View>
              <FloatInput label="Offer ID (if you have one)" value={offerId} onChangeText={t => setOfferId(t.replace(/[^A-Za-z0-9-]/g, '').toUpperCase())} autoCapitalize="characters" placeholder="OFR-XXXXXX" maxLength={10} />
              <FloatInput label="Email ID *" value={email} onChangeText={t => setEmail(t.replace(/[^a-zA-Z0-9@._-]/g, '').toLowerCase())} keyboardType="email-address" autoCapitalize="none" placeholder="employee@gmail.com" maxLength={100} />
              <TouchableOpacity style={st.nextBtn} onPress={nextStep} disabled={loading}>
                {loading ? <ActivityIndicator color="#FFF" /> : (
                  <>
                    <Text style={st.nextBtnText}>Continue</Text>
                    <ChevronRight color="#FFF" size={20} />
                  </>
                )}
              </TouchableOpacity>
              <TouchableOpacity style={st.loginLink} onPress={backToLogin}>
                <Text style={[st.loginLinkText, { color: theme.textLight }]}>Already have an account? <Text style={[st.loginLinkBold, { color: theme.primary }]}>Login</Text></Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        <KeyboardDoneBar />
        </KeyboardSafeView>
      </View>
    );
  }

  // ════════════════════════════════════════════════════════════════════════════
  // ── STEP 8: SUCCESS
  // ════════════════════════════════════════════════════════════════════════════
  if (step === 8) {
    return page(
      <SafeAreaView style={[st.container, { justifyContent: 'center', alignItems: 'center', backgroundColor: theme.bg }]}>
        <StatusBar barStyle={theme.statusBarStyle} backgroundColor={theme.bg} />
        <View style={st.successCircle}>
          <Check color="#FFF" size={44} strokeWidth={3} />
        </View>
        <Text style={[st.successTitle, { color: theme.text }]}>Profile Complete!</Text>
        <Text style={[st.successSub, { color: theme.textLight }]}>Your account has been created successfully. You can now login.</Text>
        {extraSaveFailed && (
          <Text style={[st.successSub, { color: theme.textLight, marginTop: 10 }]}>Your additional details could not be saved. Please give them to HR.</Text>
        )}
        {documentsFailed > 0 && (
          <Text style={[st.successSub, { color: theme.textLight, marginTop: 10 }]}>{documentsFailed === 1 ? '1 document' : `${documentsFailed} documents`} could not be uploaded. Please give it to HR.</Text>
        )}
        <TouchableOpacity style={[st.nextBtn, { width: width - 80, marginTop: 40 }]} onPress={backToLogin}>
          <Text style={st.nextBtnText}>Go to Login</Text>
          <ChevronRight color="#FFF" size={20} />
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  // ════════════════════════════════════════════════════════════════════════════
  // ── STEPS 3 / 4 / 5 / 6  —  purple top + white card bottom
  // ════════════════════════════════════════════════════════════════════════════
  return page(
    <SafeAreaView style={[st.container, { backgroundColor: theme.bg }]} edges={['top']}>
      <StatusBar barStyle={theme.statusBarStyle} backgroundColor={theme.bg} />

      {/* ── PURPLE TOP SECTION ── */}
      <View style={[st.dataTop, { backgroundColor: theme.bg }]}>
        <View style={st.dataTopBar}>
          <TouchableOpacity onPress={prevStep} style={st.dataBackBtn}>
            <ChevronLeft color={theme.isDark ? theme.text : PURPLE} size={28} />
          </TouchableOpacity>
          <StepBar current={getStepNum()} total={5} />
          <Text style={[st.stepCount, { color: theme.isDark ? theme.text : PURPLE }]}>{getStepNum()} / 5</Text>
        </View>

        <View style={st.dataTopCenter}>
          {step === 3 && (
            <>
              <TouchableOpacity onPress={() => setShowPicModal(true)} style={st.avatarPickerWrap} activeOpacity={0.85}>
                {photoUri ? (
                  <Image source={{ uri: photoUri }} style={st.avatarImg} />
                ) : (
                  <View style={st.avatarPlaceholder}>
                    <Image source={require('../../assets/signup/placeholdermen.jpeg')} style={{ width: 110, height: 110, borderRadius: 55 }} resizeMode="cover" />
                  </View>
                )}
                <View style={st.camBadge}>
                  <Camera color="#FFF" size={14} />
                </View>
              </TouchableOpacity>
              <Text style={[st.avatarHint, { color: theme.isDark ? theme.textLight : '#6D28D9' }]}>{photoUri ? 'Tap to change photo' : 'Tap to add profile photo'}</Text>
            </>
          )}
          {step === 4 && <Image source={require('../../assets/signup/group-1.png')} style={st.topIllustration} resizeMode="contain" />}
          {step === 5 && <Image source={require('../../assets/signup/illustration-3.png')} style={st.topIllustration} resizeMode="contain" />}
          {(step === 6 || step === 7) && <Image source={require('../../assets/signup/group-1.png')} style={st.topIllustration} resizeMode="contain" />}
        </View>
      </View>

      {/* ── WHITE CARD BOTTOM ── */}
      <KeyboardSafeView behavior={KEYBOARD_AVOID_BEHAVIOR} keyboardVerticalOffset={Platform.OS === 'ios' ? 20 : 0} style={{ flex: 1 }}>
        <View style={[st.bottomCard, { backgroundColor: theme.card, paddingBottom: cardBottomPad }]}>
          <ScrollView contentContainerStyle={st.cardScroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} keyboardDismissMode="none">

            {/* ══ STEP 3 — PERSONAL DETAILS ══ */}
            {step === 3 && (
              <>
                <Text style={[st.cardTitle, { color: theme.text }]}>Personal Details</Text>
                <Text style={[st.cardSub, { color: theme.textLight }]}>Let's start with your basic information</Text>
                {scanButton('aadhaar')}
                <FloatInput label="Name *" value={name} onChangeText={t => setName(t.replace(/[^A-Za-z0-9.\s]/g, ''))} placeholder="Employee Name" maxLength={50} />
                <FloatInput label="Mobile Number *" value={mobileNo} onChangeText={t => setMobileNo(t.replace(/[^0-9]/g, ''))} keyboardType="number-pad" placeholder="Mobile Number" maxLength={15} />
                <PickerRow label="Date of Birth *" value={dob || ''} onPress={() => setShowDobPicker(true)} />
                <PickerRow label="Gender *" value={gender} onPress={() => setShowGenderPicker(true)} />
                <PickerRow label="Marital Status" value={maritalStatus} onPress={() => setShowMaritalPicker(true)} />
                <PickerRow label="Blood Group" value={bloodGroup} onPress={() => setShowBloodPicker(true)} />
                <TouchableOpacity style={[st.nextBtn, { marginTop: 24 }]} onPress={nextStep} disabled={loading}>
                  {loading ? <ActivityIndicator color="#FFF" /> : <><Text style={st.nextBtnText}>Continue</Text><ChevronRight color="#FFF" size={20} /></>}
                </TouchableOpacity>
              </>
            )}

            {/* ══ STEP 4 — ADDRESS DETAILS ══ */}
            {step === 4 && (
              <>
                <Text style={[st.cardTitle, { color: theme.text }]}>Address Details</Text>
                <Text style={[st.cardSub, { color: theme.textLight }]}>This information will be used for official records</Text>
                {scanButton('aadhaarBack')}
                <FloatInput label="House / Flat Name *" value={address.house} onChangeText={t => setAddress({ ...address, house: t.replace(/[^A-Za-z0-9\s,./#()-]/g, '') })} placeholder="Flat 12A, Sunshine Apt" maxLength={60} />
                <FloatInput label="Address Line 2 (Optional)" value={address.line2} onChangeText={t => setAddress({ ...address, line2: t.replace(/[^A-Za-z0-9\s,./#()-]/g, '') })} placeholder="Near City Mall" maxLength={60} />
                <View style={st.inputRow}>
                  <View style={{ flex: 1, marginRight: 10 }}>
                    <FloatInput label="City" value={address.city} onChangeText={t => setAddress({ ...address, city: t.replace(/[^A-Za-z\s]/g, '') })} placeholder="Mumbai" maxLength={30} />
                  </View>
                  <View style={{ width: 120 }}>
                    <FloatInput label="Pin Code" value={address.pincode} onChangeText={t => setAddress({ ...address, pincode: t.replace(/[^0-9]/g, '') })} keyboardType="number-pad" placeholder="400001" maxLength={6} />
                  </View>
                </View>
                <FloatInput label="District" value={address.district} onChangeText={t => setAddress({ ...address, district: t.replace(/[^A-Za-z\s]/g, '') })} placeholder="District" maxLength={50} />
                <FloatInput label="State" value={address.state} onChangeText={t => setAddress({ ...address, state: t.replace(/[^A-Za-z\s]/g, '') })} placeholder="Maharashtra" maxLength={50} />
                <PickerRow label="Country *" value={addrCountry?.country_name} onPress={() => setShowAddrCountryPicker(true)} />
                <TouchableOpacity style={[st.nextBtn, { marginTop: 24 }]} onPress={nextStep} disabled={loading}>
                  {loading ? <ActivityIndicator color="#FFF" /> : <><Text style={st.nextBtnText}>Continue</Text><ChevronRight color="#FFF" size={20} /></>}
                </TouchableOpacity>
              </>
            )}

            {/* ══ STEP 5 — KYC (Aadhaar Number only) ══ */}
            {step === 5 && (
              <>
                <Text style={[st.cardTitle, { color: theme.text }]}>KYC Details</Text>
                <Text style={[st.cardSub, { color: theme.textLight }]}>Enter your Aadhaar card number</Text>
                {scanButton('aadhaar')}
                <FloatInput
                  label="Aadhaar Number *"
                  value={aadhaarNumber}
                  onChangeText={changeAadhaar}
                  keyboardType="number-pad"
                  placeholder="XXXX XXXX XXXX"
                  maxLength={12}
                  validation={aadharV}
                />
                {scanButton('pan')}
                <FloatInput
                  label="PAN Number"
                  value={panNumber}
                  onChangeText={changePan}
                  placeholder="ABCDE1234F"
                  maxLength={10}
                  validation={panV}
                />
                <TouchableOpacity style={[st.nextBtn, { marginTop: 24 }]} onPress={nextStep} disabled={loading}>
                  {loading ? <ActivityIndicator color="#FFF" /> : <><Text style={st.nextBtnText}>Continue</Text><ChevronRight color="#FFF" size={20} /></>}
                </TouchableOpacity>
                <Text style={[st.skipNote, { color: theme.textMuted }]}>You can update your documents later from your profile.</Text>
              </>
            )}

            {/* ══ STEP 6 — OTHER DETAILS ══ */}
            {step === 6 && (
              <>
                <Text style={[st.cardTitle, { color: theme.text }]}>Other Details</Text>
                <Text style={[st.cardSub, { color: theme.textLight }]}>Enter your details to complete signup to Rizo</Text>

                {/* Guardian */}
                <View style={[st.toggleCard, { backgroundColor: theme.cardSoft, borderColor: theme.border }]}>
                  <Text style={[st.toggleLabel, { color: theme.text, marginBottom: 14 }]}>Guardian Details</Text>
                  <FloatInput label="Guardian Name" value={guardianName} onChangeText={t => setGuardianName(t.replace(/[^A-Za-z\s]/g, ''))} placeholder="Guardian Name" maxLength={50} />
                  <FloatInput label="Relation" value={guardianRelation} onChangeText={t => setGuardianRelation(t.replace(/[^A-Za-z\s]/g, ''))} placeholder="Father / Mother / Spouse" maxLength={100} />
                </View>

                {/* Bank */}
                <View style={[st.toggleCard, { backgroundColor: theme.cardSoft, borderColor: theme.border }]}>
                  <Text style={[st.toggleLabel, { color: theme.text, marginBottom: 14 }]}>Bank Details</Text>
                  {scanButton('bank')}
                  <FloatInput label="Bank Name" value={bankName} onChangeText={t => setBankName(t.replace(/[^A-Za-z0-9\s.&-]/g, ''))} placeholder="Bank Name" maxLength={100} />
                  <FloatInput label="Branch" value={branch} onChangeText={t => setBranch(t.replace(/[^A-Za-z0-9\s.&-]/g, ''))} placeholder="Branch" maxLength={100} />
                  <FloatInput label="IFSC Code" value={ifscCode} onChangeText={changeIfsc} placeholder="SBIN0001234" maxLength={11} validation={ifscV} />
                  <FloatInput label="Account Number" value={accountNumber} onChangeText={t => setAccountNumber(t.replace(/[^0-9]/g, ''))} keyboardType="number-pad" placeholder="Account Number" maxLength={18} />
                </View>

                {/* HR / Compliance */}
                <View style={[st.toggleCard, { backgroundColor: theme.cardSoft, borderColor: theme.border }]}>
                  <Text style={[st.toggleLabel, { color: theme.text, marginBottom: 14 }]}>HR &amp; Compliance</Text>
                  {scanButton('uan')}
                  {scanButton('esi')}
                  <View style={st.inputRow}>
                    <View style={{ flex: 1, marginRight: 10 }}>
                      <FloatInput label="ESI No" value={esiNo} onChangeText={changeEsi} keyboardType="number-pad" placeholder="ESI No" maxLength={10} validation={esiV} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <FloatInput label="PF No" value={pfNo} onChangeText={t => { const v = t.replace(/[^A-Za-z0-9]/g, ''); setPfNo(v); validateField('pf', API_ENDPOINTS.CHECK_PF, v, setPfV); }} placeholder="PF No" maxLength={22} validation={pfV} />
                    </View>
                  </View>
                  <FloatInput label="ESI Dispensary" value={esiDispensary} onChangeText={t => setEsiDispensary(t.replace(/[^A-Za-z0-9\s]/g, ''))} placeholder="ESI Dispensary" maxLength={100} />
                  <View style={st.inputRow}>
                    <View style={{ flex: 1, marginRight: 10 }}>
                      <FloatInput label="UAN No" value={uanNo} onChangeText={changeUan} keyboardType="number-pad" placeholder="UAN No" maxLength={12} validation={uanV} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <FloatInput label="Previous Member ID" value={prevMemberId} onChangeText={t => setPrevMemberId(t.replace(/[^A-Za-z0-9]/g, ''))} autoCapitalize="characters" placeholder="Prev Member ID" maxLength={15} />
                    </View>
                  </View>
                  <View style={st.inputRow}>
                    <View style={{ flex: 1, marginRight: 10 }}>
                      <FloatInput label="WPS ID" value={wpsId} onChangeText={t => setWpsId(t.replace(/[^0-9]/g, ''))} keyboardType="number-pad" placeholder="WPS ID" maxLength={15} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <FloatInput label="LWF Registration No" value={lwfRegNo} onChangeText={t => {
                        const v = t.replace(/[^A-Za-z0-9]/g, '');
                        setLwfRegNo(v);
                        if (v.length === 0) { clearTimeout(vTimers.current['lwf']); setLwfV(IDLE); }
                        else if (v.length < 5) { clearTimeout(vTimers.current['lwf']); setLwfV({ status: 'error', message: 'LWF must be 5-15 alphanumeric characters!' }); }
                        else validateField('lwf', API_ENDPOINTS.CHECK_LWF, v, setLwfV);
                      }} placeholder="LWF Reg No" maxLength={15} validation={lwfV} />
                    </View>
                  </View>
                  <CheckRow label="EPS Eligibility" value={epsEligibility} onToggle={() => setEpsEligibility(v => !v)} />
                </View>

                {/* International Worker */}
                <View style={[st.toggleCard, { backgroundColor: theme.cardSoft, borderColor: theme.border }]}>
                  <View style={st.toggleRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={[st.toggleLabel, { color: theme.text }]}>International Worker</Text>
                    </View>
                    <Switch
                      value={intlWorker}
                      onValueChange={v => { setIntlWorker(v); if (!v) setOriginCountry(null); }}
                      trackColor={{ false: '#E5E7EB', true: '#EDE9FE' }}
                      thumbColor={intlWorker ? PURPLE : '#FFF'}
                    />
                  </View>
                  {intlWorker && (
                    <View style={{ marginTop: 12 }}>
                      <PickerRow label="Country of Origin" value={originCountry?.country_name} onPress={() => setShowOriginCountryPicker(true)} />
                    </View>
                  )}
                </View>

                {/* Physically Handicapped */}
                <View style={[st.toggleCard, { backgroundColor: theme.cardSoft, borderColor: theme.border }]}>
                  <View style={st.toggleRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={[st.toggleLabel, { color: theme.text }]}>Physically Handicapped</Text>
                    </View>
                    <Switch
                      value={physHandicap}
                      onValueChange={v => { setPhysHandicap(v); if (!v) { setLocomotive(false); setHearing(false); setVisual(false); } }}
                      trackColor={{ false: '#E5E7EB', true: '#EDE9FE' }}
                      thumbColor={physHandicap ? PURPLE : '#FFF'}
                    />
                  </View>
                  {physHandicap && (
                    <View style={st.checkGroup}>
                      <Text style={[st.checkGroupLabel, { color: theme.textLight }]}>Types of Disability</Text>
                      <View style={st.checkGroupRow}>
                        <CheckRow label="Locomotive" value={locomotive} onToggle={() => setLocomotive(v => !v)} />
                        <CheckRow label="Hearing" value={hearing} onToggle={() => setHearing(v => !v)} />
                        <CheckRow label="Visual" value={visual} onToggle={() => setVisual(v => !v)} />
                      </View>
                    </View>
                  )}
                </View>

                <TouchableOpacity style={[st.nextBtn, { marginTop: 24 }]} onPress={nextStep} disabled={loading}>
                  <Text style={st.nextBtnText}>Continue</Text>
                  <ChevronRight color="#FFF" size={20} />
                </TouchableOpacity>
              </>
            )}

            {/* ══ STEP 7 — EDUCATION, EXPERIENCE, FAMILY, DOCUMENTS (optional) ══ */}
            {step === 7 && (
              <>
                {/* Additional Details: the company's own fields, only when the company has some. On this last page, first
                    (a mandatory one is not missed) — edited by Bindhu 21-12-2026, it was on Other Details */}
                {extraFields.length > 0 && (
                  <View style={{ marginBottom: 24 }}>
                    <Text style={[st.cardTitle, { color: theme.text }]}>Additional Details</Text>
                    <Text style={[st.cardSub, { color: theme.textLight, marginBottom: 16 }]}>Details your company asks for.{extraFields.some((f) => f.required && f.field_type !== 'checkbox') ? ' Fields with * are needed.' : ''}</Text>
                    <View style={[st.toggleCard, { backgroundColor: theme.cardSoft, borderColor: theme.border }]}>
                      {extraFields.map(renderExtraField)}
                    </View>
                  </View>
                )}
                <Text style={[st.cardTitle, { color: theme.text }]}>Education & Documents</Text>
                <Text style={[st.cardSub, { color: theme.textLight, marginBottom: 16 }]}>Optional. Add what you can now, or skip this step and HR will help you later.</Text>
                <SignupExtraDetails value={extraDetails} onChange={setExtraDetails} showAlert={showAlert} selfName={name.trim()} companyCode={companyCode} scanned={scannedDocs} />
                <TouchableOpacity style={[st.nextBtn, { marginTop: 12 }]} onPress={nextStep} disabled={loading}>
                  {loading ? <ActivityIndicator color="#FFF" /> : <><Text style={st.nextBtnText}>{!canSkipExtras || Object.values(extraDetails).some((rows) => rows.length) ? 'Complete Signup' : 'Skip & Complete Signup'}</Text><ChevronRight color="#FFF" size={20} /></>}
                </TouchableOpacity>
                {!!submitNote && <Text style={[st.cardSub, { color: theme.textLight, textAlign: 'center', marginTop: 10 }]}>{submitNote}</Text>}
              </>
            )}

            {/* The card already stops above the phone's navigation bar (cardBottomPad); a little space after the
                last button */}
            <View style={{ height: moderateScale(16) }} />
          </ScrollView>
        </View>
      <KeyboardDoneBar />
        </KeyboardSafeView>

      <CustomAlert config={alertCfg} onClose={() => setAlertCfg(null)} />

      {/* ── Photo Modal ── */}
      {/* The same chooser as Leave request › Add file: icon boxes with a note under each (edited by Bindhu 18-12-2026).
          The sheet closes first, then the camera / Photos opens (iOS cannot open it over a closing sheet). */}
      <AttachmentSourceSheet
        visible={showPicModal}
        title="Profile Photo"
        onCamera={() => afterPicSheet(() => pickImage(true))}
        cameraNote="Take a selfie with the camera"
        onPhotos={() => afterPicSheet(() => pickImage(false))}
        photoNote="Pick a picture from your Photos"
        onRemove={photoUri ? () => { setPhotoUri(null); setPhotoBase64(''); setShowPicModal(false); } : undefined}
        removeLabel="Remove Photo"
        removeNote="Remove the current profile photo"
        onClose={() => setShowPicModal(false)}
      />

      {/* ── DOB Picker ── */}
      {showDobPicker && (
        Platform.OS === 'ios' ? (
          <Modal transparent statusBarTranslucent animationType="slide" onRequestClose={() => setShowDobPicker(false)}>
            <TouchableOpacity style={[st.modalOverlay, { backgroundColor: theme.sheetOverlay }]} activeOpacity={1} onPress={() => setShowDobPicker(false)}>
              {/* Claims taps so only the dimmed area outside the sheet closes it */}
              <View style={[st.modalSheet, theme.sheetShadow, { backgroundColor: theme.card, paddingBottom: Math.max(32, insets.bottom + moderateScale(8)) }]} onStartShouldSetResponder={() => true}>
                <View style={[st.modalHandle, { backgroundColor: theme.border }]} />
                <Text style={[st.modalTitle, { color: theme.textMuted }]}>Date of Birth</Text>
                <DateTimePicker
                  mode="date"
                  display="spinner"
                  themeVariant={theme.isDark ? 'dark' : 'light'}
                  textColor={theme.text}
                  value={dobDate || MAX_DOB}
                  maximumDate={MAX_DOB}
                  onChange={(_, date) => {
                    if (date) {
                      setDobDate(date);
                      const d = String(date.getDate()).padStart(2, '0');
                      const m = String(date.getMonth() + 1).padStart(2, '0');
                      const y = date.getFullYear();
                      setDob(`${d}-${m}-${y}`);
                    }
                  }}
                  style={{ width: '100%' }}
                />
                <TouchableOpacity style={[st.modalCloseBtn, { borderColor: theme.border }]} onPress={() => setShowDobPicker(false)}>
                  <Text style={[st.modalCloseText, { color: theme.text }]}>Done</Text>
                </TouchableOpacity>
              </View>
            </TouchableOpacity>
          </Modal>
        ) : (
          <DateTimePicker
            mode="date"
            display="default"
            value={dobDate || MAX_DOB}
            maximumDate={MAX_DOB}
            onChange={(_, date) => {
              setShowDobPicker(false);
              if (date) {
                setDobDate(date);
                const d = String(date.getDate()).padStart(2, '0');
                const m = String(date.getMonth() + 1).padStart(2, '0');
                const y = date.getFullYear();
                setDob(`${d}-${m}-${y}`);
              }
            }}
          />
        )
      )}

      {/* ── Gender Picker ── */}
      <SimplePickerModal
        visible={showGenderPicker}
        title="Select Gender"
        options={['Male', 'Female', 'Other']}
        selected={gender}
        onClose={() => setShowGenderPicker(false)}
        onSelect={setGender}
      />

      {/* ── Marital Status Picker ── */}
      <SimplePickerModal
        visible={showMaritalPicker}
        title="Select Marital Status"
        options={['Single', 'Married', 'Divorced', 'Widowed']}
        selected={maritalStatus}
        onClose={() => setShowMaritalPicker(false)}
        onSelect={setMaritalStatus}
      />

      {/* ── Blood Group Picker ── */}
      <SimplePickerModal
        visible={showBloodPicker}
        title="Select Blood Group"
        options={['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-']}
        selected={bloodGroup}
        onClose={() => setShowBloodPicker(false)}
        onSelect={setBloodGroup}
      />

      {/* ── Address Country Picker ── */}
      <CountryPickerModal
        visible={showAddrCountryPicker}
        countries={countries}
        selected={addrCountry}
        onClose={() => setShowAddrCountryPicker(false)}
        onSelect={setAddrCountry}
      />

      {/* ── Country of Origin Picker ── */}
      <CountryPickerModal
        visible={showOriginCountryPicker}
        countries={countries}
        selected={originCountry}
        onClose={() => setShowOriginCountryPicker(false)}
        onSelect={setOriginCountry}
      />

      {/* ── Additional Details: a dropdown field's choices (searchable) ── */}
      <CountryPickerModal
        visible={!!extraPicker}
        title={extraPicker ? `Select ${extraPicker.field_label}` : ''}
        searchPlaceholder="Search..."
        countries={(extraPicker?.options || []).map((o) => ({ id: o, country_name: o }))}
        selected={extraPicker ? { id: extraValues[cfKey(extraPicker)] } : null}
        onClose={() => setExtraPicker(null)}
        onSelect={(o) => extraPicker && setExtraValue(extraPicker, o.id)}
      />

      {/* ── Additional Details: a date field's calendar (same as Date of Birth) ── */}
      {extraDateField && (
        Platform.OS === 'ios' ? (
          <Modal transparent statusBarTranslucent animationType="slide" onRequestClose={() => setExtraDateField(null)}>
            <TouchableOpacity style={[st.modalOverlay, { backgroundColor: theme.sheetOverlay }]} activeOpacity={1} onPress={() => setExtraDateField(null)}>
              <View style={[st.modalSheet, theme.sheetShadow, { backgroundColor: theme.card, paddingBottom: Math.max(32, insets.bottom + moderateScale(8)) }]} onStartShouldSetResponder={() => true}>
                <View style={[st.modalHandle, { backgroundColor: theme.border }]} />
                <Text style={[st.modalTitle, { color: theme.textMuted }]}>{extraDateField.field_label}</Text>
                <DateTimePicker
                  mode="date"
                  display="spinner"
                  themeVariant={theme.isDark ? 'dark' : 'light'}
                  textColor={theme.text}
                  value={extraValues[cfKey(extraDateField)] ? new Date(`${extraValues[cfKey(extraDateField)]}T00:00:00`) : new Date()}
                  onChange={(_, date) => pickExtraDate(date)}
                  style={{ width: '100%' }}
                />
                <TouchableOpacity
                  style={[st.modalCloseBtn, { borderColor: theme.border }]}
                  onPress={() => {
                    // The spinner only reports a turn; Done on an untouched spinner takes the date it shows (today).
                    if (!extraValues[cfKey(extraDateField)]) pickExtraDate(new Date());
                    setExtraDateField(null);
                  }}
                >
                  <Text style={[st.modalCloseText, { color: theme.text }]}>Done</Text>
                </TouchableOpacity>
              </View>
            </TouchableOpacity>
          </Modal>
        ) : (
          <DateTimePicker
            mode="date"
            display="default"
            value={extraValues[cfKey(extraDateField)] ? new Date(`${extraValues[cfKey(extraDateField)]}T00:00:00`) : new Date()}
            onChange={(e, date) => {
              const field = extraDateField;
              setExtraDateField(null);
              if (e?.type !== 'dismissed' && date && field) setExtraValue(field, isoDate(date));
            }}
          />
        )
      )}

    </SafeAreaView>
  );
};

// ─── Styles ────────────────────────────────────────────────────────────────────
const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: PURPLE_BG },

  carouselTop: { flex: 1.2, justifyContent: 'center', alignItems: 'center', paddingTop: moderateScale(60), backgroundColor: PURPLE_BG },
  carouselImg: { width: width * 0.75, height: width * 0.65 },
  carouselCard: { backgroundColor: '#FFF', borderTopLeftRadius: moderateScale(32), borderTopRightRadius: moderateScale(32), padding: moderateScale(32), paddingBottom: Platform.OS === 'ios' ? 48 : 36 },
  dotRow: { flexDirection: 'row', justifyContent: 'center', marginBottom: moderateScale(20) },
  dot: { width: moderateScale(8), height: moderateScale(8), borderRadius: 4, backgroundColor: '#E2E8F0', marginHorizontal: 4 },
  dotActive: { width: moderateScale(24), backgroundColor: PURPLE },
  slideTitle: { fontSize: moderateScale(22), fontWeight: '900', color: '#111827', textAlign: 'center', marginBottom: moderateScale(12) },
  slideSub: { fontSize: moderateScale(14), color: '#6B7280', textAlign: 'center', lineHeight: 22, marginBottom: moderateScale(32) },
  getStartedBtn: { backgroundColor: PURPLE, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: moderateScale(56), borderRadius: moderateScale(28) },
  getStartedText: { color: '#FFF', fontSize: moderateScale(16), fontWeight: '700', marginRight: moderateScale(8) },

  step1Top: { flex: 0.75, backgroundColor: PURPLE_BG, justifyContent: 'center', alignItems: 'center' },
  backBtnLight: { position: 'absolute', top: Platform.OS === 'ios' ? 56 : 28, left: 16, width: moderateScale(44), height: moderateScale(44), justifyContent: 'center', alignItems: 'center' },
  step1Img: { width: wp(44), height: wp(44) },

  bottomCard: { flex: 1, backgroundColor: '#FFF', borderTopLeftRadius: moderateScale(32), borderTopRightRadius: moderateScale(32), paddingHorizontal: moderateScale(24), paddingTop: moderateScale(28), ...SHADOWS.medium },
  cardScroll: { paddingBottom: moderateScale(28) },
  cardTitle: { fontSize: moderateScale(24), fontWeight: '900', color: '#111827', marginBottom: 4 },
  cardSub: { fontSize: moderateScale(14), color: '#6B7280', lineHeight: 20, marginBottom: moderateScale(24) },

  loginLink: { alignItems: 'center', marginTop: moderateScale(20) },
  loginLinkText: { fontSize: moderateScale(14), color: '#6B7280' },
  loginLinkBold: { color: PURPLE, fontWeight: '700' },

  dataTop: { backgroundColor: PURPLE_BG, paddingBottom: 0 },
  dataTopBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: moderateScale(16), height: moderateScale(56) },
  dataBackBtn: { width: moderateScale(44), height: moderateScale(44), justifyContent: 'center', alignItems: 'center' },
  stepBarRow: { flex: 1, flexDirection: 'row', marginHorizontal: moderateScale(10) },
  stepBarItem: { flex: 1, height: 5, backgroundColor: '#DDD6FE', borderRadius: 3 },
  stepBarActive: { backgroundColor: PURPLE },
  stepCount: { fontSize: moderateScale(13), fontWeight: '700', color: PURPLE, width: moderateScale(36), textAlign: 'right' },
  dataTopCenter: { alignItems: 'center', justifyContent: 'center', paddingVertical: moderateScale(16), paddingBottom: moderateScale(28) },
  topIllustration: { width: wp(38), height: wp(33) },

  avatarPickerWrap: { position: 'relative', width: moderateScale(110), height: moderateScale(110), borderRadius: moderateScale(55) },
  avatarImg: { width: moderateScale(110), height: moderateScale(110), borderRadius: moderateScale(55), borderWidth: 3, borderColor: '#EDE9FE' },
  avatarPlaceholder: { width: moderateScale(110), height: moderateScale(110), borderRadius: moderateScale(55), backgroundColor: '#EDE9FE', overflow: 'hidden', justifyContent: 'center', alignItems: 'center' },
  camBadge: { position: 'absolute', bottom: 2, right: 2, backgroundColor: PURPLE, width: moderateScale(32), height: moderateScale(32), borderRadius: moderateScale(16), justifyContent: 'center', alignItems: 'center', borderWidth: 2, borderColor: '#FFF' },
  avatarHint: { fontSize: moderateScale(12), color: '#6D28D9', fontWeight: '600', marginTop: moderateScale(10), textAlign: 'center' },

  inputWrap: { marginBottom: moderateScale(20), position: 'relative' },
  floatLabel: { position: 'absolute', top: -9, left: 14, zIndex: 2, backgroundColor: '#FFF', paddingHorizontal: 4, fontSize: moderateScale(11), color: '#9CA3AF', fontWeight: '600' },
  input: { backgroundColor: '#FFF', borderRadius: moderateScale(14), paddingHorizontal: moderateScale(16), height: moderateScale(56), fontSize: moderateScale(15), fontWeight: '600', color: '#111827', borderWidth: 1.5, borderColor: '#E5E7EB' },
  inputRow: { flexDirection: 'row' },

  pickerRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFF', borderRadius: moderateScale(14), paddingHorizontal: moderateScale(16), height: moderateScale(56), borderWidth: 1.5, borderColor: '#E5E7EB' },
  pickerText: { flex: 1, fontSize: moderateScale(15), fontWeight: '600', color: '#111827' },

  nextBtn: { backgroundColor: PURPLE, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: moderateScale(58), borderRadius: moderateScale(30), marginTop: moderateScale(8), ...SHADOWS.medium },
  nextBtnText: { color: '#FFF', fontSize: moderateScale(16), fontWeight: '800', marginRight: moderateScale(8) },

  skipNote: { fontSize: moderateScale(12), color: '#9CA3AF', textAlign: 'center', marginTop: moderateScale(16), lineHeight: 18 },

  // Toggle + disability
  toggleCard: { backgroundColor: '#FAFAFA', borderRadius: moderateScale(16), padding: moderateScale(16), marginBottom: moderateScale(16), borderWidth: 1, borderColor: '#F3F4F6' },
  toggleRow: { flexDirection: 'row', alignItems: 'center' },
  toggleLabel: { fontSize: moderateScale(15), fontWeight: '700', color: '#111827' },

  checkGroup: { marginTop: moderateScale(14) },
  checkGroupLabel: { fontSize: moderateScale(12), fontWeight: '700', color: '#6B7280', textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: moderateScale(12) },
  checkGroupRow: { flexDirection: 'row', gap: moderateScale(12), flexWrap: 'wrap' },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: moderateScale(8), paddingVertical: 4 },
  checkBox: { width: moderateScale(22), height: moderateScale(22), borderRadius: moderateScale(6), borderWidth: 2, borderColor: '#D1D5DB', backgroundColor: '#FFF', justifyContent: 'center', alignItems: 'center' },
  checkBoxActive: { backgroundColor: PURPLE, borderColor: PURPLE },
  checkLabel: { fontSize: moderateScale(14), fontWeight: '600', color: '#374151', flexShrink: 1 },

  // Success
  successCircle: { width: moderateScale(100), height: moderateScale(100), borderRadius: moderateScale(50), backgroundColor: '#059669', justifyContent: 'center', alignItems: 'center', marginBottom: moderateScale(24), ...SHADOWS.medium },
  successTitle: { fontSize: moderateScale(26), fontWeight: '900', color: '#111827', marginBottom: moderateScale(12) },
  successSub: { fontSize: moderateScale(15), color: '#6B7280', textAlign: 'center', lineHeight: 22, paddingHorizontal: moderateScale(32) },

  // Modals
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  modalSheet: { backgroundColor: '#FFF', borderTopLeftRadius: moderateScale(28), borderTopRightRadius: moderateScale(28), padding: moderateScale(24), paddingBottom: Platform.OS === 'ios' ? 40 : 24 },
  modalHandle: { width: moderateScale(40), height: 4, backgroundColor: '#E5E7EB', borderRadius: 2, alignSelf: 'center', marginBottom: moderateScale(20) },
  modalTitle: { fontSize: moderateScale(13), fontWeight: '700', color: '#9CA3AF', marginBottom: moderateScale(16), textTransform: 'uppercase', letterSpacing: 0.6 },
  modalRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: moderateScale(16) },
  modalDivider: { height: 1, backgroundColor: '#F3F4F6' },
  modalRowText: { fontSize: moderateScale(16), fontWeight: '600', color: '#111827', marginLeft: moderateScale(16) },
  modalCloseBtn: { marginTop: moderateScale(16), height: moderateScale(52), borderWidth: 1.5, borderColor: '#E5E7EB', borderRadius: moderateScale(26), justifyContent: 'center', alignItems: 'center' },
  modalCloseText: { fontSize: moderateScale(15), fontWeight: '700', color: '#374151' },

  countrySearch: { height: moderateScale(44), borderRadius: moderateScale(10), borderWidth: 1.5, borderColor: '#E5E7EB', paddingHorizontal: moderateScale(14), fontSize: moderateScale(14), color: '#111827', marginBottom: moderateScale(12) },
  vRow: { flexDirection: 'row', alignItems: 'center', marginTop: 5, marginLeft: 2 },
  vText: { fontSize: moderateScale(11), fontWeight: '600' },
  vDotGreen: { color: '#16A34A', fontSize: moderateScale(10), marginRight: 5 },
  vDotRed: { color: '#DC2626', fontSize: moderateScale(10), marginRight: 5 },
  countryItem: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: moderateScale(14), borderBottomWidth: 1, borderBottomColor: '#F9FAFB' },
  countryItemText: { fontSize: moderateScale(15), color: '#4B5563', flex: 1 },
  countryItemActive: { color: PURPLE, fontWeight: '700' },
});

export default SignupScreen;
