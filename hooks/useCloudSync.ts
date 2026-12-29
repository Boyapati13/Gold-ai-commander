import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  toSafeFirestoreId,
} from '../services/firebase';
import { JournalTrade, PersonalAccountSettings, SignalAlertEntry } from '../types';

export const DEFAULT_PERSONAL_SETTINGS: PersonalAccountSettings = {
  preferredSymbol: 'MGC',
  accountBalanceUsd: 10000,
  riskPerTradePct: 1.0,
  maxContracts: 3,
  dailyMaxLossUsd: 500,
  totalReserveUsd: 150,
  alertsEnabled: true,
  newsAlertsEnabled: true,
  minDispatchScore: 60,
  soundPreset: 'aurum-chime',
  propFirmMode: true,
};

const STORAGE_KEYS = {
  trades: 'aurum_gold_trades_v1',
  alerts: 'aurum_gold_signal_alerts_v1',
  settings: 'aurum_personal_nt_settings_v1',
};

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage<T>(key: string, value: T) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

function sanitizeSettings(
  uid: string,
  s: PersonalAccountSettings
): Record<string, unknown> {
  return {
    uid,
    preferredSymbol: s.preferredSymbol === 'GC' ? 'GC' : 'MGC',
    accountBalanceUsd: Math.min(100_000_000, Math.max(100, Number(s.accountBalanceUsd) || 10000)),
    riskPerTradePct: Math.min(10, Math.max(0.1, Number(s.riskPerTradePct) || 1.0)),
    maxContracts: Math.min(100, Math.max(1, Math.round(Number(s.maxContracts) || 3))),
    dailyMaxLossUsd: Math.min(10_000_000, Math.max(0, Number(s.dailyMaxLossUsd) || 0)),
    totalReserveUsd: Math.min(10_000_000, Math.max(0, Number(s.totalReserveUsd) || 0)),
    alertsEnabled: Boolean(s.alertsEnabled),
    newsAlertsEnabled: Boolean(s.newsAlertsEnabled),
    minDispatchScore: Math.min(95, Math.max(20, Math.round(Number(s.minDispatchScore) || 70))),
    soundPreset: String(s.soundPreset || 'aurum-chime').slice(0, 40),
    propFirmMode: typeof s.propFirmMode === 'boolean' ? s.propFirmMode : true,
    updatedAt: serverTimestamp(),
  };
}

function sanitizeTradePayload(
  uid: string,
  trade: JournalTrade,
  safeId: string,
  includeCreatedAt: boolean
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    uid,
    id: safeId,
    date: String(trade.date || new Date().toISOString().slice(0, 10)).slice(0, 32),
    asset: 'XAUUSD',
    direction: trade.direction === 'SHORT' ? 'SHORT' : 'LONG',
    strategy: String(trade.strategy || 'Discretionary').slice(0, 160),
    entryPrice: Math.max(0.01, Number(trade.entryPrice) || 1),
    stopLoss: Math.max(0.01, Number(trade.stopLoss) || 1),
    takeProfit: Math.max(0.01, Number(trade.takeProfit) || 1),
    positionSize: Math.max(0.001, Number(trade.positionSize) || 0.001),
    sizeUnit: trade.sizeUnit === 'contracts' ? 'contracts' : 'lots',
    instrument:
      trade.instrument === 'MGC' || trade.instrument === 'GC' ? trade.instrument : 'XAUUSD',
    fees: Math.max(0, Number(trade.fees) || 0),
    riskAmount: Math.max(0, Number(trade.riskAmount) || 0),
    status:
      trade.status === 'WIN' || trade.status === 'LOSS' || trade.status === 'BREAKEVEN'
        ? trade.status
        : 'OPEN',
    session: String(trade.session || 'NY Session').slice(0, 80),
    notes: String(trade.notes || '').slice(0, 1000),
    updatedAt: serverTimestamp(),
  };
  if (trade.sizeUnit==='lots' && typeof trade.contractSizeOz==='number' && trade.contractSizeOz>0 && trade.contractSizeOz<=10000 && trade.contractSizeOz!==100) payload.contractSizeOz=trade.contractSizeOz;
  if (typeof trade.exitPrice === 'number' && trade.exitPrice > 0) {
    payload.exitPrice = trade.exitPrice;
  }
  if (typeof trade.pnl === 'number' && Number.isFinite(trade.pnl)) {
    payload.pnl = trade.pnl;
  }
  if (typeof trade.rMultiple === 'number' && Number.isFinite(trade.rMultiple)) {
    payload.rMultiple = trade.rMultiple;
  }
  if (includeCreatedAt) {
    payload.createdAt = serverTimestamp();
  }
  return payload;
}

