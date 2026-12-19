import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { REVAMP_API_URL, REVAMP_WEB_API_URL, API_ENDPOINTS } from '../constants/Config';
import { rizoNewFor } from './CompanyFeatures';
import { getLoggedUser } from './LocalDB';
import * as FileSystem from 'expo-file-system/legacy';
import * as Network from 'expo-network';

// Calls into rizo-revamp's /api/mobile/* routes. Signs in silently with the user id + password
// the app already logged in with (kept in LocalDB user_profile) and keeps the 30-day bearer
// token; a 401 (expired, password changed, access revoked) gets one fresh sign-in and retry.

const TOKEN_KEY = 'revamp_mobile_token';

const signIn = async () => {
  const user = await getLoggedUser();
  if (!user?.user_id || !user?.password) throw new Error('Not logged in');
  const res = await axios.post(`${REVAMP_API_URL}/auth/token`,
    { user_id: user.user_id, password: user.password },
    { timeout: 10000 });
  const token = res.data?.token;
  if (!token) throw new Error('Sign-in failed');
  try { await AsyncStorage.setItem(TOKEN_KEY, token); } catch (_) {}
  return token;
};

const getToken = async () => {
  try {
    const saved = await AsyncStorage.getItem(TOKEN_KEY);
    if (saved) return saved;
  } catch (_) {}
  return signIn();
};

/** The rizo-revamp token (signs in when there is none) — for loading a website photo (services/photoSource.js). */
export const getRevampToken = () => getToken();
/** A fresh sign-in (the saved token expired) — for a website photo that failed to load. */
export const renewRevampToken = () => signIn();

export const clearRevampToken = async () => {
  try { await AsyncStorage.removeItem(TOKEN_KEY); } catch (_) {}
};

const request = async (method, path, data, base = REVAMP_API_URL, timeout = 15000) => {
  const send = (token) => axios({
    method,
    url: `${base}${path}`,
    data,
    timeout,
    headers: {
      Authorization: `Bearer ${token}`,
      // A file upload ({ uri, name, type } on FormData) — as the app's other uploads send it
      ...(data instanceof FormData ? { 'Content-Type': 'multipart/form-data' } : {}),
    },
  });
  try {
    return (await send(await getToken())).data;
  } catch (e) {
    if (e?.response?.status !== 401) throw e;
    return (await send(await signIn())).data;
  }
};

// Server's own error text ("Subject is required", ...) when there is one
export const apiErrorMessage = (e, fallback) => e?.response?.data?.error || fallback;

// The request got no reply at all (offline, timeout, DNS) — the connection, not the server.
// Errors that are not HTTP errors from our own code (e.g. "Not logged in") are not network errors.
export const isNetworkError = (e) => !!e && !e.response && (e.request !== undefined || e.code === 'ERR_NETWORK' || e.code === 'ECONNABORTED' || /network error|timeout/i.test(e.message || ''));

// The alert for a list/screen that could not load: "No internet connection" when offline,
// otherwise "Could not load" with the server's own message (or the fallback).
export const loadFailureAlert = (e, fallback = 'Please check your connection and try again.') => (
  isNetworkError(e)
    ? { type: 'error', title: 'No internet connection', message: 'Please connect to the internet and try again.' }
    : { type: 'error', title: 'Could not load', message: apiErrorMessage(e, fallback) }
);


// The same alert, but none when the phone itself is offline: components/OfflineBanner.js then already covers the page
// with "No Internet Connection" and Back to Home, so a second "No internet" popup with OK is not shown on top of it.
// Same offline test as the banner. Online but the server not answering: the alert still shows (no blocker then).
export const loadFailureAlertUnlessOffline = async (e, fallback) => {
  if (isNetworkError(e)) {
    try {
      const state = await Network.getNetworkStateAsync();
      if (!state.isConnected || !state.isInternetReachable) return null;
    } catch (_) { /* unknown: show the alert */ }
  }
  return loadFailureAlert(e, fallback);
};

