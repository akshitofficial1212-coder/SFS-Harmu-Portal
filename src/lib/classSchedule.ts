import classRostersData from '../../data/classRosters.json';

export type ClassGrade = '6' | '9' | '7' | '8';

export interface BatchScheduleInfo {
  activeClass: ClassGrade | 'buffer' | 'closed';
  isBufferDay: boolean;
  isClosed: boolean;
  dayLabel: string;
}

export interface EligibilityResult {
  eligible: boolean;
  studentClass?: ClassGrade;
  isBufferDay?: boolean;
  isClosed?: boolean;
  error?: string;
  message?: string;
}

// In-Memory Normalized Sets for instant O(1) matching
function normalizeId(val: string): string {
  return (val || '').toUpperCase().replace(/[\s\-_./]/g, '');
}

const class6Set = new Set<string>((classRostersData.class6 || []).map(normalizeId));
const class9Set = new Set<string>((classRostersData.class9 || []).map(normalizeId));
const class7Set = new Set<string>((classRostersData.class7 || []).map(normalizeId));
const class8Set = new Set<string>((classRostersData.class8 || []).map(normalizeId));

/**
 * Returns the student's enrolled class grade based on their admission number.
 */
export function getStudentClass(admissionInput: string): ClassGrade | null {
  const norm = normalizeId(admissionInput);
  if (!norm) return null;

  if (class6Set.has(norm)) return '6';
  if (class9Set.has(norm)) return '9';
  if (class7Set.has(norm)) return '7';
  if (class8Set.has(norm)) return '8';

  return null;
}

/**
 * Resolves the currently active class registration batch based on calendar date (Indian Standard Time Asia/Kolkata).
 * 
 * Schedule:
 * - November 2, 2026: Class 6 ONLY
 * - November 3, 2026: Buffer Day (No registration)
 * - November 4, 2026: Class 9 ONLY
 * - November 5, 2026: Class 7 ONLY
 * - November 6, 2026: Class 8 ONLY
 * - November 7, 2026 (00:00+): Registration Closed
 */
export function getActiveClassForDate(date: Date = new Date()): BatchScheduleInfo {
  // Convert accurately to Indian Standard Time (Asia/Kolkata) regardless of client/server local timezone
  let year: number;
  let month: number; // 0-indexed (10 = November)
  let day: number;

  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    });
    const parts = Object.fromEntries(formatter.formatToParts(date).map((p) => [p.type, p.value]));
    year = parseInt(parts.year, 10);
    month = parseInt(parts.month, 10) - 1; // Convert 1-12 to 0-11
    day = parseInt(parts.day, 10);
  } catch {
    // Fallback if Intl is unavailable: UTC + 5:30
    const istMs = date.getTime() + 5.5 * 3600 * 1000;
    const fallbackIst = new Date(istMs);
    year = fallbackIst.getUTCFullYear();
    month = fallbackIst.getUTCMonth();
    day = fallbackIst.getUTCDate();
  }

  // November 2026 Scheduled Days (month 10 = November)
  if (year === 2026 && month === 10) {
    if (day === 2) {
      return { activeClass: '6', isBufferDay: false, isClosed: false, dayLabel: 'November 2 - Class 6' };
    }
    if (day === 3) {
      return { activeClass: 'buffer', isBufferDay: true, isClosed: false, dayLabel: 'November 3 - Buffer Day' };
    }
    if (day === 4) {
      return { activeClass: '9', isBufferDay: false, isClosed: false, dayLabel: 'November 4 - Class 9' };
    }
    if (day === 5) {
      return { activeClass: '7', isBufferDay: false, isClosed: false, dayLabel: 'November 5 - Class 7' };
    }
    if (day === 6) {
      return { activeClass: '8', isBufferDay: false, isClosed: false, dayLabel: 'November 6 - Class 8' };
    }
    if (day >= 7) {
      return { activeClass: 'closed', isBufferDay: false, isClosed: true, dayLabel: 'Registration Closed' };
    }
  }

  // If before November 2, 2026 (e.g. development testing), default to Class 6
  if (year < 2026 || (year === 2026 && (month < 10 || (month === 10 && day < 2)))) {
    return { activeClass: '6', isBufferDay: false, isClosed: false, dayLabel: 'Class 6 (November 2 Schedule)' };
  }

  return { activeClass: 'closed', isBufferDay: false, isClosed: true, dayLabel: 'Registration Closed' };
}

/**
 * Validates whether a student with the given admission number is eligible to register today.
 */
export function isStudentEligibleToday(admissionInput: string, date: Date = new Date()): EligibilityResult {
  const schedule = getActiveClassForDate(date);

  if (schedule.isClosed) {
    return {
      eligible: false,
      isClosed: true,
      error: 'Registration is officially closed.',
    };
  }

  if (schedule.isBufferDay) {
    return {
      eligible: false,
      isBufferDay: true,
      error: 'Registration is paused today for scheduled maintenance. Please return tomorrow.',
    };
  }

  const studentClass = getStudentClass(admissionInput);

  // If admission number is not found in any roster or does not match today's scheduled class
  if (!studentClass || studentClass !== schedule.activeClass) {
    return {
      eligible: false,
      studentClass: studentClass || undefined,
      error: 'invalid or ineligible participant',
    };
  }

  return {
    eligible: true,
    studentClass,
    message: 'Eligible for registration',
  };
}
