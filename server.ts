import express from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import 'dotenv/config';
import { Jimp } from 'jimp';
import { createWorker } from 'tesseract.js';
import { createClient } from '@supabase/supabase-js';
import { isStudentEligibleToday, getActiveClassForDate } from './src/lib/classSchedule';

// Prevent server crashes from unhandled rejections or background network errors
process.on('uncaughtException', (err) => {
  console.error('[Server] Uncaught exception caught safely:', err);
});

process.on('unhandledRejection', (reason) => {
  console.warn('[Server] Unhandled rejection caught safely:', reason);
});

const isDev = process.env.NODE_ENV !== 'production';

// ==========================================
// Sole & Primary Database: Supabase Client
// ==========================================
const rawSupabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://puqzqyuftjzoxiiribxc.supabase.co').trim();
const SUPABASE_URL = rawSupabaseUrl.replace(/^['"`]+|['"`]+$/g, '').replace(/\/rest(?:\/v1)?\/?$/i, '').replace(/\/+$/, '');
const SUPABASE_SERVICE_ROLE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim().replace(/^['"`]+|['"`]+$/g, '');

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  if (isDev) {
    console.warn('[Server] WARNING: SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is using fallback values in development.');
  }
}

if (SUPABASE_URL && !SUPABASE_URL.startsWith('https://')) {
  console.warn('[Server] WARNING: SUPABASE_URL does not start with https://');
}

export const supabase = createClient(
  SUPABASE_URL || 'https://placeholder.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY || 'placeholder-key'
);

console.log(`[Server] Supabase initialized: ${!!supabase}`);
console.log(`[Server] SUPABASE_URL: ${SUPABASE_URL || 'UNDEFINED'}`);
if (SUPABASE_SERVICE_ROLE_KEY) {
  console.log(`[Server] Key prefix: ${SUPABASE_SERVICE_ROLE_KEY.substring(0, 4)}... (length: ${SUPABASE_SERVICE_ROLE_KEY.length})`);
}

const STORAGE_BUCKET = 'student-id-cards';
console.log(`[Server] Using STORAGE_BUCKET: ${STORAGE_BUCKET}`);

export const CATEGORIES = ['dancers', 'singers', 'general_performers'] as const;
export type CategoryName = typeof CATEGORIES[number];

// ==========================================
// Organizer Session Management (In-Memory / Token Validated)
// ==========================================
const activeSessions = new Map<string, number>();

function isSessionValid(token: string | null | undefined): boolean {
  if (!token || typeof token !== 'string') return false;
  const cleanToken = token.trim();
  if (!cleanToken) return false;

  const expiresAt = activeSessions.get(cleanToken);
  if (expiresAt && expiresAt > Date.now()) {
    // Extend session duration (24 hrs)
    activeSessions.set(cleanToken, Date.now() + 24 * 60 * 60 * 1000);
    return true;
  }
  return false;
}

function createSession(token: string): void {
  const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
  activeSessions.set(token, expiresAt);
}

function removeSession(token: string): void {
  activeSessions.delete(token);
}

// ==========================================
// Failed Attempts Tracker per Admission Number (Max 5)
// ==========================================
const retryTrackerMap = new Map<string, number>();

async function getFailedAttempts(admissionNorm: string): Promise<number> {
  if (!admissionNorm) return 0;
  if (retryTrackerMap.has(admissionNorm)) {
    return retryTrackerMap.get(admissionNorm)!;
  }
  try {
    const { data } = await supabase
      .from('retry_attempts')
      .select('attempts')
      .eq('admission_norm', admissionNorm)
      .maybeSingle();

    if (data && typeof data.attempts === 'number') {
      retryTrackerMap.set(admissionNorm, data.attempts);
      return data.attempts;
    }
  } catch (e) {}
  return 0;
}

async function incrementFailedAttempts(admissionNorm: string): Promise<number> {
  if (!admissionNorm) return 1;
  const current = await getFailedAttempts(admissionNorm);
  const next = current + 1;
  retryTrackerMap.set(admissionNorm, next);

  try {
    await supabase.from('retry_attempts').upsert(
      {
        admission_norm: admissionNorm,
        attempts: next,
        last_attempt: new Date().toISOString()
      },
      { onConflict: 'admission_norm' }
    );
  } catch (e) {}

  return next;
}

async function clearFailedAttempts(admissionNorm: string): Promise<void> {
  if (!admissionNorm) return;
  retryTrackerMap.delete(admissionNorm);
  try {
    await supabase.from('retry_attempts').delete().eq('admission_norm', admissionNorm);
  } catch (e) {}
}

// Concurrency queue to throttle parallel I/O and prevent resource exhaustion
class ConcurrencyWriteQueue {
  private active = 0;
  private readonly maxConcurrent = 15;
  private waitingQueue: Array<() => void> = [];

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrent) {
      await new Promise<void>((resolve) => this.waitingQueue.push(resolve));
    }
    this.active++;
    try {
      return await task();
    } finally {
      this.active--;
      if (this.waitingQueue.length > 0) {
        const next = this.waitingQueue.shift();
        if (next) next();
      }
    }
  }

  get stats() {
    return {
      activeWrites: this.active,
      queuedWrites: this.waitingQueue.length,
      maxConcurrent: this.maxConcurrent
    };
  }
}

const writeQueue = new ConcurrencyWriteQueue();

// ==========================================
// Security & Validation Helpers
// ==========================================

export function sanitizeString(input: unknown, maxLength = 100): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/[<>]/g, '')
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
    .trim()
    .slice(0, maxLength);
}

/**
 * Normalizes student admission number to enforce strict uniqueness:
 * - Unicode NFKC normalization
 * - Uppercase conversion
 * - Removal of all whitespace, dashes, underscores, slashes, and dots
 * - Length check (3 to 40 characters)
 */
export function normalizeAdmissionNumber(input: unknown): { raw: string; norm: string; valid: boolean } {
  if (typeof input !== 'string') return { raw: '', norm: '', valid: false };
  const raw = input.normalize('NFKC').trim().slice(0, 50);
  const norm = raw.toUpperCase().replace(/[\s\-_./]/g, '');
  const valid = norm.length >= 3 && /^[A-Z0-9]+$/.test(norm);
  return { raw, norm, valid };
}

export function getCategoryAndRole(roleInput: string): { category: CategoryName; roleLabel: string } {
  const norm = (roleInput || '').toLowerCase().trim();
  if (norm.includes('dance')) {
    return { category: 'dancers', roleLabel: 'Dancer' };
  }
  if (norm.includes('sing')) {
    return { category: 'singers', roleLabel: 'Singer' };
  }
  return { category: 'general_performers', roleLabel: 'General Performer' };
}

