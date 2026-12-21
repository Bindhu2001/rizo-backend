import { useRef, useState } from 'react';

// added by Bindhu 21-12-2026: a page's list stays on screen while the same list is loaded again (pull to refresh, back
// on the page, after Approve / Cancel). Before, it was taken away for the big spinner each time and came back a moment
// later: a flicker (user 2026-12-21). The spinner is for a list that isn't on screen yet: the first open, another month.
//
//   const load = kept.start(month);        // what is asked for: a month, a filter, or 'all'
//   setLoading(load.isNew);                // false = the list on screen is this one: keep it
//   ... const data = await ...
//   if (!load.latest()) return;            // a newer load was started meanwhile (another month): this answer is dropped
//   setList(data); load.loaded();
//   ... catch: if (load.latest() && load.isNew) { setList([]); load.failed(); }
//   ... finally: if (load.latest()) setLoading(false);
export const createKeptList = () => {
  let onScreen; // the key of the list on screen
  let turn = 0;
  return {
    start: (key) => {
      turn += 1;
      const mine = turn;
      return {
        isNew: onScreen !== key,
        latest: () => mine === turn,
        loaded: () => { onScreen = key; },
        failed: () => { onScreen = undefined; },
      };
    },
  };
};

/** One per list on the page; the same one for as long as the page is open */
export const useKeptList = () => {
  const ref = useRef(null);
  if (!ref.current) ref.current = createKeptList();
  return ref.current;
};

/** [pulling, onRefresh]: the pull-down spinner of a list whose page has no refresh state of its own */
export const usePull = () => {
  const [pulling, setPulling] = useState(false);
  const pull = async (load) => {
    setPulling(true);
    try { await load(); } finally { setPulling(false); }
  };
  return [pulling, pull];
};
