/**
 * LocalDB.js
 * 
 * Optimized local SQLite database layer for offline-first operation.
 * Refined to ensure maximum reliability during zero-connection states.
 */

import * as SQLite from 'expo-sqlite';
import { clearTermsAcceptance } from './TermsConsent';
import AsyncStorage from '@react-native-async-storage/async-storage';

let db = null;
let initPromise = null;

// ─── Open / Initialize ────────────────────────────────────────────────────────
export const initDB = async () => {
  // initPromise first: `db` is assigned before tables/migrations finish, so a
  // concurrent caller must wait for the whole init, not grab `db` early
  if (initPromise) return initPromise;
  if (db) return db;

  initPromise = (async () => {
    try {
      db = await SQLite.openDatabaseAsync('rizo_local.db');

    // Create tables individually to ensure one failure doesn't block the rest
    await db.execAsync('PRAGMA journal_mode = WAL;');

    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS attendance (
        id          TEXT    PRIMARY KEY,
        user_id     TEXT    NOT NULL,
        type        TEXT    NOT NULL,
        punch_time  TEXT    NOT NULL,
        latitude    REAL    DEFAULT 0,
        longitude   REAL    DEFAULT 0,
        address     TEXT,
        sync_status TEXT    DEFAULT 'PENDING',
        is_offline  INTEGER DEFAULT 0
      );
    `);

    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS user_profile (
        user_id       TEXT PRIMARY KEY,
        employee_name TEXT,
        department    TEXT,
        joining_date  TEXT,
        date_of_birth TEXT,
        designation   TEXT,
        profile_pic   TEXT,
        emp_pkey      TEXT,
        password      TEXT NOT NULL,
        email         TEXT,
        phone         TEXT
      );
    `);

    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS client_visits (
        id              TEXT    PRIMARY KEY,
        user_id         TEXT    NOT NULL,
        client_name     TEXT    NOT NULL,
        contact_number  TEXT,
        contact_person  TEXT,
        purpose         TEXT,
        location        TEXT,
        latitude        REAL,
        longitude       REAL,
        start_time      TEXT,
        step_in_time    TEXT,
        step_in_lat     REAL,
        step_in_lng     REAL,
        step_in_address TEXT,
        end_time        TEXT,
        end_lat         REAL,
        end_lng         REAL,
        end_address     TEXT,
        status          TEXT    DEFAULT 'SCHEDULED',
        sync_status     TEXT    DEFAULT 'PENDING',
        created_at      TEXT
      );
    `);

    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS leaves (
        id            TEXT    PRIMARY KEY,
        user_id       TEXT    NOT NULL,
        leave_type    TEXT    NOT NULL,
        from_date     TEXT    NOT NULL,
        to_date       TEXT    NOT NULL,
        from_half     TEXT    DEFAULT 'Full Day',
        to_half       TEXT    DEFAULT 'Full Day',
        status        TEXT    DEFAULT 'PENDING',
        reason        TEXT,
        authorized_by TEXT,
        approved_by   TEXT,
        contact_no    TEXT,
        created_at    TEXT    NOT NULL
      );
    `);

    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS attendance_reg (
        id            TEXT    PRIMARY KEY,
        user_id       TEXT    NOT NULL,
        punch_date    TEXT    NOT NULL,
        actual_time   TEXT,
        expected_time TEXT,
        type          TEXT,
        reason        TEXT,
        status        TEXT    DEFAULT 'PENDING',
        created_at    TEXT    NOT NULL
      );
    `);

    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS notifications (
        id          TEXT    PRIMARY KEY,
        user_id     TEXT    NOT NULL,
        title       TEXT    NOT NULL,
        message     TEXT    NOT NULL,
        type        TEXT    NOT NULL,
        is_read     INTEGER DEFAULT 0,
        sync_status TEXT    DEFAULT 'SYNCED',
        created_at  TEXT    NOT NULL
      );
    `);

    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS punch_config (
        user_id    TEXT PRIMARY KEY,
        config     TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    // Selfie of a "Mobile with selfie" punch waiting to upload (services/PunchSelfie.js).
    // punch_time is the same 'YYYY-MM-DD HH:MM:SS' the punch syncs with; photo_uri is null for "No selfie".
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS punch_selfies (
        id         TEXT PRIMARY KEY,
        user_id    TEXT NOT NULL,
        direction  TEXT NOT NULL,
        punch_time TEXT NOT NULL,
        photo_uri  TEXT,
        reason     TEXT,
        created_at TEXT NOT NULL
      );
    `);

    // Audit trail of the app (services/AuditTrail.js): every screen, tap and action, kept here — offline too — until
    // rizo-revamp has stored it. seq = the order they happened in; at = ISO time on the phone.
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS audit_events (
        seq      INTEGER PRIMARY KEY AUTOINCREMENT,
        id       TEXT    NOT NULL UNIQUE,
        user_id  TEXT    NOT NULL,
        at       TEXT    NOT NULL,
        label    TEXT    NOT NULL,
        screen   TEXT,
        details  TEXT,
        offline  INTEGER NOT NULL DEFAULT 0
      );
    `);

    // ─── Migrations ───
    // Column additions for existing tables (won't affect new installs)
    const migrations = [
      { table: 'attendance', cols: ['address', 'sync_status', 'is_offline'] },
      { table: 'user_profile', cols: ['password', 'email', 'phone', 'emp_pkey', 'designation', 'emp_company_id'] },
      { table: 'client_visits', cols: ['contact_number', 'contact_person', 'purpose', 'step_in_time', 'created_at', 'step_in_lat', 'step_in_lng', 'end_lat', 'end_lng', 'step_in_address', 'end_address', 'start_synced', 'step_in_synced', 'start_offline', 'step_in_offline', 'end_offline', 'end_synced'] },
      { table: 'leaves', cols: ['from_half', 'to_half', 'authorized_by', 'approved_by', 'contact_no', 'created_at'] },
      { table: 'attendance_reg', cols: ['actual_time', 'expected_time', 'reason', 'created_at'] }
    ];

    for (const m of migrations) {
      for (const col of m.cols) {
        try { await db.execAsync(`ALTER TABLE ${m.table} ADD COLUMN ${col} TEXT`); } catch (_) { }
      }
    }

    console.log('[LocalDB] Database migrations and initialization successful ✅');
    return db;
  } catch (error) {
    console.error('[LocalDB] Initialization failed:', error);
    db = null;
    initPromise = null;
    throw error;
  }
  })();

  return initPromise;
};