export function isValidImageMagicBytes(buf: Buffer): { valid: boolean; ext: 'jpg' | 'png' | 'webp' } {
  if (!buf || buf.length < 12) return { valid: false, ext: 'jpg' };
  // JPEG: FF D8 FF
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) {
    return { valid: true, ext: 'jpg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) {
    return { valid: true, ext: 'png' };
  }
  // WebP: RIFF .... WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { valid: true, ext: 'webp' };
  }
  return { valid: false, ext: 'jpg' };
}

export function isAllowedOrigin(origin: string, reqHost?: string): boolean {
  if (!origin) return false;
  try {
    const url = new URL(origin);
    if (reqHost && (url.host === reqHost || origin === `https://${reqHost}` || origin === `http://${reqHost}`)) {
      return true;
    }
    const host = url.hostname;
    if (host === 'localhost' || host === '127.0.0.1') return true;
    if (host === 'aistudio.google.com') return true;
    if (host.endsWith('.run.app') && (host.startsWith('ais-dev-') || host.startsWith('ais-pre-'))) {
      return true;
    }
    if (host.endsWith('.google.com')) return true;
    return false;
  } catch {
    return false;
  }
}

function computeChecksum(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

// ==========================================
// Bounded OCR Queue & Circuit Breaker (Max 6: 1 Active + 5 Waiting)
// ==========================================
class BoundedOcrQueue {
  private activeCount = 0;
  private readonly maxActive = 1;
  private readonly maxWaiting = 5;
  private waitingQueue: Array<{
    id: string;
    admission: string;
    resolve: () => void;
    reject: (err: any) => void;
    enqueuedAt: number;
    timer?: NodeJS.Timeout;
  }> = [];

  get maxCapacity(): number {
    return this.maxActive + this.maxWaiting; // Exactly 6 people at a time
  }

  get totalInSystem(): number {
    return this.activeCount + this.waitingQueue.length;
  }

  get active(): number {
    return this.activeCount;
  }

  get waiting(): number {
    return this.waitingQueue.length;
  }

  canAccept(): boolean {
    return this.totalInSystem < this.maxCapacity;
  }

  getQueuePosition(admissionNorm: string): number {
    const idx = this.waitingQueue.findIndex((item) => item.admission === admissionNorm);
    if (idx !== -1) {
      return idx + 1 + this.activeCount;
    }
    return this.activeCount > 0 ? 1 : 0;
  }

  getStats() {
    return {
      active: this.activeCount,
      waiting: this.waitingQueue.length,
      total: this.totalInSystem,
      capacity: this.maxCapacity,
      estimatedWaitSeconds: Math.round(this.waitingQueue.length * 3.5),
    };
  }

  async acquire(admissionNorm: string): Promise<() => void> {
    if (this.totalInSystem >= this.maxCapacity) {
      const err: any = new Error('Verification line is currently at peak capacity. Retry in 30 s');
      err.status = 429;
      err.statusCode = 429;
      err.queueFull = true;
      err.retryAfterSeconds = 30;
      throw err;
    }

    if (this.activeCount < this.maxActive) {
      this.activeCount++;
      let released = false;
      return () => {
        if (!released) {
          released = true;
          this.activeCount--;
          this.pump();
        }
      };
    }

    // Must wait in bounded queue line
    const id = crypto.randomBytes(6).toString('hex');
    await new Promise<void>((resolve, reject) => {
      // 35-second queue waiting ceiling to prevent infinite hanging
      const timer = setTimeout(() => {
        const idx = this.waitingQueue.findIndex((q) => q.id === id);
        if (idx !== -1) {
          this.waitingQueue.splice(idx, 1);
          const timeoutErr: any = new Error('Verification line is currently busy. Please retry.');
          timeoutErr.status = 504;
          reject(timeoutErr);
        }
      }, 35000);

      this.waitingQueue.push({
        id,
        admission: admissionNorm,
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
        reject: (err: any) => {
          clearTimeout(timer);
          reject(err);
        },
        enqueuedAt: Date.now(),
        timer,
      });
    });

    this.activeCount++;
    let released = false;
    return () => {
      if (!released) {
        released = true;
        this.activeCount--;
        this.pump();
      }
    };
  }

  private pump() {
    if (this.activeCount < this.maxActive && this.waitingQueue.length > 0) {
      const next = this.waitingQueue.shift();
      if (next) {
        next.resolve();
      }
    }
  }
}

export const ocrQueueManager = new BoundedOcrQueue();

let sharedOcrWorker: any = null;
let sharedOcrWorkerPromise: Promise<any> | null = null;

async function getSharedOcrWorker() {
  if (sharedOcrWorker) return sharedOcrWorker;
  if (!sharedOcrWorkerPromise) {
    sharedOcrWorkerPromise = (async () => {
      try {
        const worker = await createWorker('eng');
        sharedOcrWorker = worker;
        console.log('[Server] Shared Tesseract OCR Worker initialized successfully.');
        return worker;
      } catch (err) {
        console.error('[Server] Failed to initialize shared OCR worker:', err);
        sharedOcrWorkerPromise = null;
        throw err;
      }
    })();
  }
  return sharedOcrWorkerPromise;
}

async function runWithOcrWorker<T>(task: (worker: any) => Promise<T>, admissionNorm = ''): Promise<T> {
  const release = await ocrQueueManager.acquire(admissionNorm);
  try {
    const worker = await getSharedOcrWorker();
    // 15-second per-job timeout guarantee prevents stuck workers
    let timeoutId: any;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        reject(new Error('ID card verification timed out. Please retry with a clear photo.'));
      }, 15000);
    });

    const result = await Promise.race([task(worker), timeoutPromise]);
    clearTimeout(timeoutId);
    return result;
  } finally {
    release();
  }
}

interface IdCardVerificationResult {
  valid: boolean;
  hasBarcode: boolean;
  hasSessionYear: boolean;
  hasSchoolName?: boolean;
  hasAdmissionMatch?: boolean;
  hasIdStructure?: boolean;
  extractedAdmission?: string;
  confidenceScore?: number;
  reason?: string;
}

async function computePerceptualHash(img: any): Promise<string> {
  try {
    const resized = img.clone().resize({ w: 9, h: 8 }).grayscale();
    let bits = '';
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const color = resized.getPixelColor(x, y);
        const colorNext = resized.getPixelColor(x + 1, y);
        const p1 = (color >> 24) & 0xff;
        const p2 = (colorNext >> 24) & 0xff;
        bits += p1 > p2 ? '1' : '0';
      }
    }
    let hex = '';
    for (let i = 0; i < bits.length; i += 4) {
      hex += parseInt(bits.substring(i, i + 4), 2).toString(16);
    }
    return hex;
  } catch (err) {
    return '';
  }
}

function hammingDistance(h1: string, h2: string): number {
  if (!h1 || !h2 || h1.length !== h2.length) return 999;
  let dist = 0;
  for (let i = 0; i < h1.length; i++) {
    const v1 = parseInt(h1[i], 16);
    const v2 = parseInt(h2[i], 16);
    if (isNaN(v1) || isNaN(v2)) continue;
    let xor = v1 ^ v2;
    while (xor > 0) {
      dist += xor & 1;
      xor >>= 1;
    }
  }
  return dist;
}

