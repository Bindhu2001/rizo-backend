import React, { useEffect, useRef, useState } from 'react';
import { View, StyleSheet, Animated, Easing, StatusBar, Image } from 'react-native';
import { Text } from '../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { getLoggedUser } from '../services/LocalDB';
import { preloadProfilePhoto } from '../services/photoSource';
import { refreshCompanyFeatures } from '../services/CompanyFeatures';
import { loadPunchConfig, warmUpLocation } from '../services/PunchPrefetch';
import { checkTerms, waitTermsCheck, termsOwed, OFFLINE_SIGN_IN } from '../services/TermsConsent';
import { signOutApp } from '../services/SignOut';
import CustomAlert from '../components/CustomAlert';
import { useTheme } from '../components/ThemeContext';
import { SCREEN_WIDTH } from '../components/Theme';

// Rolling vibration: a light tap every ROLL_TICK_DEG of the O's turn (so the taps speed up and slow
// down with the roll), stronger through the middle; a tap as each letter pops up; a thud on landing.
// Fire-and-forget — a phone with vibration off, or no haptic motor, just ignores it.
const ROLL_TOTAL_DEG = 720;
const ROLL_TICK_DEG = 30;
// At full speed a tap is due every frame (~17 ms) — a phone's motor turns that into one buzz — so taps
// are kept at least this far apart and the extra ones skipped.
const ROLL_MIN_GAP_MS = 55;
const tap = (style) => { Haptics.impactAsync(style).catch(() => {}); };

