import { useEffect, useMemo, useRef, useState } from 'react';
import * as FileSystem from 'expo-file-system/legacy';
import { IMAGE_ROOT, REVAMP_API_URL } from '../constants/Config';
import { getRevampToken, renewRevampToken } from './RevampApi';

// One place that turns an employee photo value into an <Image> source:
//  - a full link (https://..., data:, file:)            -> as it is
//  - a website photo '/uploads/<COMPANY>/<file>'          -> rizo-revamp /api/mobile/photo with the app's login
//    token (the website shows those files only to a signed-in user, never publicly)
//  - a rizo-revamp mobile route '/api/mobile/...'          -> that route with the login token (punch selfies)
//  - a legacy v1 file name / '/img/avatar/...'             -> the PHP server (IMAGE_ROOT)

let cachedToken = null;
let tokenRequest = null;
const listeners = new Set(); // every mounted usePhotoSource, told when the token is renewed
const setCachedToken = (t) => {
  cachedToken = t || null;
  listeners.forEach((fn) => fn(cachedToken));
  return cachedToken;
};
const loadToken = () => {
  if (cachedToken) return Promise.resolve(cachedToken);
  if (!tokenRequest) {
    tokenRequest = getRevampToken()
      .then(setCachedToken)
      .catch(() => null)
      .finally(() => { tokenRequest = null; });
  }
  return tokenRequest;
};

const isWebsitePhoto = (s) => s.startsWith('/uploads/') || s.startsWith('/api/mobile/');

/** The source for a photo value, or null when there is none (or a website photo while the token isn't known yet). */
export const photoSourceFor = (pic, token) => {
  const s = String(pic || '').trim();
  if (!s) return null;
  if (/^(https?:|data:|file:)/i.test(s)) return { uri: s };
  if (isWebsitePhoto(s)) {
    if (!token) return null;
    // k (a bit of the token, ignored by the server) changes the address when the token is renewed, so the
    // <Image> really loads again instead of keeping the failed result
    const uri = s.startsWith('/api/mobile/')
      ? `${REVAMP_API_URL}${s.slice('/api/mobile'.length)}?k=${token.slice(-8)}`
      : `${REVAMP_API_URL}/photo?src=${encodeURIComponent(s)}&k=${token.slice(-8)}`;
    return { uri, headers: { Authorization: `Bearer ${token}` } };
  }
  return { uri: `${IMAGE_ROOT}/${s.replace(/^\/+/, '')}` };
};

// The saved token lasts 30 days: when a website photo fails, sign in again once (at most every 10 minutes, so a
// photo that is really missing doesn't keep signing in) and every photo on screen retries with the new token.
let renewing = null;
let lastRenew = 0;
/**
 * Call from an <Image>'s onError with the source it used. Resolves true when the photo will load again with a
 * new token (keep waiting), false when it really failed (show the placeholder / initials).
 */
export const retryPhoto = async (source) => {
  // A saved copy (useProfilePhoto below) that doesn't open: thrown away, the next open downloads it again
  if (typeof source?.uri === 'string' && source.uri.startsWith(PHOTO_DIR)) {
    forgetSavedFile(source.uri);
    return false;
  }
  const auth = source?.headers?.Authorization;
  if (!auth) return false; // not a website photo
  const used = auth.replace(/^Bearer /, '');
  if (!renewing) {
    if (cachedToken && used !== cachedToken) return true; // already renewed: the re-render uses the new token
    if (Date.now() - lastRenew < 10 * 60 * 1000) return false;
    lastRenew = Date.now();
    // at most 15 s: a sign-in that hangs must not leave photos waiting forever
    const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 15000));
    renewing = Promise.race([renewRevampToken(), timeout])
      .then((t) => (t ? setCachedToken(t) : cachedToken)) // a failed sign-in keeps the old token
      .catch(() => cachedToken)
      .finally(() => { renewing = null; });
  }
  const fresh = await renewing;
  return !!fresh && fresh !== used;
};

/** React hook: the <Image> source for a photo value (fetches the login token only when a website photo needs it). */
export const usePhotoSource = (pic) => {
  const s = String(pic || '').trim();
  const needsToken = isWebsitePhoto(s);
  const [token, setToken] = useState(cachedToken);
  useEffect(() => {
    if (!needsToken) return undefined;
    const onRenew = (t) => { if (t) setToken(t); };
    listeners.add(onRenew);
    if (!token) loadToken().then(onRenew);
    return () => { listeners.delete(onRenew); };
  }, [needsToken]); // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => photoSourceFor(s, token), [s, token]);
};