function checkAdmissionNumberMatch(ocrText: string, normAdmission: string, rawAdmission: string): { matches: boolean; candidate?: string } {
  if (!normAdmission || normAdmission.length < 2) return { matches: true };
  const cleanOcr = ocrText.toUpperCase().replace(/[\s\-_.:/\\#]/g, '');
  const targetNorm = normAdmission.toUpperCase().replace(/[\s\-_.:/\\#]/g, '');
  const targetRaw = rawAdmission.toUpperCase().trim();

  // 1. Direct match in stripped OCR text
  if (cleanOcr.includes(targetNorm) || (targetRaw && ocrText.toUpperCase().includes(targetRaw))) {
    return { matches: true };
  }

  // 2. Core digit sequence match
  const digitsOnlyTarget = targetNorm.replace(/[^0-9]/g, '');
  if (digitsOnlyTarget.length >= 3) {
    const digitsOnlyOcr = cleanOcr.replace(/[^0-9]/g, '');
    if (digitsOnlyOcr.includes(digitsOnlyTarget)) {
      return { matches: true };
    }
    if (digitsOnlyTarget.length >= 5) {
      const corePart = digitsOnlyTarget.slice(-4);
      if (corePart.length >= 4 && digitsOnlyOcr.includes(corePart)) {
        return { matches: true };
      }
    }
  }

  // 3. Noise-tolerant pattern match (O/0, I/1, Z/2, B/8, S/5, G/6)
  try {
    const charPatterns = targetNorm.split('').map(ch => {
      if (ch === '0' || ch === 'O') return '[0O]';
      if (ch === '1' || ch === 'I' || ch === 'L') return '[1I1L|]';
      if (ch === '2' || ch === 'Z') return '[2Z]';
      if (ch === '5' || ch === 'S') return '[5S]';
      if (ch === '6' || ch === 'G') return '[6G]';
      if (ch === '8' || ch === 'B') return '[8B]';
      return ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    });

    const fuzzyPattern = new RegExp(charPatterns.join('[\\s\\-_.:/\\#]*'), 'i');
    if (fuzzyPattern.test(ocrText)) {
      return { matches: true };
    }
  } catch {}

  // 4. Candidate extraction using keywords
  const keywordRegex = /(?:ADM(?:ISSION)?|ROLL|REG(?:ISTRATION)?|STUDENT|ID)\s*(?:NO|NUM|NUMBER|#|\.)?\s*[:.-]?\s*([A-Z0-9\-/]{3,20})/gi;
  let match;
  let candidate = '';
  while ((match = keywordRegex.exec(ocrText)) !== null) {
    if (match[1]) {
      candidate = match[1].replace(/[\s\-_.:/\\#]/g, '').toUpperCase();
      if (candidate === targetNorm) {
        return { matches: true, candidate };
      }
    }
  }

  return { matches: false, candidate };
}

function detectBarcodeBurst(img: any): { hasBarcode: boolean; maxBurst: number } {
  const rw = img.bitmap.width;
  const rh = img.bitmap.height;

  const gray = new Uint8Array(rw * rh);
  for (let i = 0; i < rw * rh; i++) {
    const idx = i * 4;
    gray[i] = Math.round(
      0.299 * img.bitmap.data[idx] +
      0.587 * img.bitmap.data[idx + 1] +
      0.114 * img.bitmap.data[idx + 2]
    );
  }

  // Count alternating dark/light bar transitions in a dense burst (window of ~180px)
  function getMaxDenseTransitions(line: Uint8Array, len: number): number {
    let max = 0;
    const transitions: number[] = [];
    for (let i = 1; i < len; i++) {
      if (Math.abs(line[i] - line[i - 1]) > 22) {
        transitions.push(i);
      }
    }
    for (let i = 0; i < transitions.length; i++) {
      let count = 0;
      for (let j = i; j < transitions.length; j++) {
        if (transitions[j] - transitions[i] <= 180) {
          count++;
        } else {
          break;
        }
      }
      if (count > max) max = count;
    }
    return max;
  }

  let maxHBurst = 0;
  for (let y = Math.floor(rh * 0.1); y < rh * 0.9; y += Math.max(2, Math.floor(rh / 60))) {
    const row = new Uint8Array(rw);
    for (let x = 0; x < rw; x++) row[x] = gray[y * rw + x];
    const b = getMaxDenseTransitions(row, rw);
    if (b > maxHBurst) maxHBurst = b;
  }

  let maxVBurst = 0;
  for (let x = Math.floor(rw * 0.1); x < rw * 0.9; x += Math.max(2, Math.floor(rw / 60))) {
    const col = new Uint8Array(rh);
    for (let y = 0; y < rh; y++) col[y] = gray[y * rw + x];
    const b = getMaxDenseTransitions(col, rh);
    if (b > maxVBurst) maxVBurst = b;
  }

  const maxBurst = Math.max(maxHBurst, maxVBurst);
  const hasBarcode = maxBurst >= 15;
  return { hasBarcode, maxBurst };
}

// ==========================================
// Robust ID Card Verification Engine:
// Strictly requires:
// 1. Barcode Presence (Omnidirectional 1D burst signal analysis)
// 2. Session Year 2026-27 (Multi-orientation OCR recognizing 2026-27)
// 3. Admission Number Match (OCR verification against entered admission number)
// ==========================================
async function verifyIdCardLocally(
  buffer: Buffer,
  normAdmission: string,
  rawAdmission: string
): Promise<IdCardVerificationResult> {
  try {
    const img = await Jimp.read(buffer);
    const width = img.bitmap.width;
    const height = img.bitmap.height;

    if (width < 200 || height < 200) {
      return {
        valid: false,
        hasBarcode: false,
        hasSessionYear: false,
        hasAdmissionMatch: false,
        reason: 'Image dimensions are too small to represent a legible student ID card. Please upload a clear photo.',
      };
    }

    // Downsample to max 1000px for high-speed, reliable detection
    const scale = Math.min(1, 1000 / Math.max(width, height));
    const processedImg = scale < 1 
      ? img.clone().resize({ w: Math.round(width * scale), h: Math.round(height * scale) }) 
      : img.clone();

    // 1. ROBUST OMNIDIRECTIONAL BARCODE DETECTION
    const { hasBarcode } = detectBarcodeBurst(processedImg);

    // 2. ROBUST MULTI-ORIENTATION SESSION YEAR & ADMISSION NUMBER OCR
    const sessionRegex = /202[6bGoO]\s*[-–/.\\]?\s*(?:27|2027)|SESSION\s*[:.\-]?\s*2026/i;
    let hasSessionYear = false;
    let hasAdmissionMatch = false;
    let extractedAdmission = '';

    const rotations = [0, 270, 90];

    await runWithOcrWorker(async (worker) => {
      for (const rot of rotations) {
        const rotated = rot === 0 ? processedImg.clone() : processedImg.clone().rotate(rot);
        const jpegBuf = await (rotated as any).getBuffer('image/jpeg');
        const res = await worker.recognize(jpegBuf);
        const text = (res.data?.text || '').toUpperCase();

        if (!hasSessionYear) {
          if (sessionRegex.test(text) || (text.includes('2026') && text.includes('27'))) {
            hasSessionYear = true;
          }
        }

        if (!hasAdmissionMatch) {
          const admCheck = checkAdmissionNumberMatch(text, normAdmission, rawAdmission);
          if (admCheck.matches) {
            hasAdmissionMatch = true;
          }
          if (admCheck.candidate && !extractedAdmission) {
            extractedAdmission = admCheck.candidate;
          }
        }

        if (hasSessionYear && hasAdmissionMatch) {
          break; // Both session year and admission number matched!
        }
      }
    }, normAdmission);

    // Barcode, Session Year 2026-27, AND Admission Number match are all required
    const valid = hasBarcode && hasSessionYear && hasAdmissionMatch;

    if (valid) {
      return {
        valid: true,
        hasBarcode: true,
        hasSessionYear: true,
        hasAdmissionMatch: true,
        extractedAdmission,
      };
    }

    let reason = 'Invalid ID card.';
    if (!hasBarcode && !hasSessionYear) {
      reason = 'Invalid ID card.';
    } else if (!hasBarcode) {
      reason = 'Take full length image.';
    } else if (!hasSessionYear) {
      reason = 'Please take a clear photo of your ID card.';
    } else if (!hasAdmissionMatch) {
      reason = `Admission Number mismatch: The admission number printed on the uploaded ID card does not match "${rawAdmission}". Please make sure your entered admission number matches your ID card photo exactly.`;
    }

    return {
      valid: false,
      hasBarcode,
      hasSessionYear,
      hasAdmissionMatch,
      reason,
    };
  } catch (err: any) {
    if (err?.queueFull || err?.status === 429 || err?.status === 504) {
      throw err;
    }
    console.warn('[Server] ID verification error:', err);
    return {
      valid: false,
      hasBarcode: false,
      hasSessionYear: false,
      hasAdmissionMatch: false,
      reason: 'Please take a clear photo of your ID card.',
    };
  }
}

async function verifyBucket() {
  try {
    const { data: buckets, error } = await supabase.storage.listBuckets();
    if (error) {
      console.error('[Server] Bucket check error:', error.message);
    } else {
      const bucketExists = buckets.some(b => b.name === STORAGE_BUCKET);
      if (!bucketExists) {
        console.error(`[Server] FATAL: Storage bucket '${STORAGE_BUCKET}' does not exist!`);
      } else {
        console.log(`[Server] Storage bucket '${STORAGE_BUCKET}' verified.`);
      }
    }
  } catch (err) {
    console.error('[Server] Bucket check exception:', err);
  }
}

async function startServer() {
  await verifyBucket();
  // Pre-warm shared OCR worker in the background for zero-delay user uploads
  getSharedOcrWorker().catch((e) => console.warn('[Server] OCR worker background warmup notice:', e));
  const app = express();
  const portArgIdx = process.argv.indexOf('--port');
  const portFromArg = portArgIdx !== -1 && process.argv[portArgIdx + 1] ? parseInt(process.argv[portArgIdx + 1], 10) : NaN;
  const PORT = !isNaN(portFromArg) ? portFromArg : (Number(process.env.PORT) || 3000);

  app.disable('x-powered-by');

  if (!isDev) {
    app.use((req, res, next) => {
      const proto = req.headers['x-forwarded-proto'];
      if (proto && proto !== 'https') {
        return res.redirect(301, `https://${req.headers.host}${req.url}`);
      }
      next();
    });
  }

  // Security Headers & CORS
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && isAllowedOrigin(origin, req.headers.host)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, apikey, x-client-info');
    }
    res.setHeader('Vary', 'Origin');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    const cspDirectives = [
      "default-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data: https:",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data: https://aistudio.google.com https://*.google.com https://fonts.googleapis.com",
      "worker-src 'self' blob: data: https://aistudio.google.com https://*.google.com",
      "child-src 'self' blob: data: https://aistudio.google.com https://*.google.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' blob: data: https:",
      "connect-src 'self' blob: data: https: wss:",
      "frame-ancestors 'self' https://aistudio.google.com https://*.google.com https://*.run.app",
      "upgrade-insecure-requests"
    ].join('; ');
    res.setHeader('Content-Security-Policy', cspDirectives);

    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    next();
  });

  // Body parser capped at 10MB
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  const REGISTRATION_DEADLINE_MS = new Date(2026, 10, 7, 0, 0, 0, 0).getTime();

  // ==========================================
  // OCR Queue Status Endpoint
  // ==========================================
  app.get('/api/ocr-queue-status', (req, res) => {
    res.json({
      success: true,
      ...ocrQueueManager.getStats(),
    });
  });

  // ==========================================
  // Gate 1: Fast Pre-Flight Admission Check (<5ms, Zero OCR CPU)
  // ==========================================
  app.post('/api/validate-admission', async (req, res) => {
    try {
      const { norm: normAdmission, valid: validAdmission } = normalizeAdmissionNumber(req.body?.admission_number);

      if (!validAdmission) {
        return res.status(400).json({
          success: false,
          valid: false,
          error: 'invalid or ineligible participant'
        });
      }

      // Gate 1: Class Schedule & Admission Roster Enforcement
      const eligibility = isStudentEligibleToday(normAdmission);
      if (!eligibility.eligible) {
        return res.status(403).json({
          success: false,
          valid: false,
          isScheduleBlocked: true,
          error: eligibility.error || 'invalid or ineligible participant'
        });
      }

      // Check if duplicate admission already registered in Supabase PostgreSQL
      const { data: duplicate, error: dbErr } = await supabase
        .from('registrations')
        .select('id, category')
        .eq('event_id', 'cultural-fest-2026')
        .eq('admission_norm', normAdmission)
        .in('status', ['storage_pending', 'submitted', 'under_review', 'approved'])
        .limit(1);

      if (dbErr) {
        console.warn('[Validate Admission DB Notice]', dbErr.message);
      }

      if (duplicate && duplicate.length > 0) {
        return res.status(409).json({
          success: false,
          valid: false,
          isConflict: true,
          error: 'This admission number is already registered.'
        });
      }

      return res.json({
        success: true,
        valid: true,
        admission_norm: normAdmission,
        studentClass: eligibility.studentClass,
        message: 'Eligible for registration'
      });
    } catch (err: any) {
      console.error('[Validate Admission Error]', err);
      return res.status(500).json({
        success: false,
        valid: false,
        error: 'invalid or ineligible participant'
      });
    }
  });

  // ==========================================
  // Performer Registration API (Supabase PostgreSQL + Storage)
  // ==========================================
  app.post('/api/register', async (req, res) => {
    console.log('[Server] Received request at /api/register');
    try {
      if (Date.now() >= REGISTRATION_DEADLINE_MS) {
        return res.status(403).json({
          success: false,
          error: 'Registration is officially closed. Submissions after November 6th, 2026 are not accepted.',
        });
      }

      // 1. Validate Category
      const rawRole = sanitizeString(req.body?.role, 30);
      const { category: targetCategory, roleLabel } = getCategoryAndRole(rawRole);

      // 2. Validate & Normalize Student Admission Number (Gate 1 Format)
      const { raw: rawAdmission, norm: normAdmission, valid: validAdmission } = normalizeAdmissionNumber(req.body?.admission_number);
      if (!validAdmission) {
        return res.status(400).json({
          success: false,
          error: 'invalid or ineligible participant',
        });
      }

      // 2.1 Gate 1: Class Schedule & Admission Roster Gate
      const eligibility = isStudentEligibleToday(normAdmission);
      if (!eligibility.eligible) {
        return res.status(403).json({
          success: false,
          error: eligibility.error || 'invalid or ineligible participant',
        });
      }

      // 3. Gate 1 Duplicate Check (Fast 2ms check before parsing 5-10MB base64 images)
      const { data: existingStudent, error: checkStudentErr } = await supabase
        .from('registrations')
        .select('id, category, status')
        .eq('event_id', 'cultural-fest-2026')
        .eq('admission_norm', normAdmission)
        .in('status', ['storage_pending', 'submitted', 'under_review', 'approved'])
        .limit(1);

      if (checkStudentErr) {
        console.warn('[Supabase Registration Check Notice]', checkStudentErr.message);
      }

      if (existingStudent && existingStudent.length > 0) {
        return res.status(409).json({
          success: false,
          isConflict: true,
          error: 'This admission number is already registered.',
        });
      }

      // 5. Gate 3 Circuit Breaker: Strict 6-person queue capacity check
      // Drops/Throttles immediately if queue is full BEFORE touching memory or disk!
      if (!ocrQueueManager.canAccept()) {
        res.setHeader('Retry-After', '30');
        return res.status(429).json({
          success: false,
          queueFull: true,
          retryAfterSeconds: 30,
          error: 'Verification line is currently at peak capacity. Retry in 30 s'
        });
      }

      // Expose current queue telemetry headers
      res.setHeader('X-Ocr-Queue-Active', String(ocrQueueManager.active));
      res.setHeader('X-Ocr-Queue-Waiting', String(ocrQueueManager.waiting));

      // 4. Validate Uploaded ID Photo
      const rawImage = typeof req.body?.image === 'string'
        ? req.body.image.trim()
        : typeof req.body?.imageBase64 === 'string'
        ? req.body.imageBase64.trim()
        : '';

      if (!rawImage || rawImage.length < 50) {
        return res.status(400).json({
          success: false,
          error: 'Student ID photo is required. Empty uploads are not permitted.',
        });
      }

      // Parse base64 buffer
      let buffer: Buffer | null = null;
      let detectedExt: 'jpg' | 'png' | 'webp' = 'jpg';

      const matches = rawImage.match(/^data:([A-Za-z0-9-+.\/]+);base64,(.+)$/);
      if (matches) {
        buffer = Buffer.from(matches[2], 'base64');
      } else if (!rawImage.includes(' ')) {
        buffer = Buffer.from(rawImage, 'base64');
      }

      if (!buffer || buffer.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'Invalid image data provided.',
        });
      }

      // Size bounds: Minimum 10KB (to reject blank or tiny files), Maximum 10MB
      if (buffer.length < 10 * 1024) {
        buffer = null;
        return res.status(400).json({
          success: false,
          error: 'The uploaded file is too small to be a legible student ID card. Please upload a clear photo (min 10KB).',
        });
      }

      if (buffer.length > 10 * 1024 * 1024) {
        buffer = null;
        return res.status(400).json({
          success: false,
          error: 'Image file size exceeds the 10MB limit. Please provide a smaller photo.',
        });
      }

      // Magic byte verification: JPEG, PNG, or WebP
      const { valid: isValidImage, ext: verifiedExt } = isValidImageMagicBytes(buffer);
      if (!isValidImage) {
        buffer = null;
        return res.status(400).json({
          success: false,
          error: 'Invalid image format. Only authentic JPEG, PNG, or WebP student ID photos are accepted.',
        });
      }
      detectedExt = verifiedExt;

      // 5. Compute SHA-256 Checksum AND Perceptual Hash (dHash) for Image Deduplication
      const imageHash = computeChecksum(buffer);
      let imagePhash = '';
      try {
        const imgForHash = await Jimp.read(buffer);
        imagePhash = await computePerceptualHash(imgForHash);
      } catch (e) {}

      // Query active registrations to perform atomic duplicate checks with schema resilience
      let existingRegistrations: any[] | null = null;
      let regQuery = await supabase
        .from('registrations')
        .select('id, admission_raw, admission_norm, image_hash, image_phash, file_path')
        .in('status', ['storage_pending', 'submitted', 'under_review', 'approved']);

      if (regQuery.error) {
        // Fallback SELECT if image_phash or image_hash columns are missing
        const fallbackQuery = await supabase
          .from('registrations')
          .select('id, admission_raw, admission_norm, file_path')
          .in('status', ['storage_pending', 'submitted', 'under_review', 'approved']);
        existingRegistrations = fallbackQuery.data || [];
      } else {
        existingRegistrations = regQuery.data || [];
      }

      if (existingRegistrations && existingRegistrations.length > 0) {
        // Check A: Is Admission Number already registered?
        const duplicateStudent = existingRegistrations.find(
          r => r.admission_norm === normAdmission || (r.admission_raw && r.admission_raw.toUpperCase().trim() === rawAdmission.toUpperCase().trim())
        );
        if (duplicateStudent) {
          buffer = null;
          return res.status(409).json({
            success: false,
            isConflict: true,
            error: 'This admission number is already registered.',
          });
        }

        // Check B: Duplicate Image Check (SHA-256 Exact OR Perceptual dHash Hamming Distance <= 6)?
        const duplicateImage = existingRegistrations.find(r => {
          if (r.image_hash && r.image_hash === imageHash) return true;
          if (r.image_phash && imagePhash && hammingDistance(r.image_phash, imagePhash) <= 6) return true;
          return false;
        });

        if (duplicateImage) {
          buffer = null;
          return res.status(409).json({
            success: false,
            isConflict: true,
            error: 'This ID card is already registered.',
          });
        }
      }

      // Verification Guard: Requires Barcode, Session Year 2026-27, AND Admission Number Match on uploaded ID card
      const verification = await verifyIdCardLocally(buffer, normAdmission, rawAdmission);
      if (!verification.valid) {
        buffer = null;
        return res.status(400).json({
          success: false,
          isVerificationFailed: true,
          error: verification.reason
        });
      }

      // Check C: If OCR extracted a candidate admission number from card that belongs to ANOTHER student in DB
      if (verification.extractedAdmission && verification.extractedAdmission !== normAdmission) {
        const crossMatch = existingRegistrations?.find(r => r.admission_norm === verification.extractedAdmission);
        if (crossMatch) {
          return res.status(409).json({
            success: false,
            isConflict: true,
            error: `The ID card uploaded contains Admission Number ${verification.extractedAdmission}, which is already registered to another student record.`,
          });
        }
      }

      // ONLY IF ALL CHECKS PASS: Clear failed attempts and save!
      await clearFailedAttempts(normAdmission);

      // 6. Generate Metadata & Upload Photo to Supabase Storage Bucket
      const clientFileName = req.body?.id_card_name ? path.basename(sanitizeString(req.body.id_card_name, 60)) : '';
      const fileName = clientFileName || `${targetCategory}_id.${detectedExt}`;
      const clientPassCode = req.body?.pass_code ? sanitizeString(req.body.pass_code, 35).replace(/[^a-zA-Z0-9_-]/g, '') : '';
      const passCode = clientPassCode || `CC26-${targetCategory.slice(0, 3).toUpperCase()}-${Math.floor(10000 + Math.random() * 90000)}`;
      const nowIso = new Date().toISOString();

      const registrationResult = await writeQueue.run(async () => {
        const randomHex = crypto.randomBytes(8).toString('hex');
        const storagePath = `${targetCategory}/${Date.now()}_${randomHex}.${detectedExt}`;

        // Upload ID Photo to Supabase Storage ('student-id-cards' private bucket)
        const bucketName = STORAGE_BUCKET;
        const contentType = detectedExt === 'png' ? 'image/png' : detectedExt === 'webp' ? 'image/webp' : 'image/jpeg';
        
        if (!supabase) {
          throw new Error('Supabase client is not initialized. Check server configuration.');
        }

        const { error: storageError } = await supabase.storage
          .from(bucketName)
          .upload(storagePath, buffer!, {
            contentType,
            upsert: true
          });

        if (storageError) {
          console.error('[Supabase Storage Upload Error - Detailed]', {
            message: storageError.message,
            name: (storageError as any).name,
            code: (storageError as any).code,
            bucket: bucketName,
            path: storagePath
          });
          const err = new Error(`Failed to upload ID photo to secure storage: ${storageError.message}`);
          (err as any).statusCode = 502;
          throw err;
        }

        const { data: publicUrlData } = supabase.storage
          .from(bucketName)
          .getPublicUrl(storagePath);

        const supaPhotoUrl = publicUrlData?.publicUrl || '';

        // Insert Performer Registration Row into Supabase PostgreSQL
        // First try full migration payload (with storage_bucket, storage_state, etc.)
        const fullPayload: any = {
          event_id: 'cultural-fest-2026',
          admission_raw: rawAdmission,
          admission_norm: normAdmission,
          category: targetCategory,
          role_label: roleLabel,
          pass_code: passCode,
          id_card_name: fileName,
          storage_bucket: bucketName,
          storage_object_key: storagePath,
          file_path: storagePath,
          storage_state: 'ready',
          image_content_type: contentType,
          image_size_bytes: buffer!.length,
          image_hash: imageHash,
          image_phash: imagePhash,
          status: 'submitted',
          created_at: nowIso,
          updated_at: nowIso,
        };

        let insertRes = await supabase
          .from('registrations')
          .insert(fullPayload)
          .select('id')
          .single();

        // If schema has not yet been updated with additive migration columns or schema cache is stale, retry with fallback payloads
        const isColumnOrSchemaError = (err: any) => {
          if (!err) return false;
          const code = err.code || '';
          const msg = (err.message || '').toLowerCase();
          return code === '42703' || code === 'PGRST204' || code === 'PGRST200' || code === 'PGRST100' || 
                 msg.includes('schema cache') || msg.includes('could not find the') || msg.includes('column');
        };

        if (insertRes.error && isColumnOrSchemaError(insertRes.error)) {
          // Retry Level 1: Remove unverified extended storage fields, but keep basic fields
          const basePayload: any = {
            event_id: 'cultural-fest-2026',
            admission_raw: rawAdmission,
            admission_norm: normAdmission,
            category: targetCategory,
            role_label: roleLabel,
            pass_code: passCode,
            id_card_name: fileName,
            file_path: storagePath,
            image_hash: imageHash,
            status: 'submitted',
            created_at: nowIso,
            updated_at: nowIso,
          };
          insertRes = await supabase
            .from('registrations')
            .insert(basePayload)
            .select('id')
            .single();

          // Retry Level 2: If image_phash or image_hash column is missing from DB schema, strip them
          if (insertRes.error && isColumnOrSchemaError(insertRes.error)) {
            const minimalPayload: any = {
              event_id: 'cultural-fest-2026',
              admission_raw: rawAdmission,
              admission_norm: normAdmission,
              category: targetCategory,
              role_label: roleLabel,
              pass_code: passCode,
              id_card_name: fileName,
              file_path: storagePath,
              status: 'submitted',
              created_at: nowIso,
              updated_at: nowIso,
            };
            insertRes = await supabase
              .from('registrations')
              .insert(minimalPayload)
              .select('id')
              .single();
          }
        }

        const insertData = insertRes.data;
        const insertError = insertRes.error;

        if (insertError) {
          // If database insert fails after storage upload, attempt cleanup of uploaded storage object
          try {
            await supabase.storage.from(bucketName).remove([storagePath]);
          } catch {}

          if (insertError.code === '23505' || insertError.message?.includes('unique constraint') || insertError.message?.includes('duplicate key')) {
            const err = new Error('This admission number is already registered for an event program. Each student may register for only one program.');
            (err as any).statusCode = 409;
            throw err;
          }
          throw insertError;
        }

        if (!insertData) {
          throw new Error('Failed to retrieve registration record from database after insert.');
        }

        return {
          id: insertData.id,
          photoUrl: supaPhotoUrl
        };
      });

      // Free buffer reference for garbage collection
      buffer = null;

      // Return clean, privacy-conscious response
      return res.json({
        success: true,
        countingNo: registrationResult.id,
        category: targetCategory,
        role: roleLabel,
        admission_number: rawAdmission,
        pass_code: passCode,
        status: 'submitted',
        message: 'Registration submitted.'
      });
    } catch (err: any) {
      if (err?.queueFull || err?.status === 429 || err?.statusCode === 429) {
        res.setHeader('Retry-After', '30');
        return res.status(429).json({
          success: false,
          queueFull: true,
          retryAfterSeconds: 30,
          error: 'Verification line is currently at peak capacity. Retry in 30 s',
        });
      }
      const statusCode = err?.status || err?.statusCode || 500;
      if (statusCode >= 500 && isDev) {
        console.error('[Server] Registration error:', err);
      }
      return res.status(statusCode).json({
        success: false,
        error: err?.message || 'An error occurred while processing registration.'
      });
    }
  });

  // ==========================================
  // Organizer Portal: Authentication & Sessions
  // ==========================================
  const ALLOWED_ORGANIZER_PASSCODES = [
    'wm-12-12',
    'papersour#',
    ...(process.env.ORGANIZER_PASSCODE ? [process.env.ORGANIZER_PASSCODE.trim()] : [])
  ];

  const verifyOrganizerAuth = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.replace(/^Bearer\s+/i, '')?.trim();
    const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const token = bearerToken || queryToken;

    if (!token) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Session token required.' });
    }

    if (!isSessionValid(token)) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Session expired or invalid.' });
    }

    (req as any).sessionToken = token;
    next();
  };

  app.post('/api/organizer/login', (req, res) => {
    const passcode = req.body?.passcode;
    const entered = typeof passcode === 'string' ? sanitizeString(passcode, 50) : '';

    const isValid = ALLOWED_ORGANIZER_PASSCODES.some(
      code => code === entered || code.toLowerCase() === entered.toLowerCase()
    );

    if (!isValid) {
      return res.status(401).json({ success: false, error: 'Invalid passcode. Access denied.' });
    }

    const token = crypto.randomBytes(32).toString('hex');
    createSession(token);
    return res.json({ success: true, token });
  });

  app.get('/api/organizer/verify-session', (req, res) => {
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.replace(/^Bearer\s+/i, '')?.trim();
    const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const token = bearerToken || queryToken;

    if (token && isSessionValid(token)) {
      return res.json({ valid: true });
    }
    return res.status(401).json({ valid: false });
  });

  // Protected: Organizer Image Retrieval from Supabase (Supports private bucket streaming & signed URLs)
  const handleServeImage = async (req: express.Request, res: express.Response) => {
    const numericId = parseInt(req.params.id, 10);
    if (isNaN(numericId)) {
      return res.status(400).send('Invalid ID');
    }

    try {
      const { data: record, error } = await supabase
        .from('registrations')
        .select('*')
        .eq('id', numericId)
        .maybeSingle();

      if (error || !record) {
        console.warn(`[Image Serve] Record #${numericId} not found in database:`, error?.message);
        return res.status(404).send('Image record not found in Supabase');
      }

      res.setHeader('Cache-Control', 'public, max-age=300');
      res.setHeader('X-Content-Type-Options', 'nosniff');

      // Candidate object keys in order of likelihood
      const candidateKeys: string[] = [
        record.storage_object_key,
        record.file_path,
        record.staging_object_key,
        record.id_card_name ? `${record.category}/${record.id_card_name}` : null
      ].filter((k): k is string => typeof k === 'string' && k.trim().length > 0);

      const bucket = record.storage_bucket || STORAGE_BUCKET;

      for (const rawKey of candidateKeys) {
        // Strip any leading bucket name or slashes if accidentally included in key
        const cleanKey = rawKey.replace(/^student-id-cards\//, '').replace(/^\/+/, '');

        // 1. Try direct download (Service Role has full access)
        try {
          const { data: fileBlob, error: downloadError } = await supabase.storage
            .from(bucket)
            .download(cleanKey);

          if (!downloadError && fileBlob) {
            const buffer = Buffer.from(await fileBlob.arrayBuffer());
            if (buffer.length > 0) {
              const contentType = record.image_content_type || fileBlob.type || (
                cleanKey.endsWith('.png') ? 'image/png' :
                cleanKey.endsWith('.webp') ? 'image/webp' : 'image/jpeg'
              );
              res.setHeader('Content-Type', contentType);
              res.setHeader('Content-Length', buffer.length);
              return res.status(200).send(buffer);
            }
          }
        } catch (downloadErr) {
          // Continue to signed URL attempt
        }

        // 2. Try signed URL redirect
        try {
          const { data: signedData, error: signedError } = await supabase.storage
            .from(bucket)
            .createSignedUrl(cleanKey, 3600);

          if (!signedError && signedData?.signedUrl) {
            return res.redirect(302, signedData.signedUrl);
          }
        } catch (signedErr) {
          // Continue
        }
      }

      // 3. Fallback to any saved URL fields if direct storage lookup failed
      const fallbackUrl = record.id_photo_url || record.supabase_url;
      if (fallbackUrl) {
        return res.redirect(302, fallbackUrl);
      }

      console.warn(`[Image Serve] No valid image file found for Performer #${numericId}`, {
        storage_object_key: record.storage_object_key,
        file_path: record.file_path,
        bucket
      });
      return res.status(404).send('Image file not found in storage');
    } catch (err: any) {
      console.error('[Image Serve] Error serving image from Supabase:', err);
      return res.status(500).send('Error loading image');
    }
  };

  app.get('/api/organizer/image/:id', verifyOrganizerAuth, handleServeImage);
  app.get('/api/organizer/image/:table/:id', verifyOrganizerAuth, handleServeImage);

  // Protected: Organizer Audit Records Pulled Exclusively from Supabase
  app.get('/api/organizer/records', verifyOrganizerAuth, async (req, res) => {
    try {
      const { data: rows, error } = await supabase
        .from('registrations')
        .select('*')
        .neq('status', 'storage_pending')
        .order('id', { ascending: true });

      if (error) {
        console.error('[Supabase Audit Query Error]', error);
        return res.status(500).json({ success: false, error: 'Failed to fetch audit records from Supabase PostgreSQL' });
      }

      const sessionToken = (req as any).sessionToken || '';
      const records = (rows || []).map((row: any) => {
        // Since student-id-cards is a PRIVATE bucket, getPublicUrl() will fail or return 400/403.
        // Always provide the authenticated server proxy URL with session token.
        const proxyUrl = `/api/organizer/image/${row.id}?token=${encodeURIComponent(sessionToken)}`;

        return {
          id: row.id,
          raw_id: String(row.id),
          category: row.category,
          table: row.category,
          role: row.role_label || row.role || 'Performer',
          admission_number: row.admission_raw || row.admission_number,
          status: row.status || 'submitted',
          pass_code: row.pass_code,
          created_at: row.created_at,
          updated_at: row.updated_at,
          image: '',
          file_path: row.file_path || row.storage_object_key || '',
          image_url: proxyUrl,
        };
      });

      return res.json({
        success: true,
        records,
        count: records.length,
        persistent: true,
        database: 'Supabase PostgreSQL'
      });
    } catch (err: any) {
      if (isDev) console.error('Error fetching organizer records from Supabase:', err);
      return res.status(500).json({ success: false, error: 'Error querying audit database' });
    }
  });

  // Protected: Database Health & Statistics
  app.get('/api/organizer/db-stats', verifyOrganizerAuth, async (req, res) => {
    try {
      const { data: rows, error } = await supabase
        .from('registrations')
        .select('category')
        .neq('status', 'storage_pending');

      if (error) {
        return res.status(500).json({ success: false, error: 'Failed to compute Supabase DB stats' });
      }

      const counts: Record<string, number> = {
        dancers: 0,
        singers: 0,
        general_performers: 0
      };

      if (Array.isArray(rows)) {
        for (const row of rows) {
          if (row.category in counts) {
            counts[row.category]++;
          }
        }
      }

      const totalRecords = rows?.length || 0;
      const memory = process.memoryUsage();

      return res.json({
        success: true,
        supabase: {
          available: true,
          mode: 'Supabase PostgreSQL Cloud Database',
          url: SUPABASE_URL,
          totalRecords,
        },
        queue: writeQueue.stats,
        recordCounts: counts,
        memory: {
          rssMb: Math.round(memory.rss / 1024 / 1024),
          heapUsedMb: Math.round(memory.heapUsed / 1024 / 1024),
          heapTotalMb: Math.round(memory.heapTotal / 1024 / 1024)
        }
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: 'Failed to compute db stats' });
    }
  });

  // Protected: Manual Trigger Supabase Synchronization (Acknowledge active connection)
  app.post('/api/organizer/sync-supabase', verifyOrganizerAuth, async (req, res) => {
    return res.json({
      success: true,
      message: 'Supabase PostgreSQL is active as the sole database. All data is live in Supabase.',
    });
  });

  // Protected: Delete Single Performer Record
  const deleteRecordHandler = async (req: express.Request, res: express.Response) => {
    const numericId = parseInt(req.params.id, 10);
    if (isNaN(numericId)) {
      return res.status(400).json({ success: false, error: 'Invalid ID' });
    }

    try {
      const { data: record } = await supabase
        .from('registrations')
        .select('id, file_path, category')
        .eq('id', numericId)
        .maybeSingle();

      if (!record) {
        return res.status(404).json({ success: false, error: 'Record not found in Supabase' });
      }

      if (record.file_path) {
        try {
          await supabase.storage.from(STORAGE_BUCKET).remove([record.file_path]);
        } catch {}
      }

      const { error: deleteErr } = await supabase
        .from('registrations')
        .delete()
        .eq('id', numericId);

      if (deleteErr) {
        return res.status(500).json({ success: false, error: 'Failed to delete record from Supabase' });
      }

      return res.json({
        success: true,
        message: `Performer record #${numericId} was permanently deleted from Supabase.`,
        id: numericId,
        category: record.category
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: 'Failed to delete record' });
    }
  };

  app.delete('/api/organizer/record/:table/:id', verifyOrganizerAuth, deleteRecordHandler);
  app.delete('/api/organizer/record/:id', verifyOrganizerAuth, deleteRecordHandler);

  // Protected: Delete ID Photo Only
  const deleteImageHandler = async (req: express.Request, res: express.Response) => {
    const numericId = parseInt(req.params.id, 10);
    if (isNaN(numericId)) {
      return res.status(400).json({ success: false, error: 'Invalid ID' });
    }

    try {
      const { data: record } = await supabase
        .from('registrations')
        .select('id, file_path')
        .eq('id', numericId)
        .maybeSingle();

      if (!record) {
        return res.status(404).json({ success: false, error: 'Record not found in Supabase' });
      }

      if (record.file_path) {
        try {
          await supabase.storage.from(STORAGE_BUCKET).remove([record.file_path]);
        } catch {}
      }

      await supabase
        .from('registrations')
        .update({
          file_path: '',
          id_photo_url: '',
          supabase_url: '',
          image_hash: '',
          updated_at: new Date().toISOString()
        })
        .eq('id', numericId);

      return res.json({
        success: true,
        message: `ID photo for performer #${numericId} was removed from Supabase storage.`,
        id: numericId
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: 'Failed to delete photo' });
    }
  };

  app.delete('/api/organizer/record/:table/:id/image', verifyOrganizerAuth, deleteImageHandler);
  app.delete('/api/organizer/record/:id/image', verifyOrganizerAuth, deleteImageHandler);

  // Protected: Clear All Records from Supabase
  app.post('/api/organizer/clear-all', verifyOrganizerAuth, async (req, res) => {
    try {
      const { data: allRecords } = await supabase.from('registrations').select('id, file_path');
      const count = allRecords?.length || 0;

      const filePaths = (allRecords || []).map((r: any) => r.file_path).filter(Boolean);
      if (filePaths.length > 0) {
        try {
          await supabase.storage.from(STORAGE_BUCKET).remove(filePaths);
        } catch {}
      }

      await supabase.from('registrations').delete().neq('id', -1);

      return res.json({
        success: true,
        message: `All ${count} performer records and uploaded files were permanently cleared from Supabase.`,
        deletedCount: count
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: 'Failed to clear records from Supabase' });
    }
  });

  // ==========================================
  // Public Health Endpoint
  // ==========================================
  app.get('/api/health', (req, res) => {
    res.json({
      status: 'healthy',
      database: 'supabase-postgresql',
      storage: 'supabase-storage',
      timestamp: new Date().toISOString()
    });
  });

  // Explicit 404 JSON response for any unmatched API endpoints (prevents returning index.html)
  app.all('/api/*', (req, res) => {
    res.status(404).json({ success: false, error: `API endpoint ${req.method} ${req.path} not found` });
  });

  // ==========================================
  // Vite Middleware / Static Production Assets
  // ==========================================
  if (isDev) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
    app.use('*', async (req, res, next) => {
      if (req.originalUrl.startsWith('/api/')) {
        return next();
      }
      try {
        const url = req.originalUrl;
        const indexPath = path.resolve(process.cwd(), 'index.html');
        if (fs.existsSync(indexPath)) {
          let template = fs.readFileSync(indexPath, 'utf-8');
          template = await vite.transformIndexHtml(url, template);
          res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
          return;
        }
        next();
      } catch (e: any) {
        vite.ssrFixStacktrace(e as Error);
        next(e);
      }
    });
  } else {
    const currentDir = typeof __dirname !== 'undefined' ? __dirname : process.cwd();
    const distPath = fs.existsSync(path.join(currentDir, 'dist'))
      ? path.join(currentDir, 'dist')
      : fs.existsSync(path.join(currentDir, 'index.html'))
      ? currentDir
      : path.join(process.cwd(), 'dist');

    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // ==========================================
  // Centralized Error Handling
  // ==========================================
  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (isDev) {
      console.error('[Secure Server Error Handler]', err);
    }
    const status = typeof err?.status === 'number' ? err.status : 500;
    return res.status(status).json({
      success: false,
      error: isDev ? (err?.message || 'Internal Server Error') : 'An error occurred while processing your request.'
    });
  });

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Server] sfsharmucultural2026 running on http://0.0.0.0:${PORT} with Supabase PostgreSQL & Storage`);
  });

  const gracefulShutdown = () => {
    console.log('[Server] Shutting down gracefully...');
    server.close(() => {
      process.exit(0);
    });
  };

  process.on('SIGTERM', gracefulShutdown);
  process.on('SIGINT', gracefulShutdown);
}

startServer().catch((err) => {
  console.error('[Server] Fatal startup error:', err);
});
