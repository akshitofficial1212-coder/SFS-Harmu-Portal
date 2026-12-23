/**
 * Registration Deadline Utility
 * 
 * Deadline: November 6, 2026 at 11:59:59 PM (End of November 6).
 * Once passed, candidate entries are blocked from being sent to the backend/database.
 */

// November 7, 2026 at 00:00:00 local time (End of November 6, 2026)
export const REGISTRATION_DEADLINE_MS = new Date(2026, 10, 7, 0, 0, 0, 0).getTime();

export function isRegistrationClosed(): boolean {
  return Date.now() >= REGISTRATION_DEADLINE_MS;
}

export interface TimeRemaining {
  total: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  isExpired: boolean;
}

export function getTimeRemaining(): TimeRemaining {
  const diff = REGISTRATION_DEADLINE_MS - Date.now();
  if (diff <= 0) {
    return {
      total: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      isExpired: true,
    };
  }

  const seconds = Math.floor((diff / 1000) % 60);
  const minutes = Math.floor((diff / 1000 / 60) % 60);
  const hours = Math.floor((diff / (1000 * 60 * 60)) % 24);
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));

  return {
    total: diff,
    days,
    hours,
    minutes,
    seconds,
    isExpired: false,
  };
}
