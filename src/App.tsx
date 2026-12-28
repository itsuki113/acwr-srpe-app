import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import type {
  AcwrMethod,
  AppTab,
  CorosSyncFile,
  HeartRateProfile,
  LoadMetric,
  TrainingSession,
} from './types';
import {
  decryptCloudSnapshot,
  loadSavedCloudPasscode,
  saveCloudPasscode,
  type EncryptedCloudSnapshot,
} from './lib/cloudCrypto';
import {
  convertCorosActivityToSession,
  parseFlexibleCorosJson,
  recalculateHrEstimatedSessions,
} from './lib/heartRate';
import { computeDailySeries, getTodayDateString } from './lib/metrics';
import { downloadDailyMetricsCsv } from './lib/csv';
import { generateSampleSessions } from './lib/sampleData';
import {
  generateId,
  loadHrProfile,
  loadSessions,
  saveHrProfile,
  saveSessions,
} from './lib/storage';
import { Header } from './components/Header';
import { DashboardView } from './components/DashboardView';
import { InputView } from './components/InputView';
import { CorosSyncView } from './components/CorosSyncView';
import { ImportExportView } from './components/ImportExportView';
import { MobileConnectModal } from './components/MobileConnectModal';
import { CloudUnlockBanner } from './components/CloudUnlockBanner';

interface ServerStatePayload {
  exists: boolean;
  updatedAt?: string;
  sessions?: TrainingSession[];
  hrProfile?: HeartRateProfile | null;
}

