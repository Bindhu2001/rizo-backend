import React, { createContext, useContext, useEffect, useState } from 'react';
import { Keyboard, Modal, Platform } from 'react-native';
import { sheetsClosed } from '../services/SystemSheet';

// React Native's Modal, which the app's sign-out can close (added by Bindhu 31-12-2026). Import it in place of
// react-native's: import Modal from '../components/AppModal'.
//
// Why: an iPhone can't close one Modal and open another at the same moment. A device reset while a form was open
// (New Loan / New Advance) removed the form's page and opened the sign-in page's "Signed out" message together, and
// nothing on the sign-in page could be tapped (user 2026-12-31). Now services/SignOut.js:
//   1. closePopups()  - the keyboard and every open popup close first, one inside another from the innermost out
//   2. opens the sign-in page
//   3. allowPopups()  - only now a popup may open again: the sign-in page's message waits until then by itself

const CLOSE_MS = 400; // an iPhone's own closing animation
const NONE = Infinity;

let closedFrom = NONE; // popups this deep or deeper are closed (0 = all)
const open = new Set(); // { depth } of each popup on screen
const listeners = new Set();
const setClosedFrom = (depth) => { closedFrom = depth; listeners.forEach((l) => l(depth)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Closes the keyboard and every popup; resolves when they are gone. None opens until allowPopups(). */
export const closePopups = async () => {
  Keyboard.dismiss();
  const deepest = Math.max(-1, ...[...open].map((p) => p.depth));
  if (Platform.OS === 'ios') {
    for (let depth = deepest; depth >= 0; depth--) {
      setClosedFrom(depth);
      await wait(CLOSE_MS);
    }
  }
  setClosedFrom(0);
};

/** Popups may open again, once the phone's own Files / Photos / Camera / Share screen is closed too */
export const allowPopups = () => sheetsClosed().then(() => setClosedFrom(NONE));

const Depth = createContext(0); // how many popups this one is inside
export const useInPopup = () => useContext(Depth) > 0;

const AppModal = ({ visible = true, children, ...rest }) => {
  const depth = useContext(Depth);
  const [from, setFrom] = useState(closedFrom);
  useEffect(() => {
    listeners.add(setFrom);
    setFrom(closedFrom);
    return () => { listeners.delete(setFrom); };
  }, []);
  const shown = !!visible && depth < from;
  useEffect(() => {
    if (!shown) return undefined;
    const me = { depth };
    open.add(me);
    return () => { open.delete(me); };
  }, [shown, depth]);
  return (
    <Modal {...rest} visible={shown}>
      <Depth.Provider value={depth + 1}>{children}</Depth.Provider>
    </Modal>
  );
};

export default AppModal;
