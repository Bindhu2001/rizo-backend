import React, { useEffect, useRef, useState } from 'react';
import {
  View, TouchableOpacity, StyleSheet,
  ActivityIndicator, Image, StatusBar, Platform, Pressable
} from 'react-native';
import { useOpenKeyboard } from '../components/openKeyboard';
import { Text, TextInput } from '../components/AppText';
import CustomAlert from '../components/CustomAlert';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import axios from 'axios';
import { Mail, Lock, LogIn, ChevronLeft, ArrowRight, Eye, EyeOff } from 'lucide-react-native';
import { COLORS, SHADOWS, moderateScale, wp, KEYBOARD_AVOID_BEHAVIOR } from '../components/Theme';
import KeyboardSafeView from '../components/KeyboardSafeView';
import ScrollView from '../components/KeyboardAwareScrollView'; // scrolls the focused field above the keyboard
import { API_ENDPOINTS } from '../constants/Config';
import { initDB, saveUserLocally, getLocalUser } from '../services/LocalDB';
import { preloadProfilePhoto } from '../services/photoSource';
import { auditSignIn } from '../services/AuditTrail';
import { refreshCompanyFeatures } from '../services/CompanyFeatures';
import { checkTerms, waitTermsCheck, termsOwed, OFFLINE_SIGN_IN } from '../services/TermsConsent';
import * as Network from 'expo-network';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTheme } from '../components/ThemeContext';

const DEVICE_IMEI_KEY = 'DEVICE_IMEI';

// Per-install stable identifier sent as `imei` to the server. Real IMEI is
// not accessible on modern Android/iOS, so we persist a 15-digit numeric ID
// in AsyncStorage. Survives app updates; resets if app data is cleared or
// app is uninstalled. The server registers it on first login and rejects
// any other device claiming the same user account.
const getOrCreateDeviceImei = async () => {
  let id = await AsyncStorage.getItem(DEVICE_IMEI_KEY);
  if (!id) {
    id = String(Math.floor(Math.random() * 9e14) + 1e14);
    await AsyncStorage.setItem(DEVICE_IMEI_KEY, id);
  }
  return id;
};

const API_URL = API_ENDPOINTS.AUTH;