// ─── Audit trail (services/AuditTrail.js) ──────────────────────────────────────
/** Saves events in one statement: [{ id, userId, at, label, screen, details (object), offline }] */
export const saveAuditEvents = async (events) => {
  if (!events.length) return;
  const database = await initDB();
  await database.runAsync(
    `INSERT OR IGNORE INTO audit_events (id, user_id, at, label, screen, details, offline) VALUES ${events.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
    events.flatMap((e) => [e.id, e.userId, e.at, e.label, e.screen || null, e.details ? JSON.stringify(e.details) : null, e.offline ? 1 : 0])
  );
};

/** The oldest `limit` events of one user, in the order they happened */
export const getAuditEvents = async (userId, limit) => {
  const database = await initDB();
  const rows = await database.getAllAsync(
    `SELECT id, at, label, screen, details, offline FROM audit_events WHERE user_id = ? ORDER BY seq LIMIT ?`,
    [userId, limit]
  );
  return rows.map((r) => {
    let details = null;
    try { details = r.details ? JSON.parse(r.details) : null; } catch (_) { details = null; }
    return { id: r.id, at: r.at, label: r.label, screen: r.screen || undefined, details: details || undefined, offline: r.offline === 1 };
  });
};

export const deleteAuditEvents = async (ids) => {
  if (!ids.length) return;
  const database = await initDB();
  for (let i = 0; i < ids.length; i += 400) {
    const part = ids.slice(i, i + 400);
    await database.runAsync(`DELETE FROM audit_events WHERE id IN (${part.map(() => '?').join(', ')})`, part);
  }
};

export const countAuditEvents = async (userId) => {
  const database = await initDB();
  const row = await database.getFirstAsync(`SELECT COUNT(*) AS n FROM audit_events WHERE user_id = ?`, [userId]);
  return row ? Number(row.n) : 0;
};

// ─── Attendance ──────────────────────────────────────────────────────────────
let punchSeq = 0;
export const savePunchLocal = async ({ userId, type, punchTime, latitude = 0, longitude = 0, address = null, isOffline = 0 }) => {
  const database = await initDB();
  // Duplicate punch sequence guard removed to allow better multi-punch reliability in same session
  /*
  const lastTypeRow = await database.getFirstAsync(
    `SELECT type FROM attendance WHERE user_id = ? ORDER BY punch_time DESC LIMIT 1`,
    [userId]
  );
  if (lastTypeRow && lastTypeRow.type === type.toUpperCase()) {
    console.log('[LocalDB] Duplicate punch sequence ignored');
    return null;
  }
  */

  // Counter + random suffix: two punches in the same millisecond must not share a primary key
  punchSeq = (punchSeq + 1) % 1000000;
  const id = `att_${Date.now()}_${punchSeq}_${Math.random().toString(36).slice(2, 6)}`;
  try {
    await database.runAsync(
      `INSERT INTO attendance (id, user_id, type, punch_time, latitude, longitude, address, sync_status, is_offline)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)`,
      [id, userId, type.toUpperCase(), punchTime, latitude, longitude, address, isOffline ? 1 : 0]
    );
    return id;
  } catch (e) {
    console.error('[LocalDB] Failed to insert punch:', e);
    throw e;
  }
};

// Row is inserted immediately on tap (see processPunch) so insertion order
// (rowid) always matches actual tap order, even if location/geocode resolve
// slowly or out of order relative to another punch. This fills in the
// coordinates/address once they're resolved, without touching row order.
export const updatePunchLocation = async (id, { latitude, longitude, address }) => {
  const database = await initDB();
  await database.runAsync(
    `UPDATE attendance SET latitude = ?, longitude = ?, address = ? WHERE id = ?`,
    [latitude, longitude, address, id]
  );
};

export const getPendingCount = async () => {
  const database = await initDB();
  const row = await database.getFirstAsync(`SELECT COUNT(*) as count FROM attendance WHERE sync_status = 'PENDING'`);
  return row ? row.count : 0;
};

// Punches + customer visits still waiting to reach the server (drives the sync retry timer)
export const getPendingSyncCount = async () => {
  const database = await initDB();
  const row = await database.getFirstAsync(
    `SELECT (SELECT COUNT(*) FROM attendance WHERE sync_status = 'PENDING')
          + (SELECT COUNT(*) FROM client_visits WHERE sync_status = 'PENDING')
          + (SELECT COUNT(*) FROM punch_selfies) as count`
  );
  return row ? row.count : 0;
};

export const getLastPunchType = async (userId) => {
  const database = await initDB();
  // Ordered by rowid (true insertion order), not punch_time — an offline punch's
  // wall-clock timestamp can land after a later online punch's once the device's
  // clock corrects itself on reconnect, which would otherwise flip this lookup.
  const row = await database.getFirstAsync(`SELECT type FROM attendance WHERE user_id = ? ORDER BY rowid DESC LIMIT 1`, [userId]);
  return row ? row.type : 'NONE';
};

// ─── User Profile ────────────────────────────────────────────────────────────
export const saveUserLocally = async (user, password) => {
  const database = await initDB();
  try {
    await database.runAsync(
      `INSERT OR REPLACE INTO user_profile (user_id, employee_name, department, joining_date, date_of_birth, designation, profile_pic, emp_pkey, password, email, phone) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [user.user_id, user.employee_name, user.department, (user.joining_date || ''), (user.date_of_birth || ''), (user.designation || ''), (user.profile_pic || ''), (user.emp_pkey || ''), password, (user.email || ''), (user.phone || '')]
    );
  } catch (e) {
    console.error('[LocalDB] saveUserLocally failed:', e);
    throw e;
  }
};