// This phone's Expo push token, so rizo-revamp can push to it directly (HR replies, ...)
export const PushTokenApi = {
  register: (pushToken, platform) => request('post', '/push-token', { push_token: pushToken, platform }),
  remove: (pushToken) => request('delete', '/push-token', { push_token: pushToken }),
};

// Shift punch reminders sent by the server (rizo-revamp lib/shiftReminders.ts, services/ShiftReminders.js):
// { push_token, platform, reminders: [{ shift_date, kind, fire_at, title, body }] } → { ready }
export const ShiftRemindersApi = {
  save: (body) => request('post', '/shift-reminders', body, REVAMP_API_URL, 10000),
};

export const HrQueriesApi = {
  list: () => request('get', '/hr-queries'),
  create: (body) => request('post', '/hr-queries', body),
  thread: (id) => request('get', `/hr-queries/${id}`),
  reply: (id, message) => request('post', `/hr-queries/${id}/messages`, { message }),
  escalate: (id) => request('post', `/hr-queries/${id}/escalate`),
  // Take back a query HR hasn't replied to yet (becomes 'Withdrawn', read-only)
  withdraw: (id) => request('post', `/hr-queries/${id}/withdraw`),
};

// The app's audit trail (services/AuditTrail.js) → the company's Audit Trail report. Only Rizo-new companies (the server decides: $doCompanyCodes) have it.
// Profile > Bank & Statutory > Additional Details: the company's extra fields with this employee's values (read-only)
export const AdditionalDetailsApi = {
  mine: () => request('get', '/additional-details'),
};

export const AuditApi = {
  // events: [{ id, at, label, screen, details, offline }] → { accepted: [id], dropped: [id] }
  send: (events) => request('post', '/audit-events', { events }),
};

// My Team. Read from the PHP API first — the same database the Leave Approval lists come from, so it works for
// OVH and DigitalOcean companies alike; rizo-revamp's own answer is only the fallback (older server).
export const TeamApi = {
  today: async () => {
    try {
      const user = await getLoggedUser();
      if (user?.user_id) {
        const res = await axios.post(API_ENDPOINTS.TEAM_TODAY, { user_id: user.user_id }, { timeout: 12000 });
        if (res.data && ('authorise' in res.data || 'approve' in res.data)) return res.data;
      }
    } catch (_) { /* fall through */ }
    return request('get', '/team-today');
  },
  // One person's punches of their current shift date. The server only answers for people in the caller's own teams.
  memberPunches: async (empPkey) => {
    const user = await getLoggedUser();
    if (!user?.user_id) throw new Error('Not logged in');
    const res = await axios.post(API_ENDPOINTS.TEAM_MEMBER_PUNCHES, { user_id: user.user_id, emp_pkey: empPkey }, { timeout: 12000 });
    const ok = res.data?.success;
    if (!(ok === 1 || ok === '1' || ok === true) || !res.data.data) throw new Error(res.data?.message || 'Could not load the punches.');
    return res.data.data;
  },
};

// A file from a /api/mobile route saved into the cache folder with the login token (one fresh sign-in on a 401);
// returns its file uri. A failure carries the HTTP status (e.response.status), like an axios error.
// base: REVAMP_API_URL (/api/mobile) unless given — a shared web route takes REVAMP_WEB_API_URL (/api)
const downloadToCache = async (path, fileName, failMessage, base = REVAMP_API_URL) => {
  const dest = `${FileSystem.cacheDirectory}${fileName}`;
  await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
  const get = (token) => FileSystem.downloadAsync(`${base}${path}`, dest, { headers: { Authorization: `Bearer ${token}` } });
  let res = await get(await getToken());
  if (res.status === 401) res = await get(await signIn());
  if (res.status !== 200) {
    await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
    throw Object.assign(new Error(failMessage), { response: { status: res.status } });
  }
  return res.uri;
};

