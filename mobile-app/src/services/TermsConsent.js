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

const savedKey = (userId) => `terms_accepted_${String(userId || '').toUpperCase()}`;
const KEY_PREFIX = 'terms_accepted_';

let current = { userId: null, due: null }; // due: { required } while the screen should show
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

// "Let in for now" holds this long: Home reloads the menus as soon as it opens, which would bring the screen straight
// back (and again, and again) while the text can't be loaded
const DISMISS_MS = 15 * 60 * 1000;
let dismissed = { userId: null, until: 0 };

/** From the menu reply: the version to have agreed to (missing = the server couldn't say -> nothing changes) */
export const onTermsVersion = async (userId, required) => {
  if (!userId || required === undefined || required === null) return;
  const need = Number(required) || 0;
  const saved = await savedTermsVersion(userId);
  const resting = dismissed.userId === userId && Date.now() < dismissed.until;
  const due = need > 0 && saved < need && !resting ? { required: need } : null;
  if (JSON.stringify(due) !== JSON.stringify(current.userId === userId ? current.due : null)) publish(userId, due);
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
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(KEY_PREFIX));
    if (keys.length) await AsyncStorage.multiRemove(keys);
  } catch (_) {}
};
