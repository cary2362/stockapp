// 資料層：雲端模式用 Firestore（內建離線快取，離線新增會在連線後自動上傳），
// 未設定 Firebase 時用 localStorage 的本機模式。
import { firebaseConfig } from './config.js';

export const COLLS = ['trades', 'settings'];
const LS_KEY = 'stockapp:local:v1';
const FB_VERSION = '10.14.1';

export const data = Object.fromEntries(COLLS.map(c => [c, new Map()]));
export const status = {
  mode: firebaseConfig ? 'cloud' : 'local',
  ready: false,
  pending: false,
  fromCache: false,
  online: navigator.onLine,
  user: null,
};

const listeners = new Set();
let fb = null;
let uid = null;
let unsubs = [];
let errorHandler = (e) => console.error(e);

export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const onError = (fn) => { errorHandler = fn; };
const emit = () => listeners.forEach(fn => fn());

export const all = (c) => [...data[c].values()];
export const get = (c, id) => data[c].get(id);
export const newId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const nowIso = () => new Date().toISOString();

addEventListener('online', () => { status.online = true; emit(); });
addEventListener('offline', () => { status.online = false; emit(); });

// ---------- 本機模式 ----------
function loadLocal() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    COLLS.forEach(c => (raw[c] || []).forEach(o => data[c].set(o.id, o)));
  } catch (e) { errorHandler(e); }
}
function saveLocal() {
  const out = {};
  COLLS.forEach(c => { out[c] = all(c); });
  localStorage.setItem(LS_KEY, JSON.stringify(out));
}

// ---------- 啟動 ----------
export async function init(onAuth) {
  if (!firebaseConfig) {
    loadLocal();
    status.ready = true;
    status.user = { displayName: '本機模式', local: true };
    onAuth(status.user);
    emit();
    return;
  }
  const base = `https://www.gstatic.com/firebasejs/${FB_VERSION}/`;
  const [appMod, authMod, fs] = await Promise.all([
    import(base + 'firebase-app.js'),
    import(base + 'firebase-auth.js'),
    import(base + 'firebase-firestore.js'),
  ]);
  const app = appMod.initializeApp(firebaseConfig);
  const db = fs.initializeFirestore(app, {
    localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }),
  });
  const auth = authMod.getAuth(app);
  fb = { fs, authMod, db, auth };
  authMod.getRedirectResult(auth).catch(errorHandler);
  authMod.onAuthStateChanged(auth, (user) => {
    unsubs.forEach(u => u());
    unsubs = [];
    COLLS.forEach(c => data[c].clear());
    status.user = user;
    status.ready = !user;
    uid = user ? user.uid : null;
    if (user) listen();
    onAuth(user);
    emit();
  });
}

function listen() {
  const pend = {};
  const got = new Set();
  unsubs = COLLS.map(c => fb.fs.onSnapshot(
    fb.fs.collection(fb.db, 'users', uid, c),
    { includeMetadataChanges: true },
    (snap) => {
      const m = data[c];
      m.clear();
      snap.forEach(d => m.set(d.id, { ...d.data(), id: d.id }));
      pend[c] = snap.metadata.hasPendingWrites;
      status.pending = Object.values(pend).some(Boolean);
      status.fromCache = snap.metadata.fromCache;
      got.add(c);
      if (got.size === COLLS.length) status.ready = true;
      emit();
    },
    errorHandler,
  ));
}

export async function signIn() {
  const { authMod, auth } = fb;
  const provider = new authMod.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    await authMod.signInWithPopup(auth, provider);
  } catch (e) {
    if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') {
      await authMod.signInWithRedirect(auth, provider);
    } else if (e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') {
      throw e;
    }
  }
}
export const signOut = () => fb && fb.authMod.signOut(fb.auth);

// ---------- 寫入 ----------
const clean = (o) => {
  const r = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined && k !== 'id') r[k] = v;
  return r;
};
const stamp = (c, obj) => {
  const o = { ...obj, updatedAt: nowIso() };
  if (!o.createdAt) o.createdAt = o.updatedAt;
  if (!o.id) o.id = newId(c[0]);
  return o;
};
const docRef = (c, id) => fb.fs.doc(fb.db, 'users', uid, c, id);

export function put(c, obj) {
  const o = stamp(c, obj);
  if (!fb) { data[c].set(o.id, o); saveLocal(); emit(); return o; }
  // 不 await：離線時 promise 要等到連線才完成，但本機快取會立刻更新畫面
  fb.fs.setDoc(docRef(c, o.id), clean(o)).catch(errorHandler);
  return o;
}

export function remove(c, id) {
  if (!fb) { data[c].delete(id); saveLocal(); emit(); return; }
  fb.fs.deleteDoc(docRef(c, id)).catch(errorHandler);
}

// ops: [{ type: 'put'|'del', c, obj|id, keepTime }]
export function bulk(ops) {
  if (!fb) {
    ops.forEach(op => {
      if (op.type === 'del') data[op.c].delete(op.id);
      else { const o = op.keepTime ? op.obj : stamp(op.c, op.obj); data[op.c].set(o.id, o); }
    });
    saveLocal(); emit(); return;
  }
  for (let i = 0; i < ops.length; i += 400) {
    const batch = fb.fs.writeBatch(fb.db);
    ops.slice(i, i + 400).forEach(op => {
      if (op.type === 'del') batch.delete(docRef(op.c, op.id));
      else { const o = op.keepTime ? op.obj : stamp(op.c, op.obj); batch.set(docRef(op.c, o.id), clean(o)); }
    });
    batch.commit().catch(errorHandler);
  }
}