const LoginScreen = ({ navigation, route }) => {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [userId, setUserId] = useState('');
  // Back from Forgot password: the User ID is filled in, the new password is typed
  useEffect(() => {
    const id = route?.params?.prefillUserId;
    if (id) { setUserId(String(id)); setPassword(''); }
  }, [route?.params?.prefillUserId]);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [alertCfg, setAlertCfg] = useState(null);

  const showAlert = (type, title, message, buttons) => setAlertCfg({ type, title, message, buttons });

  // Signed out by the app itself (device reset, or the login used on another phone): why — edited by Bindhu 21-12-2026
  useEffect(() => {
    if (route?.params?.notice) showAlert('info', 'Signed out', route.params.notice);
  }, [route?.params?.notice]);

  const passwordRef = useRef(null);
  const userIdRef = useRef(null);

  const openKeyboard = useOpenKeyboard(); // a tapped field always gets its keyboard

  const handleLogin = async () => {
    if (!userId || !password) {
      showAlert('warning', 'Missing Fields', 'Please fill in both Email/User ID and Password to login.');
      return;
    }

    setLoading(true);
    await initDB();
    try {
      const net = await Network.getNetworkStateAsync();
      const isOnline = net.isConnected;

      if (isOnline) {
        try {
          const imei = await getOrCreateDeviceImei();
          const formData = new FormData();
          formData.append('user_id', userId);
          formData.append('password', password);
          formData.append('imei', imei);

          const response = await axios.post(API_URL, formData, {
            headers: { 'Content-Type': 'multipart/form-data' },
            timeout: 12000
          });

          const loginSuccess = response.data && (
            response.data.success === 1 ||
            response.data.success === true ||
            response.data.success === '1' ||
            response.data.success === 'true'
          );
          if (loginSuccess) {
            const user = response.data.data;
            if (user && user.user_id) {
              // IMEI status from login: "registered" (new device) or "verified" (matches stored).
              // Backend rejects mismatched IMEI by returning success: 0, so reaching here means OK.
              const imeiStatus = user?.imei?.status;
              console.log('[Login] success | user_id:', user.user_id, '| imei status:', imeiStatus);

              // Do NOT call get_employee_full_details here — that happens on Home page load.
              await saveUserLocally(user, password);
              // edited by Bindhu 19-12-2026: the photo starts downloading now (with the login token) while the checks
              // below run, so Home shows it at once (services/photoSource.js). Not awaited.
              preloadProfilePhoto(user.profile_pic);
              // Which features this company has: the server says (services/CompanyFeatures.js). Never throws;
              // waits at most 5 s, so the first screens already show the right menus.
              // edited by Bindhu 15-12-2026: the Terms & Privacy check at the same time (also at most 5 s), so a needed
              // agree screen opens straight after sign-in, before Home; agreed already (web) = nothing shows
              await Promise.all([
                refreshCompanyFeatures(user.user_id, 5000),
                waitTermsCheck(checkTerms(user.user_id), 5000),
              ]);
              auditSignIn(); // audit trail: "signed in" (not awaited)
              navigation.replace('Main', { user });
              return;
            }
          }
          const failMsg = response.data?.message || 'Invalid credentials';
          showAlert('error', 'Login Failed', failMsg);
          setLoading(false);
          return;
        } catch (error) {
          console.log("Auth Error", error.message);
        }
      }

      // edited by Bindhu 18-12-2026: offline sign-in is refused while a Terms version is still to agree on this phone
      // (services/TermsConsent.js termsOwed); offline is said plainly (user 2026-12-18)
      // Offline: only the one sentence, no title (user 2026-12-18)
      const cachedUser = await getLocalUser(userId, password);
      if (cachedUser && await termsOwed(cachedUser.user_id)) {
        showAlert('error', '', OFFLINE_SIGN_IN);
      } else if (cachedUser) {
        showAlert('success', 'Offline Mode', 'Logged in using cached credentials.', [
          { text: 'Continue', onPress: () => navigation.replace('Main', { user: cachedUser }) }
        ]);
      } else if (isOnline) {
        showAlert('error', 'Cannot Login', 'Cannot connect to server. Please check your network.');
      } else {
        showAlert('error', '', OFFLINE_SIGN_IN);
      }
    } catch (error) {
      showAlert('error', 'Error', 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.bg }]}>
      <StatusBar barStyle={theme.statusBarStyle} backgroundColor={theme.bg} />
      <SafeAreaView style={styles.safeArea}>
        <KeyboardSafeView
          behavior={KEYBOARD_AVOID_BEHAVIOR}
          keyboardVerticalOffset={Platform.OS === 'ios' ? 20 : 0}
          style={{ flex: 1 }}
        >
          {/* Scrolls when the keyboard (or a small screen / large font) leaves too little room */}
          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
          <View style={styles.formContainer}>
            {/* TOP LOGO */}
            <View style={styles.headerGroup}>
              <View style={styles.logoBg}>
                <Image
                  source={require('../../assets/rizo.png')}
                  style={styles.mainLogo}
                  resizeMode="contain"
                />
              </View>
            </View>

            {/* INPUT FIELDS */}
            {/* edited by Bindhu 15-12-2026 (issue 13): a tap anywhere in a field box opens the keyboard, not only on
                the placeholder line — the box focuses its field and the field fills the box's height. On the iPhone the
                Password AutoFill hints are off (a tap there showed only the cursor, no keyboard). */}
            <View style={styles.inputGroup}>
              <Pressable
                accessible={false}
                onPress={() => openKeyboard(userIdRef)}
                style={[styles.inputBox, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]}
              >
                <Mail color={theme.textMuted} size={20} />
                <TextInput
                  ref={userIdRef}
                  style={[styles.input, { color: theme.text }]}
                  placeholder="Email/User ID"
                  value={userId}
                  onChangeText={setUserId}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete={Platform.OS === 'ios' ? 'off' : 'username'}
                  textContentType="none"
                  returnKeyType="next"
                  blurOnSubmit={false}
                  onSubmitEditing={() => passwordRef.current?.focus()}
                  placeholderTextColor={theme.textMuted}
                />
              </Pressable>

              <Pressable
                accessible={false}
                onPress={() => openKeyboard(passwordRef)}
                style={[styles.inputBox, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]}
              >
                <Lock color={theme.textMuted} size={20} />
                <TextInput
                  style={[styles.input, { color: theme.text }]}
                  ref={passwordRef}
                  placeholder="Password"
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete={Platform.OS === 'ios' ? 'off' : 'password'}
                  textContentType="none"
                  returnKeyType="go"
                  onSubmitEditing={handleLogin}
                  placeholderTextColor={theme.textMuted}
                />
                <TouchableOpacity
                  onPress={() => setShowPassword((v) => !v)}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? (
                    <EyeOff color={theme.textMuted} size={20} />
                  ) : (
                    <Eye color={theme.textMuted} size={20} />
                  )}
                </TouchableOpacity>
              </Pressable>
              {/* Code to the registered email + new password, all in the app (ForgotPasswordScreen) */}
              <TouchableOpacity
                style={styles.forgotLink}
                onPress={() => navigation.navigate('ForgotPassword', { login: userId.trim() })}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={[styles.forgotText, { color: theme.primaryDeep }]}>Forgot password?</Text>
              </TouchableOpacity>
            </View>

            {/* LOGIN BUTTON */}
            <TouchableOpacity
              style={[styles.loginBtn, loading && { opacity: 0.8 }]}
              onPress={handleLogin}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <Text style={styles.btnText}>LOGIN</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity style={styles.signupLink} onPress={() => navigation.navigate('Signup')}>
              <Text style={[styles.signupLabel, { color: theme.textLight }]}>Don't have an account? <Text style={[styles.signupText, { color: theme.primaryDeep }]}>Join Rizo</Text></Text>
            </TouchableOpacity>
          </View>
          </ScrollView>
        </KeyboardSafeView>
      </SafeAreaView>

      <CustomAlert config={alertCfg} onClose={() => setAlertCfg(null)} />

      <View style={[styles.footer, { paddingBottom: Math.max(moderateScale(12), insets.bottom + moderateScale(4)) }]}>
        <Text style={[styles.footerText, { color: theme.textMuted }]}>POWERED BY RIZO SOLUTIONS</Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFF' },
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: moderateScale(30), justifyContent: 'center' },
  formContainer: { width: '100%', alignItems: 'center' },

  headerGroup: { alignItems: 'center', marginBottom: moderateScale(50), width: '100%' },
  logoBg: {
    backgroundColor: 'transparent',
    paddingHorizontal: moderateScale(24),
    paddingVertical: moderateScale(16),
  },
  mainLogo: {
    width: wp(50),
    height: wp(22),
  },

  inputGroup: { width: '100%', marginBottom: moderateScale(40) },
  inputBox: {
    flexDirection: 'row', alignItems: 'center', height: moderateScale(60),
    backgroundColor: '#F9FAFB', borderRadius: moderateScale(15), paddingHorizontal: moderateScale(20),
    marginBottom: moderateScale(16), borderWidth: 1, borderColor: '#F1F5F9'
  },
  // alignSelf stretch: the field fills the box's height, so a tap above / below the text lands on it (issue 13)
  input: { flex: 1, alignSelf: 'stretch', marginLeft: moderateScale(12), fontSize: moderateScale(16), fontWeight: '700', color: '#000' },

  loginBtn: {
    width: '100%', height: moderateScale(60), backgroundColor: COLORS.primaryDeep || '#4A148C', borderRadius: moderateScale(30),
    justifyContent: 'center', alignItems: 'center', ...SHADOWS.medium
  },
  btnText: { color: '#FFF', fontSize: moderateScale(16), fontWeight: '900', letterSpacing: 2 },

  forgotLink: { alignSelf: 'flex-end', marginTop: -moderateScale(4), paddingVertical: moderateScale(4) },
  forgotText: { color: COLORS.primaryDeep || '#4A148C', fontSize: moderateScale(14), fontWeight: '800', textDecorationLine: 'none' },
  signupLink: { marginTop: moderateScale(32), alignItems: 'center' },
  signupLabel: { color: '#64748B', fontSize: moderateScale(14), fontWeight: '600' },
  signupText: { color: COLORS.primaryDeep || '#4A148C', fontWeight: '900' },

  footer: { alignItems: 'center', paddingBottom: moderateScale(20) },
  footerText: { fontSize: moderateScale(10), color: '#94A3B8', fontWeight: '800', letterSpacing: 1.5 },
});

export default LoginScreen;

