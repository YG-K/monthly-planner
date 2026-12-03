// Firebase 연결: 로그인(이메일·비밀번호)과 인터넷 저장소(Firestore).
// 설정(firebase-config.js)이 없거나 파일로 열면 이 기기에만 저장한다.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signOut, sendPasswordResetEmail,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, onSnapshot, writeBatch,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';

const setStatus = s => {
  window.SyncState = Object.assign({}, window.SyncState, s);
  window.dispatchEvent(new CustomEvent('sync-status'));
};

const cfg = window.FIREBASE_CONFIG;
if (!cfg || !cfg.apiKey) {
  setStatus({ state: 'nocfg' });
} else {
  const app = initializeApp(cfg);
  const auth = getAuth(app);
  // 인터넷이 끊겨도 읽고 쓸 수 있게 기기 안에 사본을 둔다.
  const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });

  const backend = {
    listen(uid, coll, cb) {
      return onSnapshot(collection(db, 'users', uid, coll), { includeMetadataChanges: true },
        snap => cb(snap.docs.map(d => d.data()), { fromCache: snap.metadata.fromCache }),
        err => setStatus({ state: 'error', message: err.message }));
    },
    async write(uid, ops) {
      for (let i = 0; i < ops.length; i += 400) { // 한 번에 500개까지라서 나눠 올린다
        const b = writeBatch(db);
        ops.slice(i, i + 400).forEach(o => {
          const ref = doc(db, 'users', uid, o.coll, o.id);
          if (o.type === 'set') b.set(ref, o.data); else b.delete(ref);
        });
        await b.commit();
      }
    },
  };

  // Store 는 store.js 가 만든 전역 이름(window 속성은 아님)
  const core = window.createSync(Store, backend, { onStatus: s => setStatus(s) });

  onAuthStateChanged(auth, user => {
    if (user) { setStatus({ signedIn: true, email: user.email }); core.start(user.uid); }
    else { core.stop(); setStatus({ signedIn: false, email: '', state: 'signedOut' }); }
  });

  window.Sync = {
    login: (e, p) => signInWithEmailAndPassword(auth, e, p),
    signup: (e, p) => createUserWithEmailAndPassword(auth, e, p),
    logout: () => signOut(auth),
    reset: e => sendPasswordResetEmail(auth, e),
  };
  setStatus({ state: 'ready' });
}