export const updateUserProfileLocal = async (userId, data) => {
  const database = await initDB();
  try {
    await database.runAsync(
      `UPDATE user_profile SET employee_name = ?, department = ?, designation = ?, email = ?, phone = ?, profile_pic = ?, date_of_birth = ?, joining_date = ?, emp_company_id = COALESCE(?, emp_company_id) WHERE user_id = ?`,
      [data.employee_name || '', data.department || '', data.designation || '', data.email || '', data.phone || '', data.profile_pic || '', data.date_of_birth || '', data.joining_date || '', data.emp_company_id ?? null, userId]
    );
  } catch (e) {
    console.error('[LocalDB] updateUserProfileLocal failed:', e);
    throw e;
  }
};

export const getLocalUser = async (user_id, password) => {
  const database = await initDB();
  if (password) {
    return await database.getFirstAsync(`SELECT * FROM user_profile WHERE user_id = ? AND password = ?`, [user_id, password]);
  } else {
    return await database.getFirstAsync(`SELECT * FROM user_profile WHERE user_id = ?`, [user_id]);
  }
};

export const clearUserSession = async () => {
  const database = await initDB();
  await database.runAsync(`DELETE FROM user_profile`);
  // The Terms & Privacy version agreed on this phone: the next sign-in asks the server again
  await clearTermsAcceptance();
  // edited by Bindhu 18-12-2026: "the server held this phone's device ID" (services/EmployeeSync.js) starts again
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith('device_bound_'));
    if (keys.length) await AsyncStorage.multiRemove(keys);
  } catch (_) {}
};