const SplashScreen = ({ navigation }) => {
  const theme = useTheme();
  const [alertCfg, setAlertCfg] = useState(null); // the offline message (Terms not agreed)
  const offlineSignOutFor = useRef(null); // the user signed out when that message is closed
  // Target width for the entire logo assembly (responsive)
  const LOGO_ASSEMBLY_WIDTH = SCREEN_WIDTH * 0.85;
  const ORIGINAL_CANVAS_WIDTH = 1284;
  const SCALE = LOGO_ASSEMBLY_WIDTH / ORIGINAL_CANVAS_WIDTH;
  
  // Normalized center positions (multiplied by SCALE later)
  const GEOMETRY = [
    { name: 'r', x: 69, y: 93, w: 215, h: 415 },
    { name: 'i', x: 336, y: 93, w: 109, h: 415 },
    { name: 'z', x: 479, y: 92, w: 351, h: 417 },
    { name: 'o', x: 825, y: 92, w: 421, h: 420 },
  ];

  // Animation values
  const progress = useRef(new Animated.Value(0)).current; // 0 to 1
  const rOp = useRef(new Animated.Value(0)).current;
  const rY = useRef(new Animated.Value(40)).current;
  const iOp = useRef(new Animated.Value(0)).current;
  const iY = useRef(new Animated.Value(40)).current;
  const zOp = useRef(new Animated.Value(0)).current;
  const zY = useRef(new Animated.Value(40)).current;
  const oRotate = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    // 0. While the animation plays, refresh the punch type from the server
    //    (when online; saved to LocalDB for offline use) and start a GPS fix.
    //    Never blocks navigation.
    //    The Terms & Privacy check starts here too, so a needed agree screen opens straight after the splash
    //    (before Home), with the text loaded; agreed already (web, another phone) = nothing shows. edited by Bindhu 15-12-2026
    let termsCheck = null;
    getLoggedUser().then((user) => {
      if (!user?.user_id) return;
      termsCheck = checkTerms(user.user_id);
      loadPunchConfig(user.user_id).catch(() => {});
      refreshCompanyFeatures(user.user_id).catch(() => {}); // the company's features, asked again on every start
      warmUpLocation();
      // edited by Bindhu 19-12-2026: the own photo is saved / checked during the splash, so Home shows it at once
      preloadProfilePhoto(user.profile_pic);
    }).catch(() => {});

    // 1. Play the main rolling animation (Slower for a smoother "reveal" effect)
    Animated.timing(progress, {
      toValue: 1,
      duration: 2000,
      easing: Easing.bezier(0.4, 0, 0.2, 1),
      useNativeDriver: true,
    }).start(() => {
      // The O has landed
      tap(Haptics.ImpactFeedbackStyle.Heavy);
      // 2. Continuous rotation for the O after it arrives
      Animated.loop(
        Animated.timing(oRotate, {
          toValue: 1,
          duration: 2500,
          easing: Easing.linear,
          useNativeDriver: true,
        })
      ).start();

      // 3. Navigate away after a short delay
      setTimeout(async () => {
        try {
          const user = await getLoggedUser();
          if (user && user.user_id) {
            // The Terms check gets at most 2.5 s more (usually done during the animation); slower = Home opens and the
            // agree screen, if needed, follows once the answer comes
            const check = termsCheck || checkTerms(user.user_id);
            const answered = await waitTermsCheck(check, 2500);
            // edited by Bindhu 18-12-2026: a Terms version still to agree on this phone and the server not answering
            // (offline) = signed out to the Login page, never Home (services/TermsConsent.js termsOwed). A slow answer
            // is waited for first (the request gives up on its own after 15 s), so a slow network isn't taken as offline.
            // edited by Bindhu 18-12-2026 (later): the offline message first; only its OK (or Android back) signs out to
            // the Login page (user 2026-12-18)
            if (!answered && await termsOwed(user.user_id) && !(await check)) {
              offlineSignOutFor.current = user.user_id;
              setAlertCfg({ type: 'error', title: '', message: OFFLINE_SIGN_IN });
              return;
            }
            // fromSplash: fades in, already in the middle, no slide from the right (App.js, edited by Bindhu 22-12-2026)
            navigation.replace('Main', { user, fromSplash: true });
          } else {
            navigation.replace('Login', { fromSplash: true });
          }
        } catch (e) {
          navigation.replace('Login', { fromSplash: true });
        }
      }, 600);
    });

    // Calculate precisely when the center of the rolling O matches the X position of the letters
    // formula: progress = (target_screen_x - start_screen_x) / (total_traveldir)
    const oHalfWidth = (GEOMETRY[3].w * SCALE) / 2;
    const oLeftStart = -200;
    const oTargetX = GEOMETRY[3].x * SCALE;
    const totalTravel = oTargetX - oLeftStart;

    // Trigger pop-up tightly behind the rolling O
    // By triggering slightly before the O's left edge aligns with the letter,
    // the letter bursts up while securely masked behind the thick body of the O.
    const thresholds = {
      r: (((GEOMETRY[0].x - 20) * SCALE) - oLeftStart) / totalTravel,
      i: (((GEOMETRY[1].x - 20) * SCALE) - oLeftStart) / totalTravel,
      z: (((GEOMETRY[2].x + 180) * SCALE) - oLeftStart) / totalTravel, // Higher threshold for later reveal
    };

    const hasRevealed = { r: false, i: false, z: false };
    let lastTick = 0;
    let lastTapAt = 0;

    const listenerId = progress.addListener(({ value }) => {
      // rolling tap for every ROLL_TICK_DEG the O has turned
      const tick = Math.floor((value * ROLL_TOTAL_DEG) / ROLL_TICK_DEG);
      if (tick > lastTick && value < 1) {
        lastTick = tick;
        const now = Date.now();
        if (now - lastTapAt >= ROLL_MIN_GAP_MS) {
          lastTapAt = now;
          tap(value > 0.25 && value < 0.75 ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light);
        }
      }
      // reveal 'r'
      if (value >= thresholds.r && !hasRevealed.r) {
        hasRevealed.r = true;
        tap(Haptics.ImpactFeedbackStyle.Rigid);
        Animated.parallel([
          Animated.timing(rOp, { toValue: 1, duration: 250, useNativeDriver: true }),
          Animated.spring(rY, { toValue: 0, tension: 60, friction: 7, useNativeDriver: true })
        ]).start();
      }
      // reveal 'i'
      if (value >= thresholds.i && !hasRevealed.i) {
        hasRevealed.i = true;
        tap(Haptics.ImpactFeedbackStyle.Rigid);
        Animated.parallel([
          Animated.timing(iOp, { toValue: 1, duration: 250, useNativeDriver: true }),
          Animated.spring(iY, { toValue: 0, tension: 60, friction: 7, useNativeDriver: true })
        ]).start();
      }
      // reveal 'z' (Much heavier delay to ensure 'o' has cleared more space)
      if (value >= thresholds.z && !hasRevealed.z) {
        hasRevealed.z = true;
        tap(Haptics.ImpactFeedbackStyle.Rigid);
        Animated.parallel([
          Animated.timing(zOp, { toValue: 1, delay: 100, duration: 300, useNativeDriver: true }),
          Animated.spring(zY, { toValue: 0, delay: 80, tension: 60, friction: 7, useNativeDriver: true })
        ]).start();
      }
    });

    return () => {
      progress.removeListener(listenerId);
    };
  }, []);

  // Rolling O position (starts from left off-screen, ends at its slot)
  const oTargetX = GEOMETRY[3].x * SCALE;
  const oLeftStart = -200; // start off-screen left
  
  const moveO = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [oLeftStart, oTargetX],
  });

  // Raw numeric addition for rotation
  const combinedRotation = Animated.add(
    progress.interpolate({
      inputRange: [0, 1],
      outputRange: [0, 720], // Degrees as numbers
    }),
    oRotate.interpolate({
      inputRange: [0, 1],
      outputRange: [0, 360], // Degrees as numbers
    })
  ).interpolate({
    inputRange: [0, 1080],
    outputRange: ['0deg', '1080deg'],
  });

  const renderLetter = (index, opacity, translateY) => {
    const item = GEOMETRY[index];
    const source = [
      require('../../assets/letter_r.png'),
      require('../../assets/letter_i.png'),
      require('../../assets/letter_z.png'),
    ][index];

    return (
      <Animated.Image
        key={item.name}
        source={source}
        style={[
          styles.letterImage,
          {
            left: item.x * SCALE,
            top: item.y * SCALE,
            width: item.w * SCALE,
            height: item.h * SCALE,
            opacity,
            transform: [{ translateY }],
            zIndex: 1, // Keep behind O
          },
        ]}
        resizeMode="contain"
      />
    );
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.bg }]}>
      <StatusBar barStyle={theme.statusBarStyle} backgroundColor={theme.bg} />
      <View style={[styles.canvas, { width: LOGO_ASSEMBLY_WIDTH, height: 600 * SCALE }]}>
        
        {/* r, i, z */}
        {renderLetter(0, rOp, rY)}
        {renderLetter(1, iOp, iY)}
        {renderLetter(2, zOp, zY)}

        {/* Rolling O */}
        <Animated.View
          style={[
            styles.oWrapper,
            {
              left: 0, 
              width: GEOMETRY[3].w * SCALE,
              height: GEOMETRY[3].h * SCALE,
              top: GEOMETRY[3].y * SCALE,
              transform: [
                { translateX: moveO },
                { rotate: combinedRotation }
              ],
            },
          ]}
        >
          <Image
            source={require('../../assets/letter_o.png')}
            style={styles.oImage}
            resizeMode="contain"
          />
        </Animated.View>

      </View>
      {/* Offline with the latest Terms not agreed: "You are offline..." [OK] -> signed out to the Login page */}
      <CustomAlert
        config={alertCfg}
        onClose={() => {
          setAlertCfg(null);
          const userId = offlineSignOutFor.current;
          offlineSignOutFor.current = null;
          if (userId) signOutApp(navigation, userId, undefined, true); // the app's one sign-out; the sign-in page fades in
        }}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  canvas: {
    position: 'relative',
  },
  letterImage: {
    position: 'absolute',
  },
  oWrapper: {
    position: 'absolute',
    justifyContent: 'center',
    alignItems: 'center',
  },
  oImage: {
    width: '100%',
    height: '100%',
  },
});

export default SplashScreen;
