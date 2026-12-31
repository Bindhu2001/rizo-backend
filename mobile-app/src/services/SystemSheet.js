// The phone's own screens opened over the app: Files, Photos, Camera, Share (added by Bindhu 31-12-2026).
// The app can't close them. On an iPhone nothing else can open over the page while one is up, so after a sign-out
// (device reset) the sign-in page's message waits until it is closed (components/AppModal.js allowPopups).

const up = new Set();
const waiting = new Set();
const check = () => { if (!up.size) { [...waiting].forEach((go) => go()); waiting.clear(); } };

/** Wrap the call that opens one: await duringSheet(Sharing.shareAsync(...)). Same result, same errors. */
export const duringSheet = (promise) => {
  const me = {};
  up.add(me);
  const done = () => { up.delete(me); check(); };
  promise.then(done, done);
  return promise;
};

/** Resolves when none is open */
export const sheetsClosed = () => (up.size ? new Promise((go) => { waiting.add(go); }) : Promise.resolve());

/** The app itself was touched (App.js): none is over it any more, even if the phone never said so */
export const onAppTouched = () => { if (up.size) { up.clear(); check(); } };
