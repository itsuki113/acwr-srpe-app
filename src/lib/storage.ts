import type { HeartRateProfile, TrainingSession } from '../types';
import { DEFAULT_HR_PROFILE } from './heartRate';

const STORAGE_KEY = 'acwr_srpe_sessions_v1';
const HR_PROFILE_KEY = 'acwr_hr_profile_v1';

export function loadSessions(): TrainingSession[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is TrainingSession =>
        typeof item === 'object' &&
        item !== null &&
        typeof item.id === 'string' &&
        typeof item.date === 'string' &&
        typeof item.rpe === 'number' &&
        typeof item.durationMin === 'number',
    );
  } catch {
    return [];
  }
}

export function saveSessions(sessions: TrainingSession[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadHrProfile(): HeartRateProfile {
  try {
    const raw = localStorage.getItem(HR_PROFILE_KEY);
    if (!raw) return DEFAULT_HR_PROFILE;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.maxHr === 'number' &&
      typeof parsed.restingHr === 'number' &&
      (parsed.sex === 'male' || parsed.sex === 'female')
    ) {
      return parsed;
    }
    return DEFAULT_HR_PROFILE;
  } catch {
    return DEFAULT_HR_PROFILE;
  }
}

export function saveHrProfile(profile: HeartRateProfile): void {
  try {
    localStorage.setItem(HR_PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sess-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}