// Salary slips from rizo-revamp (DigitalOcean companies): approved months only, and the PDF made by the
// server with the same design as the web employee login's Download PDF.
// What the company's plan allows in the app: { lock: null | 'no-plan' | 'plan-ended',
// items: { 'customer-visits': null | 'not-in-plan' | 'view-only' | 'menu-off', ... } } (services/MenuAccess.js).
// New-server companies only.
export const PlanAccessApi = {
  get: () => request('get', '/plan-access'),
};

// The employee's joining date, last approved working date and attendance-cycle months:
// { today, joiningDate, lastWorkingDate, months: [{ month, start, end }] } (services/WorkPeriod.js). New-server companies only.
export const WorkPeriodApi = {
  get: () => request('get', '/work-period'),
};

export const PayslipsApi = {
  list: () => request('get', '/payslips'),
  // Saves the PDF into the cache folder and returns its file uri
  download: (id, fileName) => downloadToCache(`/payslips/${id}/pdf`, fileName, 'Could not download the payslip'),
};

// The employee's own document (Profile > Other Details > Documents) stored on the website (/uploads/...):
// saved into the cache folder with the login token (the website shows those files only to a signed-in user).
export const DocumentsApi = {
  download: (id, fileName) => downloadToCache(`/document/${id}`, fileName, 'Could not open the document'),
};

// Profile › Assets & Documents (DigitalOcean companies) — the web employee login's About Me › My Assets,
// Generated Documents and My Documents, the signed-in employee's own only.
export const AllocationsApi = {
  assets: () => request('get', '/assets'),
  generatedDocuments: () => request('get', '/generated-documents'),
  // { document_name, doc_id, html }: the A4 page the web prints, turned into a PDF on the phone
  generatedDocument: (id) => request('get', `/generated-documents/${id}`),
  documents: () => request('get', '/allocated-documents'),
  // An allocated document's file (policy, handbook…) saved into the cache folder
  downloadDocument: (id, fileName) => downloadToCache(`/allocated-documents/${id}`, fileName, 'Could not download the document'),
};

// Selfie of a "Mobile with selfie" punch (rizo-revamp lib/punchSelfie.ts) — multipart: direction, punch_time and
// photo (JPEG), or no photo and no_selfie_reason. Sending the same punch again updates it.
export const PunchSelfieApi = {
  upload: (form) => request('post', '/punch-selfie', form),
  // Whether the signed-in employee must take a selfie with each punch (false outside Rizo-new companies (the server decides: $doCompanyCodes), without a call)
  required: async () => {
    const user = await getLoggedUser();
    if (!(await rizoNewFor(user?.user_id))) return false;
    return !!(await request('get', '/punch-selfie'))?.required;
  },
  // Today's selfie punches of the caller's team (the same people My Team lists), newest first:
  // [{ id, empFkey, empId, time, direction, source, hasPhoto }]. Only Rizo-new companies (the server decides: $doCompanyCodes) have selfie punch.
  teamToday: async () => {
    const user = await getLoggedUser();
    if (!(await rizoNewFor(user?.user_id))) return [];
    return (await request('get', '/team-selfies'))?.data || [];
  },
};

export const AnnouncementsApi = {
  list: () => request('get', '/announcements'),
  markRead: (id) => request('post', `/announcements/${id}/read`),
};

// The web employee login's own routes (rizo-revamp lib/appSession.ts accepts this app's token on them), so the
// approvals and Advance & Loan requests run exactly the web's rules. The server always acts as the signed-in
// employee: a queue query's empFkey is forced to the caller's own.
const web = (method, path, data) => request(method, path, data, REVAMP_WEB_API_URL);

