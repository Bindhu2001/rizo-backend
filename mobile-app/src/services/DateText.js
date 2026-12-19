// edited by Bindhu 19-12-2026: dates the server sends as yyyy-mm-dd are shown as dd-mm-yyyy (user 2026-12-19:
// Profile showed 1995-06-14; dd-mm-yyyy is easier to read). Only for showing: never for values sent back.

/**
 * '2026-11-25' / '2026-11-25 10:20:00' → '25-11-2026'. An empty / '0000-00-00' date → ''. Anything that isn't a
 * yyyy-mm-dd date (already dd-mm-yyyy, text) is shown as it is.
 */
export const dmy = (v) => {
  const s = String(v ?? '').trim();
  if (!s || s.startsWith('0000')) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|[ T])/.exec(s);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : s;
};
