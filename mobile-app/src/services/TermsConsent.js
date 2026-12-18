import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import axios from 'axios';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { API_ENDPOINTS } from '../constants/Config';

// Terms & Conditions + Privacy Policy agree screen (components/TermsScreen.js), for every company.
//
// The version this employee agreed to is saved on the phone. The server's current version comes in the menu reply the
// app already asks for on every open (newapp/allocate_menus `terms_version`, services/MenuAccess.js), so there is no
// extra call: same or older -> nothing; newer -> the screen. Only then is the text asked for (newapp/terms_check), and
// if the server already has an "Agree" from this employee (another phone, a re-install) it is just saved here.
// Sign-out clears the saved version (LocalDB clearUserSession), so the next sign-in asks the server again.
// Offline, or the server can't be asked: the employee is let in (punches are never stopped by this) and asked again
// on a later app open.
// edited by Bindhu 15-12-2026: the server is asked BEFORE the screen opens (checkTerms), so an employee who already
// agreed (on the web, another phone) never sees it flash open and shut. The splash and the sign-in ask it before Home,
// so when the screen is needed it comes straight after them, with the text already loaded.

// edited by Bindhu 18-12-2026: the phone also remembers a version the server said is still to agree (pendingKey).
// Opened offline with that still not agreed: the employee is signed out (SplashScreen) - no Home, no offline sign-in
// (user 2026-12-18: first sign-in, closed the app on the agree screen, internet off, reopened = Home offline).
// Offline with nothing due on this phone (agreed already, or never asked) is let in as before, so punches go on.

// The app's one offline note, for signing in (LoginScreen) and Agree on the Terms screen (user 2026-12-18: only this)
export const OFFLINE_SIGN_IN = 'You are offline. Please connect to the internet and sign in.';

const savedKey = (userId) => `terms_accepted_${String(userId || '').toUpperCase()}`;
const KEY_PREFIX = 'terms_accepted_';
const pendingKey = (userId) => `terms_pending_${String(userId || '').toUpperCase()}`;
const PENDING_PREFIX = 'terms_pending_';

let current = { userId: null, due: null }; // due: { required, doc } while the screen should show (doc = the text)
const listeners = new Set();

const publish = (userId, due) => {
  current = { userId, due };
  listeners.forEach((l) => l(current));
};

export const savedTermsVersion = async (userId) => {
  try { return Number(await AsyncStorage.getItem(savedKey(userId))) || 0; } catch (_) { return 0; }
};

const saveTermsVersion = async (userId, version) => {
  const v = Number(version) || 0;
  if (!userId || v <= 0) return;
  const before = await savedTermsVersion(userId);
  try { await AsyncStorage.setItem(savedKey(userId), String(Math.max(before, v))); } catch (_) {}
};

const pendingTermsVersion = async (userId) => {
  try { return Number(await AsyncStorage.getItem(pendingKey(userId))) || 0; } catch (_) { return 0; }
};

// The server says this version is still to agree: kept until an Agree for it (or a newer one) is saved
const markTermsPending = async (userId, version) => {
  const v = Number(version) || 0;
  if (!userId || v <= 0) return;
  const before = await pendingTermsVersion(userId);
  try { await AsyncStorage.setItem(pendingKey(userId), String(Math.max(before, v))); } catch (_) {}
};

/** This phone knows of a Terms version the employee still has to agree to (used when the server can't be asked) */
export const termsOwed = async (userId) => {
  if (!userId) return false;
  const [pending, saved] = await Promise.all([pendingTermsVersion(userId), savedTermsVersion(userId)]);
  return pending > 0 && saved < pending;
};

// "Let in for now" holds this long: Home reloads the menus as soon as it opens, which would bring the screen straight
// back (and again, and again) while the text can't be loaded
const DISMISS_MS = 15 * 60 * 1000;
let dismissed = { userId: null, until: 0 };

const isResting = (userId) => dismissed.userId === userId && Date.now() < dismissed.until;
const dueFor = (userId) => (current.userId === userId ? current.due : null);

// One question to the server at a time: the splash / sign-in and the menu reply can ask at the same moment
let asking = { userId: null, promise: null };

/**
 * Asks the server (newapp/terms_check) whether this employee still has to agree, before anything is shown:
 * already agreed -> saved here quietly, no screen; not yet -> the screen opens with the text already loaded.
 * Never throws: true when the server answered, false when it couldn't be asked (the employee is let in;
 * restOnFail = don't ask again for DISMISS_MS).
 */
