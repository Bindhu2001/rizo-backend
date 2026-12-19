const AUTH_URL = 'https://v1.mypayrollmaster.online/api/v1';
const NEWAPP_URL = 'https://v1.mypayrollmaster.online/api/v1/newapp';
export const IMAGE_ROOT = 'https://v1.mypayrollmaster.online';
// rizo-revamp's mobile routes (Connect to HR) — bearer-token auth, see services/RevampApi.js
export const REVAMP_ORIGIN = 'https://login.rizohrms.com';
export const REVAMP_API_URL = `${REVAMP_ORIGIN}/api/mobile`;
// rizo-revamp's employee self-service routes the app shares with the web employee login (same bearer token):
// Leave / Expense / Advance & Loan approvals and the Advance & Loan requests
export const REVAMP_WEB_API_URL = `${REVAMP_ORIGIN}/api`;
// A file path rizo-revamp stores as "/uploads/..." → a full link; full links stay as they are
export const revampFileUrl = (v) => {
  const s = String(v || '').trim();
  if (/^https?:\/\//.test(s)) return s;
  return s.startsWith('/') ? `${REVAMP_ORIGIN}${s}` : null;
};
// Which companies are on the new Rizo server is decided by the server (newapp/app_features), never by a list in
// the app: services/CompanyFeatures.js.

export const API_ENDPOINTS = {
  AUTH: `${AUTH_URL}/login`,
  ATTENDANCE: `${AUTH_URL}/attendance`,
  LEAVES: `${NEWAPP_URL}/leave`,
  ATTENDANCE_LOGS: `${NEWAPP_URL}/attendance_logs`,
  ATTENDANCE_PUNCHES: `${NEWAPP_URL}/attendance_punches`,
  DEVICE_ATTENDANCE: `${NEWAPP_URL}/get_device_attendance`,
  REGULARISATION_LOGS: `${NEWAPP_URL}/regularisation_logs`,
  REGULARISE: `${NEWAPP_URL}/regularise`,
  SWIPE: `${NEWAPP_URL}/swipe`,
  UPCOMING_EVENTS: `${NEWAPP_URL}/upcoming_events`,
  VISIT_SYNC: `${NEWAPP_URL}/customer_visit_sync`,
  LEAVE_ITEMS: `${NEWAPP_URL}/leave_items`,
  LEAVE_HISTORY: `${NEWAPP_URL}/leave_history`,
  SUBMIT_EXPENSE: `${NEWAPP_URL}/submit_expense`,
  GET_SUBMITTED_EXPENSES: `${NEWAPP_URL}/get_submitted_expenses`,
  GET_EXPENSE_TYPES: `${NEWAPP_URL}/get_expense_types`,
  GET_COUNTRIES: 'https://v1.mypayrollmaster.online/api/v2qa/newapp/get_countries_MyProfile',
  GET_COUNTRIES_BY_CODE: `${NEWAPP_URL}/countries`,
  UPDATE_PROFILE: `${NEWAPP_URL}/update_profile`,
  SALARY_SLIP: `${NEWAPP_URL}/get_salary_slip`,
  MONTHLY_GROSS: `${NEWAPP_URL}/get_monthly_gross`,
  REGISTER_PUSH_TOKEN: `${NEWAPP_URL}/register_push_token`,
  UNREGISTER_PUSH_TOKEN: `${NEWAPP_URL}/unregister_push_token`,
  CHECK_ROLES: `${NEWAPP_URL}/check_hierarchy_role`,
  ALLOCATE_MENUS: `${NEWAPP_URL}/allocate_menus`,
  // Terms & Privacy agree screen (services/TermsConsent.js), every company
  TERMS_CHECK: `${NEWAPP_URL}/terms_check`,
  TERMS_ACCEPT: `${NEWAPP_URL}/terms_accept`,
  REGULARISATION_HIERARCHY: `${NEWAPP_URL}/regularisation_hierarchy_list`,
  REGULARISATION_APPROVAL_ACTION: `${NEWAPP_URL}/regularisation_approval`,
  REGULARISATION_APPROVED_LIST: `${NEWAPP_URL}/regularisation_approved_list`,
  REGULARISATION_CANCEL: `${NEWAPP_URL}/regularisation_cancel`,
  LEAVE_HIERARCHY: `${NEWAPP_URL}/leave_hierarchy_list`,
  TEAM_TODAY: `${NEWAPP_URL}/team_today`,
  TEAM_MEMBER_PUNCHES: `${NEWAPP_URL}/team_member_punches`,
  APP_FEATURES: `${NEWAPP_URL}/app_features`,
  LEAVE_ACTION: `${NEWAPP_URL}/leave_action`,
  LEAVE_APPROVED_LIST: `${NEWAPP_URL}/leave_approved_already_lists`,
  LEAVE_CANCEL: `${NEWAPP_URL}/leave_cancel`,
  // An employee's request to cancel authorised / approved leave, for the old-server Leave Approvals screen
  LEAVE_CANCELLATION_LIST: `${NEWAPP_URL}/leave_cancellation_hierarchy_list`,
  LEAVE_CANCELLATION_ACTION: `${NEWAPP_URL}/leave_cancellation_action`,
  CUSTOMER_VISIT_HISTORY: `${NEWAPP_URL}/customer_visit_history`,
  EXPENSE_REMOVE: `${NEWAPP_URL}/expense_remove`,
  CHECK_EMAIL_EXISTS: `${NEWAPP_URL}/checkEmailExists`,
  CHECK_OFFER_ID: `${NEWAPP_URL}/checkOfferId`,
  SIGNUP_DOCUMENT: `${NEWAPP_URL}/signupDocument`,
  // DigitalOcean company sign-up photo → the website's own storage (rizo-revamp, checked with the PHP's upload token)
  SIGNUP_PHOTO: `${REVAMP_API_URL}/signup/photo`,
  // Reads a document photo during sign-up (no login; nothing stored) — services/SignupScan.js
  SIGNUP_READ_DOCUMENT: `${REVAMP_API_URL}/signup/read-document`,
  // A company's Additional Fields at sign-up (list, then save on the new sign-up with the PHP's upload token) — services/AdditionalFields.js
  SIGNUP_ADDITIONAL_FIELDS: `${REVAMP_API_URL}/signup/additional-fields`,
  REGISTER: `${NEWAPP_URL}/register`,
  EMPLOYEE_PUNCH_DETAILS: `${NEWAPP_URL}/getEmployeePunchDetails`,
  SHIFT_SCHEDULE: `${NEWAPP_URL}/shift_schedule`,
  GET_EMPLOYEE_FULL_DETAILS: `${NEWAPP_URL}/get_employee_full_details`,
  APPROVERS: `${NEWAPP_URL}/approvers`,
  GET_EMPLOYEE_PERSONAL: `${NEWAPP_URL}/get_employee_personal_details`,
  GET_EMPLOYEE_DOCUMENTS: `${NEWAPP_URL}/get_employee_documents_details`,
  GET_EMPLOYEE_BANK: `${NEWAPP_URL}/get_employee_bank_details`,
  GET_EMPLOYEE_ADDRESS: `${NEWAPP_URL}/get_employee_address_details`,
  CHECK_AADHAR: `${NEWAPP_URL}/checkAadhar`,
  CHECK_PAN: `${NEWAPP_URL}/checkPan`,
  CHECK_UAN: `${NEWAPP_URL}/checkUan`,
  CHECK_PF: `${NEWAPP_URL}/checkPf`,
  CHECK_ESI: `${NEWAPP_URL}/checkEsi`,
  CHECK_LWF: `${NEWAPP_URL}/checkLwf`,
  RESET_PASSWORD: `${NEWAPP_URL}/reset_password`,
  // Login page "Forgot password?" (no login): a code to the registered email, then a new password
  FORGOT_PASSWORD_CODE: `${NEWAPP_URL}/forgot_password_code`,
  FORGOT_PASSWORD_RESET: `${NEWAPP_URL}/forgot_password_reset`,
};

