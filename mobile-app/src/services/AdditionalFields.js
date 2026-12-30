import axios from 'axios';
import { API_ENDPOINTS } from '../constants/Config';

// Additional Fields: extra joining fields a company adds on the website (Company Profile > Additional Fields).
// The app has no list of its own: it builds the boxes from what the server sends, so a field added, changed or
// made inactive later needs no new app build. The checks are the same as the website's
// (rizo-revamp lib/employeeCustomFields.ts) — the server checks again when saving.
//
// A field: { field_pkey, field_label, field_type: text|number|date|dropdown|checkbox, max_length, options,
//            text_format: any|alpha|digits|alnum|email|pattern, text_pattern, required }
// Values travel as { cf_<field_pkey>: value }: a date as YYYY-MM-DD, a ticked checkbox as 'Y'.

export const cfKey = (f) => `cf_${f.field_pkey}`;

const fmtOf = (f) => (f.field_type === 'text' && f.text_format) || 'any';

/** The company's active fields for sign-up ([] for a company without any, or when it can't be loaded). */
export const loadSignupFields = async (companyCode) => {
  try {
    const res = await axios.get(API_ENDPOINTS.SIGNUP_ADDITIONAL_FIELDS, {
      params: { company_code: String(companyCode || '').trim().toUpperCase() },
      timeout: 10000,
    });
    return Array.isArray(res.data?.fields) ? res.data.fields : [];
  } catch (_) {
    return [];
  }
};

/** What HR filled in on the candidate's accepted offer ({ cf_<id>: value }), to pre-fill; {} when there is none. */
export const loadOfferValues = async (companyCode, offerCode) => {
  try {
    const res = await axios.post(API_ENDPOINTS.SIGNUP_ADDITIONAL_FIELDS, {
      company_code: String(companyCode || '').trim().toUpperCase(),
      offer_code: offerCode,
    }, { headers: { 'Content-Type': 'application/json' }, timeout: 10000 });
    return res.data?.values && typeof res.data.values === 'object' ? res.data.values : {};
  } catch (_) {
    return {};
  }
};

/** Saves the values on the new sign-up (after register). Returns '' or the error to show. offerShown: the offer's
 *  values were pre-filled, so one the person cleared stays empty. */
export const saveSignupValues = async ({ companyCode, empJoinId, uploadToken, values, offerShown }) => {
  try {
    const res = await axios.post(API_ENDPOINTS.SIGNUP_ADDITIONAL_FIELDS, {
      company_code: String(companyCode || '').trim().toUpperCase(),
      emp_join_id: empJoinId,
      upload_token: uploadToken,
      values,
      offer_shown: !!offerShown,
    }, { headers: { 'Content-Type': 'application/json' }, timeout: 20000 });
    return res.data?.success === 1 ? '' : (res.data?.error || 'Could not save the Additional Details.');
  } catch (e) {
    return e?.response?.data?.error || 'Could not save the Additional Details.';
  }
};

/** The example shown inside an empty box: none for Letters only, Numbers only, Letters and numbers or Email
 *  (user 2026-12-30), as on the website. */
export const formatHint = (f) => {
  switch (fmtOf(f)) {
    case 'alpha':
    case 'digits':
    case 'alnum':
    case 'email': return '';
    case 'pattern': return f.text_pattern || '';
    default: return f.field_type === 'number' ? 'Number' : f.field_label;
  }
};

/** Cleans what is typed, so a box can only take its field's format. */
export const cleanInput = (f, raw) => {
  const v = String(raw ?? '');
  if (f.field_type === 'number') return v.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1');
  if (f.field_type !== 'text') return v;
  switch (fmtOf(f)) {
    case 'alpha': return v.replace(/[^A-Za-z ]/g, '').replace(/^\s+/, '').replace(/\s{2,}/g, ' ');
    case 'digits': return v.replace(/\D/g, '');
    case 'alnum': return v.replace(/[^A-Za-z0-9]/g, '');
    case 'email': return v.replace(/\s/g, '');
    case 'pattern': return v.toUpperCase().replace(/[^A-Z0-9\-/. ]/g, '').slice(0, (f.text_pattern || '').length || undefined);
    default: return v;
  }
};

/** Most characters a box takes. */
export const inputMax = (f) => {
  if (f.field_type === 'number') return (f.max_length || 18) + 1; // room for the decimal point
  if (f.field_type !== 'text') return undefined;
  if (fmtOf(f) === 'pattern' && f.text_pattern) return f.text_pattern.length;
  return f.max_length || undefined;
};

export const keyboardFor = (f) => {
  if (f.field_type === 'number') return 'decimal-pad';
  if (fmtOf(f) === 'digits') return 'number-pad';
  if (fmtOf(f) === 'email') return 'email-address';
  return 'default';
};

export const capitalizeFor = (f) => (fmtOf(f) === 'pattern' ? 'characters' : fmtOf(f) === 'email' || fmtOf(f) === 'alnum' ? 'none' : 'sentences');

const matchesPattern = (v, p) => {
  if (v.length !== p.length) return false;
  for (let i = 0; i < p.length; i++) {
    if (p[i] === 'A' ? !/[A-Z]/.test(v[i]) : p[i] === '9' ? !/\d/.test(v[i]) : v[i] !== p[i]) return false;
  }
  return true;
};

/** The label as shown: a mandatory field gets a * (as the app's other required boxes). */
export const fieldLabel = (f) => (f.required && f.field_type !== 'checkbox' ? `${f.field_label} *` : f.field_label);

/** '' when the value is fine, else the message. Empty is fine unless the field is mandatory. */
export const valueError = (f, value) => {
  const v = String(value ?? '').trim();
  if (!v) return f.required && f.field_type !== 'checkbox' ? `${f.field_label} is required` : '';
  const label = f.field_label;
  switch (f.field_type) {
    case 'text': {
      const fmt = fmtOf(f);
      if (fmt === 'pattern' && f.text_pattern) {
        return matchesPattern(v, f.text_pattern) ? '' : `${label} must look like ${f.text_pattern} (A = letter, 9 = digit)`;
      }
      if (f.max_length && v.length > f.max_length) return `${label} can be up to ${f.max_length} characters`;
      if (fmt === 'alpha' && !/^[A-Za-z ]+$/.test(v)) return `${label} can have letters only`;
      if (fmt === 'digits' && !/^\d+$/.test(v)) return `${label} can have numbers only`;
      if (fmt === 'alnum' && !/^[A-Za-z0-9]+$/.test(v)) return `${label} can have letters and numbers only`;
      if (fmt === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return `Enter a valid email for ${label}`;
      return '';
    }
    case 'number': {
      if (!/^\d+(\.\d+)?$/.test(v)) return `${label} must be a number`;
      return f.max_length && v.replace('.', '').length > f.max_length ? `${label} can be up to ${f.max_length} digits` : '';
    }
    case 'date': return /^\d{4}-\d{2}-\d{2}$/.test(v) ? '' : `Enter a valid date for ${label}`;
    case 'dropdown': return (f.options || []).includes(v) ? '' : `Pick a value from the list for ${label}`;
    case 'checkbox': return v === 'Y' || v === 'N' ? '' : `${label} must be Yes or No`;
    default: return '';
  }
};

/** A YYYY-MM-DD value as dd-mm-yyyy for the screen. */
export const dateText = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? `${v.slice(8, 10)}-${v.slice(5, 7)}-${v.slice(0, 4)}` : '');

/** A Date as YYYY-MM-DD (its own calendar day, not shifted by the time zone). */
export const isoDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
