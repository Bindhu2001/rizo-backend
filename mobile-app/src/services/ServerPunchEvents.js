// edited by Bindhu 15-12-2026
// "The server has a new punch" (a web or biometric punch: the website's silent PUNCH_SYNC / SCHEDULE_SYNC push,
// services/NotificationManager.js onPunchSync). Home listens and asks the server again, so its Check In / Check Out
// button follows a punch made somewhere else while the app is open.

const listeners = new Set();

/** Tell whoever listens (Home) that the server's punches changed */
export const emitServerPunch = () => {
  listeners.forEach((l) => { try { l(); } catch (_) {} });
};

/** Listen; returns the function that stops listening */
export const onServerPunch = (listener) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