export function App() {
  const [sessions, setSessions] = useState<TrainingSession[]>(() => loadSessions());
  const [hrProfile, setHrProfile] = useState<HeartRateProfile>(() => loadHrProfile());
  const [activeTab, setActiveTab] = useState<AppTab>('dashboard');
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayDateString());
  const [method, setMethod] = useState<AcwrMethod>('ra');
  const [metric, setMetric] = useState<LoadMetric>('srpe');
  const [editingSession, setEditingSession] = useState<TrainingSession | null>(null);
  const [mobileModalOpen, setMobileModalOpen] = useState(false);
  const [undoToast, setUndoToast] = useState<{
    message: string;
    previousSessions: TrainingSession[];
  } | null>(null);

  const [corosSyncStatus, setCorosSyncStatus] = useState<{
    loading: boolean;
    lastCheckedAt: string | null;
    fileSyncedAt: string | null;
    availableCount: number;
    importedCount: number;
    autoPoll: boolean;
    error: string | null;
  }>({
    loading: false,
    lastCheckedAt: null,
    fileSyncedAt: null,
    availableCount: 0,
    importedCount: 0,
    autoPoll: true,
    error: null,
  });

  // Encrypted cloud snapshot state (used when opened on GitHub Pages HTTPS)
  const [cloudState, setCloudState] = useState<{
    snapshot: EncryptedCloudSnapshot | null;
    unlocked: boolean;
    loading: boolean;
    error: string | null;
  }>({
    snapshot: null,
    unlocked: false,
    loading: false,
    error: null,
  });

  const toastTimerRef = useRef<number | null>(null);
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const hrProfileRef = useRef(hrProfile);
  hrProfileRef.current = hrProfile;

  // Cross-device local server sync refs
  const isLocalServerRef = useRef(false);
  const serverHydratedRef = useRef(false);
  const lastServerUpdatedAtRef = useRef<string>('');
  const suppressNextPushRef = useRef(false);

  useEffect(() => {
    saveSessions(sessions);
  }, [sessions]);

  useEffect(() => {
    saveHrProfile(hrProfile);
  }, [hrProfile]);

  // Push local changes to shared PC server state (only when connected to local Vite server)
  useEffect(() => {
    if (!serverHydratedRef.current || !isLocalServerRef.current) return;
    if (suppressNextPushRef.current) {
      suppressNextPushRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      const updatedAt = new Date().toISOString();
      lastServerUpdatedAtRef.current = updatedAt;
      void fetch('/api/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updatedAt, sessions, hrProfile }),
      }).catch(() => {
        // Offline fallback
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [sessions, hrProfile]);

  const series = useMemo(
    () => computeDailySeries(sessions, selectedDate, getTodayDateString(), hrProfile),
    [sessions, selectedDate, hrProfile],
  );

  const totalHistoryDays = series.length > 0 ? series[series.length - 1].historyDays : 0;

  const showUndoToast = useCallback(
    (message: string, previousSessions: TrainingSession[]) => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      setUndoToast({ message, previousSessions });
      toastTimerRef.current = window.setTimeout(() => {
        setUndoToast(null);
        toastTimerRef.current = null;
      }, 6500);
    },
    [],
  );

  const handleUndo = () => {
    if (!undoToast) return;
    setSessions(undoToast.previousSessions);
    setUndoToast(null);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
  };

  const importCorosPayload = useCallback(
    (payload: CorosSyncFile, silentIfZero = false): number => {
      let effectiveProfile = { ...hrProfileRef.current };
      let profileChanged = false;
      if (
        payload.restingHr &&
        payload.restingHr >= 30 &&
        payload.restingHr <= 110 &&
        payload.restingHr !== effectiveProfile.restingHr
      ) {
        effectiveProfile.restingHr = Math.round(payload.restingHr);
        profileChanged = true;
      }
      if (
        payload.maxHr &&
        payload.maxHr >= 120 &&
        payload.maxHr <= 230 &&
        effectiveProfile.maxHr === 190
      ) {
        effectiveProfile.maxHr = Math.round(payload.maxHr);
        profileChanged = true;
      }
      if (payload.sex && payload.sex !== effectiveProfile.sex) {
        effectiveProfile.sex = payload.sex;
        profileChanged = true;
      }
      if (profileChanged) {
        setHrProfile(effectiveProfile);
        hrProfileRef.current = effectiveProfile;
      }

      const current = sessionsRef.current;
      const existingExtIds = new Set(
        current.map((s) => s.externalId).filter((id): id is string => Boolean(id)),
      );
      const existingFallbackKeys = new Set(
        current.map((s) => `${s.date}|${s.time}|${s.durationMin}|${s.distanceKm}`),
      );

      const createdAt = new Date().toISOString();
      const newSessions: TrainingSession[] = [];

      for (const act of payload.activities) {
        const converted = convertCorosActivityToSession(act, effectiveProfile);
        const fallbackKey = `${converted.date}|${converted.time}|${converted.durationMin}|${converted.distanceKm}`;
        if (
          (converted.externalId && existingExtIds.has(converted.externalId)) ||
          existingFallbackKeys.has(fallbackKey)
        ) {
          continue;
        }
        if (converted.externalId) existingExtIds.add(converted.externalId);
        existingFallbackKeys.add(fallbackKey);
        newSessions.push({
          ...converted,
          id: generateId(),
          createdAt,
        });
      }

      if (newSessions.length > 0) {
        const prevSnapshot = current;
        const merged = [...current, ...newSessions];
        sessionsRef.current = merged;
        setSessions(merged);
        const latest = newSessions.reduce(
          (max, s) => (s.date > max ? s.date : max),
          newSessions[0].date,
        );
        setSelectedDate(latest);
        showUndoToast(
          `COROSから新規 ${newSessions.length} 件を同期しました（心拍→推定RPE変換済）`,
          prevSnapshot,
        );
      } else if (!silentIfZero) {
        showUndoToast('COROSの最新データはすべて同期済みです', current);
      }

      return newSessions.length;
    },
    [showUndoToast],
  );

  const decryptAndApplyCloudSnapshot = useCallback(
    async (
      snapshot: EncryptedCloudSnapshot,
      passcode: string,
      remember: boolean,
      silentIfZero = true,
    ) => {
      setCloudState((prev) => ({ ...prev, loading: true, error: null }));
      try {
        const payload = await decryptCloudSnapshot(snapshot, passcode);
        if (remember) {
          saveCloudPasscode(passcode);
        }

        if (payload.hrProfile) {
          setHrProfile(payload.hrProfile);
          hrProfileRef.current = payload.hrProfile;
        }

        let added = 0;
        if (payload.coros) {
          added += importCorosPayload(payload.coros, silentIfZero);
        }

        if (Array.isArray(payload.sessions) && payload.sessions.length > 0) {
          const current = sessionsRef.current;
          const existingIds = new Set(current.map((s) => s.id));
          const existingKeys = new Set(
            current.map((s) => `${s.date}|${s.time}|${s.rpe}|${s.durationMin}|${s.distanceKm}`),
          );
          const extra = payload.sessions.filter((s) => {
            const k = `${s.date}|${s.time}|${s.rpe}|${s.durationMin}|${s.distanceKm}`;
            return !existingIds.has(s.id) && !existingKeys.has(k);
          });
          if (extra.length > 0) {
            const merged = [...current, ...extra];
            sessionsRef.current = merged;
            setSessions(merged);
            added += extra.length;
          }
        }

        setCloudState({
          snapshot,
          unlocked: true,
          loading: false,
          error: null,
        });

        setCorosSyncStatus((prev) => ({
          ...prev,
          fileSyncedAt: payload.syncedAt,
          availableCount: payload.coros?.activities.length ?? snapshot.count,
          importedCount: added > 0 ? added : prev.importedCount,
          error: null,
        }));
      } catch {
        setCloudState((prev) => ({
          ...prev,
          unlocked: false,
          loading: false,
          error: '合言葉が正しくありません。もう一度入力してください。',
        }));
      }
    },
    [importCorosPayload],
  );

  const loadCloudSnapshot = useCallback(async () => {
    setCloudState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const res = await fetch(`./cloud-snapshot.enc.json?t=${Date.now()}`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        setCloudState((prev) => ({ ...prev, loading: false }));
        return;
      }
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('json')) {
        setCloudState((prev) => ({ ...prev, loading: false }));
        return;
      }
      const snapshot = (await res.json()) as EncryptedCloudSnapshot;
      if (!snapshot || snapshot.alg !== 'AES-256-GCM' || !snapshot.ct) {
        setCloudState((prev) => ({ ...prev, loading: false }));
        return;
      }

      const savedPass = loadSavedCloudPasscode();
      if (savedPass) {
        await decryptAndApplyCloudSnapshot(snapshot, savedPass, true, true);
      } else {
        setCloudState({
          snapshot,
          unlocked: false,
          loading: false,
          error: null,
        });
      }
    } catch {
      setCloudState((prev) => ({ ...prev, loading: false }));
    }
  }, [decryptAndApplyCloudSnapshot]);

  const syncFromCorosBridge = useCallback(
    async (silent = false) => {
      if (!isLocalServerRef.current) return;
      setCorosSyncStatus((prev) => ({ ...prev, loading: true, error: null }));
      try {
        const res = await fetch('/api/coros-activities', { cache: 'no-store' });
        if (!res.ok) {
          setCorosSyncStatus((prev) => ({
            ...prev,
            loading: false,
            lastCheckedAt: new Date().toISOString(),
            error: `同期APIエラー (HTTP ${res.status})`,
          }));
          return;
        }
        const text = await res.text();
        const rawJson = JSON.parse(text) as { exists?: boolean };
        if (rawJson && rawJson.exists === false) {
          setCorosSyncStatus((prev) => ({
            ...prev,
            loading: false,
            lastCheckedAt: new Date().toISOString(),
            fileSyncedAt: null,
            availableCount: 0,
            error: silent
              ? null
              : 'ローカル同期ファイル（data/coros-activities.json）がまだ生成されていません。',
          }));
          return;
        }
        const payload = parseFlexibleCorosJson(text);
        const added = importCorosPayload(payload, silent);

        setCorosSyncStatus((prev) => ({
          ...prev,
          loading: false,
          lastCheckedAt: new Date().toISOString(),
          fileSyncedAt: payload.syncedAt,
          availableCount: payload.activities.length,
          importedCount: added > 0 ? added : prev.importedCount,
          error: null,
        }));
      } catch {
        setCorosSyncStatus((prev) => ({
          ...prev,
          loading: false,
          lastCheckedAt: new Date().toISOString(),
          error: 'ローカル同期ブリッジに接続できませんでした（PC起動中のみ利用可能）',
        }));
      }
    },
    [importCorosPayload],
  );

  const pullSharedServerState = useCallback(async (isInitial: boolean): Promise<boolean> => {
    try {
      const res = await fetch('/api/state', { cache: 'no-store' });
      const ct = res.headers.get('content-type') || '';
      if (!res.ok || !ct.includes('json')) {
        return false;
      }
      const data = (await res.json()) as ServerStatePayload;
      if (typeof data.exists !== 'boolean') {
        return false;
      }

      isLocalServerRef.current = true;

      if (data.exists && Array.isArray(data.sessions)) {
        const remoteTs = data.updatedAt ?? '';
        if (isInitial || (remoteTs && remoteTs > lastServerUpdatedAtRef.current)) {
          lastServerUpdatedAtRef.current = remoteTs;
          suppressNextPushRef.current = true;
          setSessions(data.sessions);
          sessionsRef.current = data.sessions;
          if (data.hrProfile) {
            setHrProfile(data.hrProfile);
            hrProfileRef.current = data.hrProfile;
          }
        }
      } else if (isInitial && sessionsRef.current.length > 0) {
        const updatedAt = new Date().toISOString();
        lastServerUpdatedAtRef.current = updatedAt;
        void fetch('/api/state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            updatedAt,
            sessions: sessionsRef.current,
            hrProfile: hrProfileRef.current,
          }),
        }).catch(() => {});
      }
      return true;
    } catch {
      return false;
    } finally {
      if (isInitial) {
        serverHydratedRef.current = true;
      }
    }
  }, []);

  const triggerLiveCorosSync = useCallback(async () => {
    if (!isLocalServerRef.current) {
      await loadCloudSnapshot();
      return;
    }
    setCorosSyncStatus((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const res = await fetch('/api/coros-sync-now', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ days: 40 }),
      });
      const text = await res.text();
      if (!res.ok) {
        let msg = `同期エラー (HTTP ${res.status})`;
        try {
          const errObj = JSON.parse(text) as { error?: string };
          if (errObj.error) msg = errObj.error;
        } catch {
          // ignore
        }
        setCorosSyncStatus((prev) => ({ ...prev, loading: false, error: msg }));
        return;
      }
      const payload = parseFlexibleCorosJson(text);
      const added = importCorosPayload(payload, false);
      setCorosSyncStatus((prev) => ({
        ...prev,
        loading: false,
        lastCheckedAt: new Date().toISOString(),
        fileSyncedAt: payload.syncedAt,
        availableCount: payload.activities.length,
        importedCount: added > 0 ? added : prev.importedCount,
        error: null,
      }));
    } catch {
      setCorosSyncStatus((prev) => ({
        ...prev,
        loading: false,
        error: 'COROSライブ同期APIに接続できませんでした（PC起動中のみ利用可能）',
      }));
    }
  }, [importCorosPayload, loadCloudSnapshot]);

  // Startup: detect local Vite server vs static GitHub Pages cloud deployment
  useEffect(() => {
    let active = true;
    void (async () => {
      const hasLocalServer = await pullSharedServerState(true);
      if (!active) return;
      if (hasLocalServer) {
        await syncFromCorosBridge(true);
      } else {
        await loadCloudSnapshot();
      }
    })();
    return () => {
      active = false;
    };
  }, [pullSharedServerState, syncFromCorosBridge, loadCloudSnapshot]);

  useEffect(() => {
    if (!corosSyncStatus.autoPoll) return;
    const timer = window.setInterval(() => {
      if (isLocalServerRef.current) {
        void pullSharedServerState(false).then(() => syncFromCorosBridge(true));
      }
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [corosSyncStatus.autoPoll, pullSharedServerState, syncFromCorosBridge]);

  const handleUpdateHrProfile = (next: HeartRateProfile, recalculateExisting: boolean) => {
    setHrProfile(next);
    if (recalculateExisting) {
      const prevSnapshot = sessions;
      const recalculated = recalculateHrEstimatedSessions(sessions, next);
      setSessions(recalculated);
      showUndoToast('新しい心拍プロフィールで推定RPEとTRIMPを再計算しました', prevSnapshot);
    }
  };

  const handleSaveSession = (
    data: Omit<TrainingSession, 'id' | 'createdAt'>,
    editingId?: string,
  ) => {
    if (editingId) {
      setSessions((prev) =>
        prev.map((s) => (s.id === editingId ? { ...s, ...data } : s)),
      );
      setEditingSession(null);
    } else {
      const next: TrainingSession = {
        ...data,
        id: generateId(),
        createdAt: new Date().toISOString(),
      };
      setSessions((prev) => [...prev, next]);
    }
    setSelectedDate(data.date);
  };

  const handleDeleteSession = (id: string) => {
    const target = sessions.find((s) => s.id === id);
    if (!target) return;
    const prevSnapshot = sessions;
    setSessions((prev) => prev.filter((s) => s.id !== id));
    if (editingSession?.id === id) {
      setEditingSession(null);
    }
    showUndoToast(`${target.date} ${target.time} の記録を削除しました`, prevSnapshot);
  };

  const handleEditSession = (session: TrainingSession) => {
    setEditingSession(session);
    setActiveTab('input');
  };

  const handleImportSessions = (
    rows: Array<Omit<TrainingSession, 'id' | 'createdAt'>>,
    mode: 'append' | 'replace',
  ) => {
    const createdAt = new Date().toISOString();
    const created: TrainingSession[] = rows.map((r) => ({
      ...r,
      id: generateId(),
      createdAt,
    }));

    const prevSnapshot = sessions;
    if (mode === 'replace') {
      setSessions(created);
    } else {
      setSessions((prev) => [...prev, ...created]);
    }

    if (created.length > 0) {
      const latest = created.reduce(
        (max, s) => (s.date > max ? s.date : max),
        created[0].date,
      );
      setSelectedDate(latest);
    }

    showUndoToast(`${created.length} 件の記録を取り込みました`, prevSnapshot);
  };

  const handleLoadSampleData = () => {
    const prevSnapshot = sessions;
    const sample = generateSampleSessions();
    setSessions(sample);
    setSelectedDate(getTodayDateString());
    setActiveTab('dashboard');
    showUndoToast('35日分のサンプルデータ（心拍データ含む）を読み込みました', prevSnapshot);
  };

  const handleClearAllData = () => {
    const prevSnapshot = sessions;
    setSessions([]);
    setEditingSession(null);
    showUndoToast('すべてのトレーニング記録を削除しました', prevSnapshot);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <Header
        activeTab={activeTab}
        onTabChange={(tab) => {
          if (tab !== 'input') setEditingSession(null);
          setActiveTab(tab);
        }}
        historyDays={totalHistoryDays}
        sessionCount={sessions.length}
        onOpenMobileConnect={() => setMobileModalOpen(true)}
      />

      <main className="mx-auto max-w-6xl px-3.5 pt-4 pb-24 sm:px-6 sm:py-8 md:pb-8">
        {/* Cloud Encrypted Snapshot Banner (shown on GitHub Pages HTTPS) */}
        {cloudState.snapshot && (
          <CloudUnlockBanner
            syncedAt={cloudState.snapshot.syncedAt}
            count={cloudState.snapshot.count}
            unlocked={cloudState.unlocked}
            loading={cloudState.loading}
            error={cloudState.error}
            onUnlock={async (passcode, remember) => {
              if (!cloudState.snapshot) return;
              await decryptAndApplyCloudSnapshot(cloudState.snapshot, passcode, remember, false);
            }}
            onRefresh={() => loadCloudSnapshot()}
            onForgetPasscode={() => {
              saveCloudPasscode('');
              setCloudState((prev) => ({ ...prev, unlocked: false, error: null }));
            }}
          />
        )}

        {activeTab === 'dashboard' && (
          <DashboardView
            sessions={sessions}
            series={series}
            hrProfile={hrProfile}
            selectedDate={selectedDate}
            onSelectDate={setSelectedDate}
            method={method}
            onMethodChange={setMethod}
            metric={metric}
            onMetricChange={setMetric}
            onEditSession={handleEditSession}
            onDeleteSession={handleDeleteSession}
            onGoToInput={() => setActiveTab('input')}
            onGoToCoros={() => setActiveTab('coros')}
            onGoToImport={() => setActiveTab('data')}
            onLoadSampleData={handleLoadSampleData}
            onExportDailyCsv={() => downloadDailyMetricsCsv(series)}
          />
        )}

        {activeTab === 'input' && (
          <InputView
            sessions={sessions}
            hrProfile={hrProfile}
            editingSession={editingSession}
            method={method}
            onSaveSession={handleSaveSession}
            onCancelEdit={() => setEditingSession(null)}
            onDeleteSession={handleDeleteSession}
            onGoToDashboard={(date) => {
              setSelectedDate(date);
              setActiveTab('dashboard');
            }}
            onGoToImport={() => setActiveTab('data')}
          />
        )}

        {activeTab === 'coros' && (
          <CorosSyncView
            hrProfile={hrProfile}
            onUpdateHrProfile={handleUpdateHrProfile}
            sessions={sessions}
            corosSyncStatus={corosSyncStatus}
            onToggleAutoPoll={(enabled) =>
              setCorosSyncStatus((prev) => ({ ...prev, autoPoll: enabled }))
            }
            onSyncFromBridge={() => triggerLiveCorosSync()}
            onImportCorosPayload={(payload) => importCorosPayload(payload, false)}
            onGoToDashboard={() => setActiveTab('dashboard')}
          />
        )}

        {activeTab === 'data' && (
          <ImportExportView
            sessions={sessions}
            series={series}
            hrProfile={hrProfile}
            onImportSessions={handleImportSessions}
            onLoadSampleData={handleLoadSampleData}
            onClearAllData={handleClearAllData}
            onGoToDashboard={() => setActiveTab('dashboard')}
          />
        )}
      </main>

      <MobileConnectModal
        open={mobileModalOpen}
        onClose={() => setMobileModalOpen(false)}
      />

      {/* Undo Toast */}
      {undoToast && (
        <div className="fixed right-4 bottom-20 z-50 flex items-center gap-3 rounded-2xl bg-slate-900 px-4 py-3 text-xs font-medium text-white shadow-lg sm:right-6 md:bottom-5">
          <span>{undoToast.message}</span>
          <button
            type="button"
            onClick={handleUndo}
            className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1 font-bold text-emerald-300 transition hover:bg-white/25"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            元に戻す
          </button>
          <button
            type="button"
            onClick={() => setUndoToast(null)}
            className="text-slate-400 hover:text-white"
            aria-label="閉じる"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}

export default App;