export const getLoggedUser = async () => {
  const database = await initDB();
  try {
    return await database.getFirstAsync(`SELECT * FROM user_profile LIMIT 1`);
  } catch (e) {
    return null;
  }
};

// ─── History & Other Methods ──────────────────────────────────────────────────
export const getRawPunchesForMonth = async (userId, monthStr) => {
  const database = await initDB();
  return await database.getAllAsync(
    `SELECT * FROM attendance WHERE user_id = ? AND punch_time LIKE ? ORDER BY punch_time DESC`,
    [userId, `${monthStr}%`]
  );
};

// Punches in [fromIso, toIso] in true tap order (rowid) — shift reminders and the punch button
export const getPunchesBetween = async (userId, fromIso, toIso) => {
  const database = await initDB();
  return await database.getAllAsync(
    `SELECT id, type, punch_time, address, sync_status FROM attendance WHERE user_id = ? AND punch_time >= ? AND punch_time <= ? ORDER BY rowid ASC`,
    [userId, fromIso, toIso]
  );
};

export const getTodayLocalHistory = async (userId) => {
  const database = await initDB();
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  // Ordered by rowid (true insertion order) — see getLastPunchType for why
  // punch_time DESC isn't safe as an ordering key across offline/online punches.
  return await database.getAllAsync(
    `SELECT * FROM attendance WHERE user_id = ? AND punch_time >= ? ORDER BY rowid DESC`,
    [userId, todayStart.toISOString()]
  );
};

export const saveVisitLocal = async ({ userId, clientName, contactNumber = '', contactPerson = '', purpose = '', location = '', lat = 0, lng = 0 }) => {
  const database = await initDB();
  const id = `visit_${Date.now()}`;
  await database.runAsync(
    `INSERT INTO client_visits (id, user_id, client_name, contact_number, contact_person, purpose, location, latitude, longitude, status, sync_status, created_at) 
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'SCHEDULED', 'PENDING', ?)`,
    [id, userId, clientName, contactNumber, contactPerson, purpose, location, lat, lng, new Date().toISOString()]
  );
  return id;
};