// ─── The employee's own photo (Home's avatar, Profile) ───────────────────────────────────────────────────────────
// edited by Bindhu 19-12-2026: the photo showed the placeholder first and came in late (user 2026-12-19). Each open
// waited for the login token (and right after sign-in, a fresh sign-in to rizo-revamp), then downloaded the full-size
// photo again. Now:
//   - the photo is saved on the phone once (app cache folder) and shown from there on every open, at once
//   - the splash and the sign-in start the download (preloadProfilePhoto), so Home already has it when it opens
//   - while a NEW photo downloads, the last one shown stays (not the placeholder)
//   - a download that fails (offline, server) falls back to loading it as before (usePhotoSource)
// A changed photo has a new stored name, so it is downloaded again; sign-out throws the saved copies away.

const PHOTO_DIR = `${FileSystem.cacheDirectory || ''}profile-photo/`;
const savedFiles = new Map(); // photo value -> file:// of its saved copy
const savingNow = new Map(); // photo value -> its download
const failedSave = new Set(); // photo values whose download failed this run (shown the old way)
const savedListeners = new Set();
const tellSaved = () => savedListeners.forEach((fn) => fn());

const fileNameFor = (s) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  const ext = (s.match(/\.(png|jpe?g|webp|gif)(?:$|\?)/i) || [])[1] || 'jpg';
  return `${h.toString(16)}_${s.length}.${ext.toLowerCase()}`;
};

const forgetSavedFile = (fileUri) => {
  for (const [k, v] of savedFiles) if (v === fileUri) savedFiles.delete(k);
  FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => {});
};

const savePhoto = (pic) => {
  const s = String(pic || '').trim();
  if (!s || /^(data:|file:)/i.test(s) || !FileSystem.cacheDirectory) return Promise.resolve(null);
  if (savedFiles.has(s)) return Promise.resolve(savedFiles.get(s));
  if (savingNow.has(s)) return savingNow.get(s);
  const job = (async () => {
    const dest = PHOTO_DIR + fileNameFor(s);
    try {
      const info = await FileSystem.getInfoAsync(dest);
      if (info.exists && info.size > 0) return dest; // saved on an earlier open
      const token = isWebsitePhoto(s) ? await loadToken() : null;
      const src = photoSourceFor(s, token);
      if (!src?.uri || !/^https?:/i.test(src.uri)) return null;
      await FileSystem.makeDirectoryAsync(PHOTO_DIR, { intermediates: true }).catch(() => {});
      const part = `${dest}.part`;
      const res = await FileSystem.downloadAsync(src.uri, part, { headers: src.headers || {} });
      const type = String(res?.headers?.['Content-Type'] || res?.headers?.['content-type'] || '');
      if (res?.status !== 200 || (type && !type.startsWith('image/'))) {
        await FileSystem.deleteAsync(part, { idempotent: true }).catch(() => {});
        return null;
      }
      await FileSystem.moveAsync({ from: part, to: dest });
      return dest;
    } catch (_) {
      return null;
    }
  })().then((file) => {
    savingNow.delete(s);
    if (file) { savedFiles.set(s, file); failedSave.delete(s); } else failedSave.add(s);
    tellSaved();
    return file;
  });
  savingNow.set(s, job);
  return job;
};

/** Starts saving the employee's photo (splash, sign-in) so Home shows it at once. Never throws. */
export const preloadProfilePhoto = (pic) => {
  const s = String(pic || '').trim();
  if (s) failedSave.delete(s); // a new try (back online)
  return savePhoto(s).catch(() => null);
};

/** Sign-out: saved photos and the login token in memory go (the next employee signs in fresh) */
export const resetPhotos = async () => {
  savedFiles.clear();
  savingNow.clear();
  failedSave.clear();
  lastProfilePhoto = null;
  cachedToken = null; // not setCachedToken: on-screen photos keep theirs until they close
  try { await FileSystem.deleteAsync(PHOTO_DIR, { idempotent: true }); } catch (_) {}
};

// The last own photo shown (any screen): a screen opened while a new photo downloads shows this, not the placeholder
let lastProfilePhoto = null;

/** React hook: the <Image> source for the employee's OWN photo — the saved copy when there is one. */
export const useProfilePhoto = (pic) => {
  const s = String(pic || '').trim();
  const remote = usePhotoSource(s);
  const [, setTick] = useState(0);
  const shown = useRef(lastProfilePhoto);

  useEffect(() => {
    const onSaved = () => setTick((t) => t + 1);
    savedListeners.add(onSaved);
    return () => { savedListeners.delete(onSaved); };
  }, []);
  useEffect(() => {
    if (s && !savedFiles.has(s) && !failedSave.has(s)) savePhoto(s);
  }, [s]);

  const file = s ? savedFiles.get(s) : null;
  const fileSource = useMemo(() => (file ? { uri: file } : null), [file]);
  let out;
  if (!s) out = null;
  else if (/^(data:|file:)/i.test(s)) out = remote;
  else if (fileSource) out = fileSource;
  else if (failedSave.has(s)) out = remote; // could not save it: loaded as before
  else out = shown.current; // still downloading: the last photo shown (or the placeholder)
  if (out) { shown.current = out; if (out === fileSource) lastProfilePhoto = out; }
  return out;
};