export const checkTerms = (userId, { restOnFail = false } = {}) => {
  if (!userId) return Promise.resolve(false);
  if (asking.userId === userId && asking.promise) return asking.promise;
  const promise = (async () => {
    try {
      const doc = await fetchTermsDocument(userId); // already agreed: saved + screen closed in there
      if (doc && !isResting(userId)) publish(userId, { required: Number(doc.version) || 1, doc });
      return true;
    } catch (_) {
      if (restOnFail) dismissed = { userId, until: Date.now() + DISMISS_MS };
      return false;
    } finally {
      if (asking.promise === promise) asking = { userId: null, promise: null };
    }
  })();
  asking = { userId, promise };
  return promise;
};

/** Waits for a checkTerms() at most ms (a slow network never holds the splash / sign-in longer) */
export const waitTermsCheck = (promise, ms) =>
  Promise.race([promise || Promise.resolve(false), new Promise((r) => setTimeout(() => r(false), ms))]);

/** From the menu reply: the version to have agreed to (missing = the server couldn't say -> nothing changes) */
export const onTermsVersion = async (userId, required) => {
  if (!userId || required === undefined || required === null) return;
  const need = Number(required) || 0;
  const saved = await savedTermsVersion(userId);
  const shown = dueFor(userId);
  if (need <= 0 || saved >= need || isResting(userId)) {
    if (shown) publish(userId, null);
    return;
  }
  await markTermsPending(userId, need);
  if (shown && Number(shown.doc?.version) >= need) return; // already open with this version's text
  // Newer than the saved one: the server says whether it's really still to agree (agreed on the web = nothing shows)
  await checkTerms(userId, { restOnFail: true });
};

/** { required } while this employee has to see the agree screen, else null */
export const useTermsDue = (userId) => {
  const [due, setDue] = useState(current.userId === userId ? current.due : null);
  useEffect(() => {
    const listener = (c) => { if (c.userId === userId) setDue(c.due); };
    listeners.add(listener);
    if (current.userId === userId) setDue(current.due);
    return () => { listeners.delete(listener); };
  }, [userId]);
  return due;
};

/** For code outside a screen (opening a notification): whether the agree screen is up */
export const termsDueNow = (userId) => !!(userId && current.userId === userId && current.due);

/** Let the employee in for now (server not reachable); asked again on a later app open */
export const dismissTermsForNow = (userId) => {
  dismissed = { userId, until: Date.now() + DISMISS_MS };
  publish(userId, null);
};

/**
 * The text to show: { version, notice_title, notice, terms, privacy, published_on }; null when nothing is to be shown
 * (already agreed on the server - saved here and the screen closes). Throws when the server can't be asked.
 */
export const fetchTermsDocument = async (userId) => {
  const res = await axios.post(API_ENDPOINTS.TERMS_CHECK, { user_id: userId }, { timeout: 15000 });
  const body = res?.data;
  if (!body || !(body.success == 1 || body.success === true)) throw new Error(body?.message || 'Could not load the terms');
  if (body.accepted || !body.document) {
    await saveTermsVersion(userId, body.accepted_version || body.required_version);
    publish(userId, null);
    return null;
  }
  await markTermsPending(userId, body.document.version || body.required_version || 1);
  return body.document;
};

/**
 * Saves "Agree" for the version shown. 'ok' (screen closes) | 'outdated' (a newer version was published - load it
 * again). Throws when it couldn't be saved.
 */
export const acceptTerms = async (userId, version) => {
  const res = await axios.post(API_ENDPOINTS.TERMS_ACCEPT, {
    user_id: userId,
    version,
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
    app_version: Constants.expoConfig?.version || '',
  }, { timeout: 15000 });
  const body = res?.data;
  if (body && (body.success == 1 || body.success === true)) {
    await saveTermsVersion(userId, version);
    publish(userId, null);
    return 'ok';
  }
  if (body?.reason === 'outdated') return 'outdated';
  throw new Error(body?.message || 'Could not save');
};

/** Sign-out: forget every saved version on this phone, so the next sign-in asks the server */
export const clearTermsAcceptance = async () => {
  dismissed = { userId: null, until: 0 };
  publish(null, null);
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(KEY_PREFIX) || k.startsWith(PENDING_PREFIX));
    if (keys.length) await AsyncStorage.multiRemove(keys);
  } catch (_) {}
};