export const updateVisitStatus = async (id, status, details = {}) => {
  const database = await initDB();
  let query = `UPDATE client_visits SET status = ?, sync_status = 'PENDING'`;
  let params = [status];
  // *Offline: was there no internet when the step was tapped? Kept so the Online/Offline tag
  // stays right after the address is looked up later (1 = offline, 0 = online, unset = unknown)
  const flag = (v) => (v === undefined || v === null ? null : (v ? 1 : 0));
  if (details.startTime) {
    query += `, start_time = ?, latitude = ?, longitude = ?, start_offline = ?`;
    params.push(details.startTime, details.lat || 0, details.lng || 0, flag(details.startOffline));
  }
  if (details.stepInTime) {
    query += `, step_in_time = ?, step_in_lat = ?, step_in_lng = ?, step_in_address = ?, step_in_offline = ?`;
    params.push(details.stepInTime, details.lat || 0, details.lng || 0, details.address || '', flag(details.offline));
  }
  if (details.endTime) {
    query += `, end_time = ?, end_lat = ?, end_lng = ?, end_address = ?, end_offline = ?`;
    params.push(details.endTime, details.lat || 0, details.lng || 0, details.address || '', flag(details.offline));
  }
  if (details.clientName !== undefined) {
    query += `, client_name = ?`;
    params.push(details.clientName);
  }
  if (details.contactNumber !== undefined) {
    query += `, contact_number = ?`;
    params.push(details.contactNumber);
  }
  if (details.contactPerson !== undefined) {
    query += `, contact_person = ?`;
    params.push(details.contactPerson);
  }
  if (details.purpose !== undefined) {
    query += `, purpose = ?`;
    params.push(details.purpose);
  }
  query += ` WHERE id = ?`;
  params.push(id);
  await database.runAsync(query, params);
};

export const getTodayVisits = async (userId) => {
  const database = await initDB();
  return await database.getAllAsync(`SELECT * FROM client_visits WHERE user_id = ? ORDER BY id DESC`, [userId]);
};