export const LeaveApprovalsApi = {
  // Leaves where the caller is authorizer or approver
  queue: (empFkey) => web('get', `/leave/requests?authorizerFkey=${empFkey}&approverFkey=${empFkey}`),
  details: (id) => web('get', `/leave/requests/${id}/details`),
  // The leave's n-th document (0 = first) uploaded on the website, saved with the login token; its file uri
  // (edited by Bindhu 18-12-2026)
  document: (id, n, fileName) => downloadToCache(`/leave/requests/${id}/documents/${n}`, fileName, 'Could not open the document', REVAMP_WEB_API_URL),
  // action: authorize | approve | reject | cancellation/approve | cancellation/reject
  act: (id, action, remarks) => web('post', `/leave/requests/${id}/${action}`, { remarks: remarks || '' }),
};

// Reads an expense bill (photo / PDF) on the server: amount, date, vendor, bill no., GSTIN — services/BillReader.js.
// OCR takes a few seconds (longer when the reader is busy), hence the longer wait.
export const BillReaderApi = {
  read: (formData) => request('post', '/document-reader/bill', formData, REVAMP_WEB_API_URL, 45000),
};

// The employee's own PF / ESI / WWF status and documents, and adding one of their own documents (the Joining Checklist)
export const StatutoryApi = { mine: () => request('get', '/statutory') };
export const MyDocumentsApi = { add: (formData) => request('post', '/my-documents', formData, REVAMP_API_URL, 60000) };
// Reads a joining document (Aadhaar, PAN, passport, licence, voter ID, passbook, certificate) — services/DocumentReader.js
export const DocumentReaderApi = { read: (formData) => request('post', '/document-reader/document', formData, REVAMP_WEB_API_URL, 45000) };

export const ExpenseApprovalsApi = {
  queue: (empFkey) => web('get', `/expenses?authorizerFkey=${empFkey}&approverFkey=${empFkey}`),
  // action: authorize | approve | reject
  act: (id, action, remarks) => web('put', `/expenses/${id}/${action}`, { remarks: remarks || '' }),
};

// An expense receipt uploaded on the website (stored as /uploads/..., shown only behind the website login): saved
// into the cache folder with the login token, for the claim's own employee or its authoriser / approver.
// Returns the file uri. My Expense and Approvals › Expense (components/ImagePreview.js).
export const ExpenseAttachmentApi = {
  download: (id, fileName) => downloadToCache(`/expense/${id}/attachment`, fileName, 'Could not open the attachment'),
};
export const isWebsiteUpload = (stored) => /^\/uploads\//.test(String(stored || '').trim());
// The cache file name for a claim's receipt: one per claim, keeping the file type (expense_123.jpg)
export const attachmentCacheName = (row) => {
  const ext = ((String(row?.image || '').split('?')[0].match(/\.([A-Za-z0-9]+)$/) || [])[1] || '').toLowerCase();
  return `expense_${row?.emp_expenses_pkey}${ext ? `.${ext}` : ''}`;
};

export const AdvanceLoanApi = {
  people: () => web('get', '/advance-loan/people'),
  advanceLimit: (empFkey) => web('get', `/advances/limit?empFkey=${empFkey}`),
  advances: () => web('get', '/advances/requests'),
  loans: () => web('get', '/loans/requests'),
  applyAdvance: (body) => web('post', '/advances/requests', body),
  applyLoan: (body) => web('post', '/loans/requests', body),
  withdraw: (kind, id) => web('delete', `/${kind === 'advance' ? 'advances' : 'loans'}/requests/${id}`),
  // Requests the caller authorizes / approves
  queue: () => Promise.all([web('get', '/advances/requests?queue=1'), web('get', '/loans/requests?queue=1')]),
  // action: authorize | approve | reject
  act: (kind, id, action, remarks) => web('post', `/${kind === 'advance' ? 'advances' : 'loans'}/requests/${id}/${action}`, { remarks: remarks || undefined }),
};

// Requests › Resignation (web ESS My Requests › Resignation): the current request (or null), whether admin
// started the separation, the Authorize By people and the reasons; apply; withdraw
export const ResignationApi = {
  get: () => web('get', '/ess/resignation'),
  apply: (body) => web('post', '/ess/resignation', body),
  withdraw: () => web('post', '/ess/resignation/withdraw'),
};
