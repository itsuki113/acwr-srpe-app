export interface HeartRateProfile {
  /** Maximum Heart Rate (bpm) */
  maxHr: number;
  /** Resting Heart Rate (bpm) */
  restingHr: number;
  /** Used for Banister TRIMP exponential coefficients */
  sex: 'male' | 'female';
}

export type HrZoneMinutes = [number, number, number, number, number];

export interface TrainingSession {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:mm */
  time: string;
  /** Borg CR-10 (0 - 10, 0.5 increments supported) */
  rpe: number;
  /** Duration in minutes */
  durationMin: number;
  /** Distance in kilometers */
  distanceKm: number;
  /** Optional workout note */
  memo?: string;
  /** Average heart rate (bpm), e.g., from COROS */
  avgHr?: number;
  /** Max heart rate (bpm) */
  maxHr?: number;
  /** Optional time spent in HR Zones 1-5 (minutes) */
  hrZoneMinutes?: HrZoneMinutes;
  /** Whether RPE was manually entered or estimated from heart rate */
  rpeSource?: 'manual' | 'hr_estimated';
  /** Origin of this entry */
  source?: 'manual' | 'csv' | 'coros_mcp';
  /** External unique ID (e.g., coros:<activityId>) for deduplicated auto-sync */
  externalId?: string;
  /** ISO timestamp of creation */
  createdAt: string;
}

export interface CorosActivityRecord {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:mm */
  time?: string;
  name?: string;
  durationMin: number;
  distanceKm: number;
  avgHr?: number;
  maxHr?: number;
  hrZoneMinutes?: HrZoneMinutes;
  rpe?: number;
}

export interface CorosSyncFile {
  syncedAt: string | null;
  source?: string;
  restingHr?: number;
  maxHr?: number;
  thresholdHr?: number;
  sex?: 'male' | 'female';
  activities: CorosActivityRecord[];
}

export type AcwrMethod = 'ra' | 'ewma';
export type LoadMetric = 'srpe' | 'trimp' | 'distance';
export type AcwrZone = 'nodata' | 'underload' | 'optimal' | 'caution' | 'danger';
export type ChartRange = 14 | 30 | 60 | 90 | 'all';
export type AppTab = 'dashboard' | 'input' | 'coros' | 'data';

export interface DailyMetrics {
  date: string;
  sessions: TrainingSession[];
  totalSrpe: number;
  totalTrimp: number;
  totalDurationMin: number;
  totalDistanceKm: number;
  avgRpe: number | null;
  avgHr: number | null;

  // sRPE-based Rolling Average (7d / 28d)
  acuteSrpeRa: number;
  chronicSrpeRa: number;
  acwrSrpeRa: number | null;

  // sRPE-based EWMA (7d / 28d)
  acuteSrpeEwma: number;
  chronicSrpeEwma: number;
  acwrSrpeEwma: number | null;

  // TRIMP-based Rolling Average (7d / 28d)
  acuteTrimpRa: number;
  chronicTrimpRa: number;
  acwrTrimpRa: number | null;

  // TRIMP-based EWMA (7d / 28d)
  acuteTrimpEwma: number;
  chronicTrimpEwma: number;
  acwrTrimpEwma: number | null;

  // Distance-based Rolling Average (7d / 28d)
  acuteDistRa: number;
  chronicDistRa: number;
  acwrDistRa: number | null;

  // Distance-based EWMA (7d / 28d)
  acuteDistEwma: number;
  chronicDistEwma: number;
  acwrDistEwma: number | null;

  // 7-day rolling totals
  sum7dSrpe: number;
  sum7dTrimp: number;
  sum7dDistanceKm: number;
  sum7dDurationMin: number;

  /** Number of calendar days elapsed since earliest recorded session (inclusive) */
  historyDays: number;
  /** True once at least 28 days of history exist */
  isSufficientHistory: boolean;
}

export interface ParsedImportRow {
  rowNumber: number;
  raw: string;
  session: Omit<TrainingSession, 'id' | 'createdAt'> | null;
  error?: string;
  isDuplicate?: boolean;
}