// The date (YYYY-MM-DD, the phone's own time zone) a visit is listed under: the day it STARTED, as the server lists it.
// start_time / created_at are stored in UTC, so their first 10 characters can't be used: a visit started before 05:30
// in India would land on the day before.
export const visitStartDate = (v) => {
  const d = new Date(v?.start_time || v?.created_at || '');
  if (isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export const getVisitsByDate = async (userId, dateStr) => {
  const database = await initDB();
  // A day either side in UTC, then the exact start date in the phone's time zone
  const rows = await database.getAllAsync(
    `SELECT * FROM client_visits WHERE user_id = ?
       AND date(COALESCE(NULLIF(start_time, ''), created_at)) BETWEEN date(?, '-1 day') AND date(?, '+1 day')
     ORDER BY id DESC`,
    [userId, dateStr, dateStr]
  );
  return rows.filter((v) => visitStartDate(v) === dateStr);
};

// A visit that's been started (and maybe stepped in) but not yet stepped out
// stays "live" until completed — not filtered by date, since it may have
// been started on an earlier day and still needs to be finished today.
export const getLiveVisits = async (userId) => {
  const database = await initDB();
  return await database.getAllAsync(
    `SELECT * FROM client_visits WHERE user_id = ? AND status IN ('REACHED', 'step_in') ORDER BY id DESC`,
    [userId]
  );
};

export const saveLeaveLocal = async (leave) => {
  const database = await initDB();
  const id = `leave_${Date.now()}`;
  await database.runAsync(
    `INSERT INTO leaves (id, user_id, leave_type, from_date, to_date, from_half, to_half, reason, status, authorized_by, approved_by, contact_no, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?)`,
    [id, leave.userId, leave.leaveType, leave.fromDate, leave.toDate, leave.fromHalf, leave.toHalf, leave.reason, leave.authorizedBy, leave.approvedBy, leave.contactNo, new Date().toISOString()]
  );
  return id;
};

export const getLeavesLocal = async (userId) => {
  const database = await initDB();
  return await database.getAllAsync(`SELECT * FROM leaves WHERE user_id = ? ORDER BY created_at DESC`, [userId]);
};

export const saveRegLocal = async (reg) => {
  const database = await initDB();
  const id = `reg_${Date.now()}`;
  await database.runAsync(
    `INSERT INTO attendance_reg (id, user_id, punch_date, actual_time, expected_time, type, reason, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)`,
    [id, reg.userId, reg.punchDate, reg.actual_time, reg.expected_time, reg.type, reg.reason, new Date().toISOString()]
  );
  return id;
};

export const getRegsLocal = async (userId) => {
  const database = await initDB();
  return await database.getAllAsync(`SELECT * FROM attendance_reg WHERE user_id = ? ORDER BY created_at DESC`, [userId]);
};

// ─── Notifications ────────────────────────────────────────────────────────────

// notif.at: when it arrived (ms), when known; else now — edited by Bindhu 31-12-2026
export const saveNotificationLocal = async (notif) => {
  const database = await initDB();
  const id = `notif_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  await database.runAsync(
    `INSERT INTO notifications (id, user_id, title, message, type, is_read, sync_status, created_at)
     VALUES (?, ?, ?, ?, ?, 0, 'SYNCED', ?)`,
    [id, notif.userId, notif.title, notif.message, notif.type, new Date(notif.at || Date.now()).toISOString()]
  );
  return id;
};

// Once per ref (type) and person, however many places save it at the same moment — added by Bindhu 31-12-2026
export const saveNotificationOnce = async (notif) => {
  const database = await initDB();
  const id = `notif_${Date.now()}_${Math.floor(Math.random() * 1000000)}`;
  await database.runAsync(
    `INSERT INTO notifications (id, user_id, title, message, type, is_read, sync_status, created_at)
     SELECT ?, ?, ?, ?, ?, 0, 'SYNCED', ?
      WHERE NOT EXISTS (SELECT 1 FROM notifications WHERE type = ? AND user_id = ?)`,
    [id, notif.userId, notif.title, notif.message, notif.type, new Date(notif.at || Date.now()).toISOString(), notif.type, notif.userId]
  );
};

export const getNotificationsLocal = async (userId) => {
  const database = await initDB();
  return await database.getAllAsync(`SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC`, [userId]);
};

export const markNotificationsAsReadLocal = async (userId, id = null) => {
  const database = await initDB();
  if (id) {
    await database.runAsync(`UPDATE notifications SET is_read = 1 WHERE id = ?`, [id]);
  } else {
    await database.runAsync(`UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0`, [userId]);
  }
};

// ─── Punch Config ─────────────────────────────────────────────────────────────

export const savePunchConfig = async (userId, configData) => {
  const database = await initDB();
  await database.runAsync(
    `INSERT OR REPLACE INTO punch_config (user_id, config, updated_at) VALUES (?, ?, ?)`,
    [userId, JSON.stringify(configData), new Date().toISOString()]
  );
};

// Returns { data, fetchedAt } — fetchedAt (ms) is when the config was last saved
// from the server, so callers can decide whether it is still fresh.
export const getPunchConfig = async (userId) => {
  const database = await initDB();
  const row = await database.getFirstAsync(`SELECT config, updated_at FROM punch_config WHERE user_id = ?`, [userId]);
  if (!row) return null;
  try {
    const fetchedAt = Date.parse(row.updated_at);
    return { data: JSON.parse(row.config), fetchedAt: isFinite(fetchedAt) ? fetchedAt : 0 };
  } catch (_) { return null; }
};