export interface CloudSyncState {
  authReady: boolean;
  user: User | null;
  syncActive: boolean;
  syncError: string | null;
  signingIn: boolean;
  trades: JournalTrade[];
  alertLog: SignalAlertEntry[];
  settings: PersonalAccountSettings;
  signInWithGoogle: () => Promise<void>;
  signOutCloud: () => Promise<void>;
  addTrade: (trade: JournalTrade) => Promise<void>;
  updateTrade: (id: string, patch: Partial<JournalTrade>) => Promise<void>;
  deleteTrade: (id: string) => Promise<void>;
  recordAlert: (entry: SignalAlertEntry) => Promise<void>;
  clearAlertLog: () => Promise<void>;
  updateSettings: (patch: Partial<PersonalAccountSettings>) => void;
}

export function useCloudSync(): CloudSyncState {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [trades, setTrades] = useState<JournalTrade[]>(() =>
    readStorage<JournalTrade[]>(STORAGE_KEYS.trades, [])
  );
  const [alertLog, setAlertLog] = useState<SignalAlertEntry[]>(() =>
    readStorage<SignalAlertEntry[]>(STORAGE_KEYS.alerts, [])
  );
  const [settings, setSettings] = useState<PersonalAccountSettings>(() => ({
    ...DEFAULT_PERSONAL_SETTINGS,
    ...readStorage<Partial<PersonalAccountSettings>>(STORAGE_KEYS.settings, {}),
  }));

  const migratedUidRef = useRef<string | null>(null);
  const settingsDebounceRef = useRef<number | null>(null);
  const lastSavedSettingsJsonRef = useRef<string>('');

  // Persist locally as offline fallback
  useEffect(() => {
    writeStorage(STORAGE_KEYS.trades, trades);
  }, [trades]);

  useEffect(() => {
    writeStorage(STORAGE_KEYS.alerts, alertLog.slice(0, 50));
  }, [alertLog]);

  useEffect(() => {
    writeStorage(STORAGE_KEYS.settings, settings);
  }, [settings]);

  // Track Firebase Auth readiness
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        migratedUidRef.current = null;
      }
    });
    return unsub;
  }, []);

  // Initialize profile + isolated PII + attach bounded onSnapshot listeners strictly when verified
  useEffect(() => {
    const uid = user?.uid;
    if (!authReady || !uid || !user?.emailVerified) return;

    let cancelled = false;
    const ensureProfileAndMigrate = async () => {
      const profilePath = `users/${uid}`;
      const accountPath = `users/${uid}/private/account`;
      try {
        const profileRef = doc(db, 'users', uid);
        const existingProfile = await getDoc(profileRef);
        if (!existingProfile.exists()) {
          await setDoc(profileRef, {
            uid,
            displayName: String(user.displayName || 'Gold Trader').slice(0, 120),
            photoUrl: String(user.photoURL || '').slice(0, 512),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          await updateDoc(profileRef, {
            displayName: String(user.displayName || 'Gold Trader').slice(0, 120),
            photoUrl: String(user.photoURL || '').slice(0, 512),
            updatedAt: serverTimestamp(),
          });
        }

        if (user.email) {
          const accountRef = doc(db, 'users', uid, 'private', 'account');
          await setDoc(accountRef, {
            uid,
            email: String(user.email).slice(0, 254),
            updatedAt: serverTimestamp(),
          });
        }

        // One-time migration of existing local trades to Firestore if missing
        if (migratedUidRef.current !== uid) {
          migratedUidRef.current = uid;
          const localTrades = readStorage<JournalTrade[]>(STORAGE_KEYS.trades, []).slice(0, 25);
          for (const t of localTrades) {
            const safeId = toSafeFirestoreId(t.id);
            const tRef = doc(db, 'users', uid, 'trades', safeId);
            const snap = await getDoc(tRef);
            if (!snap.exists()) {
              await setDoc(tRef, sanitizeTradePayload(uid, t, safeId, true));
            }
          }
        }
      } catch (error) {
        if (!cancelled) {
          setSyncError('Cloud sync initialization failed.');
          handleFirestoreError(error, OperationType.WRITE, `${profilePath} / ${accountPath}`);
        }
      }
    };
    void ensureProfileAndMigrate();

    const settingsPath = `users/${uid}/private/settings`;
    const unsubSettings = onSnapshot(
      doc(db, 'users', uid, 'private', 'settings'),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data() as Partial<PersonalAccountSettings>;
          const merged: PersonalAccountSettings = {
            ...DEFAULT_PERSONAL_SETTINGS,
            preferredSymbol: d.preferredSymbol === 'GC' ? 'GC' : 'MGC',
            accountBalanceUsd: Number(d.accountBalanceUsd) || DEFAULT_PERSONAL_SETTINGS.accountBalanceUsd,
            riskPerTradePct: Number(d.riskPerTradePct) || DEFAULT_PERSONAL_SETTINGS.riskPerTradePct,
            maxContracts: Number(d.maxContracts) || DEFAULT_PERSONAL_SETTINGS.maxContracts,
            dailyMaxLossUsd: Number(d.dailyMaxLossUsd ?? DEFAULT_PERSONAL_SETTINGS.dailyMaxLossUsd),
            totalReserveUsd: Number(d.totalReserveUsd ?? DEFAULT_PERSONAL_SETTINGS.totalReserveUsd),
            alertsEnabled: typeof d.alertsEnabled === 'boolean' ? d.alertsEnabled : true,
            newsAlertsEnabled: typeof d.newsAlertsEnabled === 'boolean' ? d.newsAlertsEnabled : true,
            minDispatchScore: Number(d.minDispatchScore) || 70,
            soundPreset: String(d.soundPreset || 'aurum-chime'),
            propFirmMode: typeof d.propFirmMode === 'boolean' ? d.propFirmMode : true,
          };
          lastSavedSettingsJsonRef.current = JSON.stringify(merged);
          setSettings(merged);
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, settingsPath);
      }
    );

    const tradesPath = `users/${uid}/trades`;
    const tradesQuery = query(
      collection(db, 'users', uid, 'trades'),
      where('uid', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const unsubTrades = onSnapshot(
      tradesQuery,
      (snapshot) => {
        const nextTrades: JournalTrade[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            date: String(data.date || ''),
            asset: 'XAUUSD',
            direction: data.direction === 'SHORT' ? 'SHORT' : 'LONG',
            strategy: String(data.strategy || ''),
            entryPrice: Number(data.entryPrice) || 0,
            stopLoss: Number(data.stopLoss) || 0,
            takeProfit: Number(data.takeProfit) || 0,
            exitPrice: typeof data.exitPrice === 'number' ? data.exitPrice : undefined,
            positionSize: Number(data.positionSize) || 0,
            contractSizeOz: typeof data.contractSizeOz==='number'?data.contractSizeOz:undefined,
            sizeUnit: data.sizeUnit === 'contracts' ? 'contracts' : 'lots',
            instrument:
              data.instrument === 'MGC' || data.instrument === 'GC' ? data.instrument : 'XAUUSD',
            fees: Number(data.fees) || 0,
            riskAmount: Number(data.riskAmount) || 0,
            pnl: typeof data.pnl === 'number' ? data.pnl : undefined,
            rMultiple: typeof data.rMultiple === 'number' ? data.rMultiple : undefined,
            status:
              data.status === 'WIN' || data.status === 'LOSS' || data.status === 'BREAKEVEN'
                ? data.status
                : 'OPEN',
            session: String(data.session || ''),
            notes: String(data.notes || ''),
          };
        });
        setTrades(nextTrades);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, tradesPath);
      }
    );

    const alertsPath = `users/${uid}/alerts`;
    const alertsQuery = query(
      collection(db, 'users', uid, 'alerts'),
      where('uid', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    const unsubAlerts = onSnapshot(
      alertsQuery,
      (snapshot) => {
        const nextAlerts: SignalAlertEntry[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            timestamp: String(data.timestamp || ''),
            asset: 'XAUUSD',
            interval: String(data.interval || '15m'),
            verdict: data.verdict || 'NEUTRAL',
            score: Number(data.score) || 0,
            price: Number(data.price) || 0,
            strategy: String(data.strategy || ''),
            stopLoss: Number(data.stopLoss) || 0,
            tp2: Number(data.tp2) || 0,
            confirmed: Boolean(data.confirmed),
            candleCloseAt: data.candleCloseAt ? String(data.candleCloseAt) : undefined,
            dispatchScore: typeof data.dispatchScore === 'number' ? data.dispatchScore : undefined,
          };
        });
        setAlertLog(nextAlerts);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, alertsPath);
      }
    );

    return () => {
      cancelled = true;
      unsubSettings();
      unsubTrades();
      unsubAlerts();
    };
  }, [authReady, user]);

  const signInWithGoogle = useCallback(async () => {
    setSyncError(null);
    if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
      setSyncError('Google Sign-In requires the hosted https:// web or installed PWA view.');
      return;
    }
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Unable to sign in with Google.';
      setSyncError(msg);
    } finally {
      setSigningIn(false);
    }
  }, []);

  const signOutCloud = useCallback(async () => {
    setSyncError(null);
    await signOut(auth);
  }, []);

  const syncActive = Boolean(authReady && user?.uid && user?.emailVerified);

  const addTrade = useCallback(
    async (trade: JournalTrade) => {
      const safeId = toSafeFirestoreId(trade.id);
      const normalized = { ...trade, id: safeId };
      setTrades((prev) => [normalized, ...prev]);

      if (!syncActive || !user?.uid) return;
      const path = `users/${user.uid}/trades/${safeId}`;
      try {
        await setDoc(
          doc(db, 'users', user.uid, 'trades', safeId),
          sanitizeTradePayload(user.uid, normalized, safeId, true)
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [syncActive, user]
  );

  const updateTrade = useCallback(
    async (id: string, patch: Partial<JournalTrade>) => {
      const safeId = toSafeFirestoreId(id);
      setTrades((prev) => prev.map((t) => (t.id === id || t.id === safeId ? { ...t, ...patch } : t)));

      if (!syncActive || !user?.uid) return;
      const path = `users/${user.uid}/trades/${safeId}`;
      try {
        const updatePayload: Record<string, unknown> = {
          updatedAt: serverTimestamp(),
        };
        if (patch.status) updatePayload.status = patch.status;
        if (typeof patch.fees==='number' && Number.isFinite(patch.fees) && patch.fees>=0) updatePayload.fees=patch.fees;
        if (typeof patch.exitPrice === 'number' && patch.exitPrice > 0) {
          updatePayload.exitPrice = patch.exitPrice;
        }
        if (typeof patch.pnl === 'number' && Number.isFinite(patch.pnl)) {
          updatePayload.pnl = patch.pnl;
        }
        if (typeof patch.rMultiple === 'number' && Number.isFinite(patch.rMultiple)) {
          updatePayload.rMultiple = patch.rMultiple;
        }
        if (typeof patch.notes === 'string') {
          updatePayload.notes = patch.notes.slice(0, 1000);
        }
        await updateDoc(doc(db, 'users', user.uid, 'trades', safeId), updatePayload);
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [syncActive, user]
  );

  const deleteTrade = useCallback(
    async (id: string) => {
      const safeId = toSafeFirestoreId(id);
      setTrades((prev) => prev.filter((t) => t.id !== id && t.id !== safeId));

      if (!syncActive || !user?.uid) return;
      const path = `users/${user.uid}/trades/${safeId}`;
      try {
        await deleteDoc(doc(db, 'users', user.uid, 'trades', safeId));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [syncActive, user]
  );

  const recordAlert = useCallback(
    async (entry: SignalAlertEntry) => {
      const safeId = toSafeFirestoreId(entry.id);
      const normalized = { ...entry, id: safeId };
      setAlertLog((prev) =>
        prev.some((a) => a.id === safeId || a.id === entry.id)
          ? prev
          : [normalized, ...prev].slice(0, 50)
      );

      if (!syncActive || !user?.uid) return;
      const path = `users/${user.uid}/alerts/${safeId}`;
      try {
        const ref = doc(db, 'users', user.uid, 'alerts', safeId);
        const existing = await getDoc(ref);
        if (existing.exists()) return;
        const payload: Record<string, unknown> = {
          uid: user.uid,
          id: safeId,
          timestamp: String(entry.timestamp || new Date().toISOString()).slice(0, 64),
          asset: 'XAUUSD',
          interval: String(entry.interval || '15m').slice(0, 16),
          verdict: entry.verdict,
          score: Number(entry.score) || 0,
          price: Math.max(0.01, Number(entry.price) || 1),
          strategy: String(entry.strategy || 'Confluence').slice(0, 160),
          stopLoss: Math.max(0.01, Number(entry.stopLoss) || 1),
          tp2: Math.max(0.01, Number(entry.tp2) || 1),
          createdAt: serverTimestamp(),
        };
        if (typeof entry.dispatchScore === 'number') {
          payload.dispatchScore = Math.min(100, Math.max(0, entry.dispatchScore));
        }
        if (entry.candleCloseAt) {
          payload.candleCloseAt = String(entry.candleCloseAt).slice(0, 64);
        }
        if (typeof entry.confirmed === 'boolean') {
          payload.confirmed = entry.confirmed;
        }
        await setDoc(ref, payload);
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [syncActive, user]
  );

  const clearAlertLog = useCallback(async () => {
    const existingIds = alertLog.map((a) => toSafeFirestoreId(a.id));
    setAlertLog([]);
    if (!syncActive || !user?.uid) return;
    try {
      await Promise.all(
        existingIds.slice(0, 50).map((safeId) =>
          deleteDoc(doc(db, 'users', user.uid, 'alerts', safeId))
        )
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `users/${user.uid}/alerts`);
    }
  }, [alertLog, syncActive, user]);

  const updateSettings = useCallback(
    (patch: Partial<PersonalAccountSettings>) => {
      setSettings((prev) => {
        const next: PersonalAccountSettings = { ...prev, ...patch };
        if (syncActive && user?.uid) {
          const nextJson = JSON.stringify(next);
          if (nextJson !== lastSavedSettingsJsonRef.current) {
            if (settingsDebounceRef.current !== null) {
              window.clearTimeout(settingsDebounceRef.current);
            }
            const targetUid = user.uid;
            settingsDebounceRef.current = window.setTimeout(async () => {
              const path = `users/${targetUid}/private/settings`;
              try {
                await setDoc(
                  doc(db, 'users', targetUid, 'private', 'settings'),
                  sanitizeSettings(targetUid, next)
                );
                lastSavedSettingsJsonRef.current = nextJson;
              } catch (error) {
                handleFirestoreError(error, OperationType.WRITE, path);
              }
            }, 1200);
          }
        }
        return next;
      });
    },
    [syncActive, user]
  );

  useEffect(() => {
    return () => {
      if (settingsDebounceRef.current !== null) {
        window.clearTimeout(settingsDebounceRef.current);
      }
    };
  }, []);

  return {
    authReady,
    user,
    syncActive,
    syncError,
    signingIn,
    trades,
    alertLog,
    settings,
    signInWithGoogle,
    signOutCloud,
    addTrade,
    updateTrade,
    deleteTrade,
    recordAlert,
    clearAlertLog,
    updateSettings,
  };
}

