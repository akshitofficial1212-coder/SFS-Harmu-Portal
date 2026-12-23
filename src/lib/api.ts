/**
 * Client API Client for 2026 Cultural Celebration
 * 
 * Strict Frontend-Backend-Database Isolation:
 * - No database connection keys or URLs in the client
 * - No hardcoded passcodes or hints
 * - All mutations and queries routed securely through /api/* proxy endpoints
 */

export interface AuditRecord {
  id: number;
  raw_id?: string;
  category?: string;
  role: string;
  table?: string;
  admission_number?: string;
  image?: string;
  file_path?: string;
  preview_url?: string;
  image_url?: string;
  status?: string;
  pass_code?: string;
  created_at?: string;
  updated_at?: string;
  supabase_synced?: boolean | number;
  supabase_url?: string;
  synced_at?: string;
}

export type RoleType = 'Dancer' | 'Singer' | 'General Performer';
export type TableName = 'dancers' | 'singers' | 'general_performers';

export function getTargetTableName(role: string): TableName {
  const normalized = (role || '').toLowerCase().trim();
  if (normalized.includes('dance')) return 'dancers';
  if (normalized.includes('sing')) return 'singers';
  return 'general_performers';
}

/**
 * Compresses an uploaded image file on the client to an optimized Base64 data URL.
 * Preserves EXIF orientation on mobile cameras (iOS / Android) and caps dimensions at 1280px.
 */
export async function convertFileToBase64(
  file: File,
  maxWidth = 1280,
  maxHeight = 1280,
  quality = 0.82
): Promise<string> {
  if (typeof window === 'undefined' || !file) {
    throw new Error('Invalid file conversion request.');
  }

  const calculateDimensions = (srcWidth: number, srcHeight: number) => {
    let width = srcWidth;
    let height = srcHeight;
    if (width > maxWidth || height > maxHeight) {
      if (width > height) {
        height = Math.round((height * maxWidth) / width);
        width = maxWidth;
      } else {
        width = Math.round((width * maxHeight) / height);
        height = maxHeight;
      }
    }
    return { width: Math.max(1, width), height: Math.max(1, height) };
  };

  // Modern createImageBitmap with camera orientation detection
  if (typeof window.createImageBitmap === 'function') {
    try {
      let bitmap: ImageBitmap | null = null;
      try {
        bitmap = await window.createImageBitmap(file, { imageOrientation: 'from-image' });
      } catch {
        bitmap = await window.createImageBitmap(file);
      }

      if (bitmap && bitmap.width > 0 && bitmap.height > 0) {
        const { width, height } = calculateDimensions(bitmap.width, bitmap.height);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (ctx) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(bitmap, 0, 0, width, height);
          bitmap.close();
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          if (dataUrl && dataUrl.length > 100) {
            return dataUrl;
          }
        }
        bitmap.close();
      }
    } catch {
      // Fall through to Image element
    }
  }

  // Fallback: HTMLImageElement with Blob Object URL
  return new Promise((resolve, reject) => {
    let objectUrl = '';
    try {
      objectUrl = URL.createObjectURL(file);
    } catch {
      objectUrl = '';
    }

    if (!objectUrl) {
      const reader = new FileReader();
      reader.onload = () => resolve((reader.result as string) || '');
      reader.onerror = () => reject(new Error('Failed to read image file'));
      reader.readAsDataURL(file);
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';

    const cleanupAndResolve = (dataUrl: string) => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {}
      resolve(dataUrl);
    };

    img.onload = () => {
      try {
        const srcW = img.naturalWidth || img.width || 1280;
        const srcH = img.naturalHeight || img.height || 720;
        const { width, height } = calculateDimensions(srcW, srcH);

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (ctx) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          if (dataUrl && dataUrl.length > 100) {
            cleanupAndResolve(dataUrl);
            return;
          }
        }
      } catch {}

      const reader = new FileReader();
      reader.onload = () => cleanupAndResolve((reader.result as string) || '');
      reader.onerror = () => cleanupAndResolve('');
      reader.readAsDataURL(file);
    };

    img.onerror = () => {
      const reader = new FileReader();
      reader.onload = () => cleanupAndResolve((reader.result as string) || '');
      reader.onerror = () => cleanupAndResolve('');
      reader.readAsDataURL(file);
    };

    img.src = objectUrl;
  });
}

/**
 * Registers a performer and uploads their ID card directly through the backend server.
 * The server handles disk persistence and SQLite database indexing.
 */
export async function saveRegistration(record: {
  role: string;
  admissionNumber: string;
  file?: File | null;
  imageBase64?: string;
  registrationId?: string;
}) {
  const tableName = getTargetTableName(record.role);

  let imageBase64 = (record.imageBase64 || '').trim();
  if (!imageBase64 && record.file) {
    try {
      imageBase64 = await convertFileToBase64(record.file);
    } catch (err) {
      console.warn('Failed to convert file to base64:', err);
    }
  }

  if (!imageBase64) {
    throw new Error('Image data is missing or corrupted. Please capture or select your ID photo again.');
  }

  const rawAdmission = (record.admissionNumber || '').trim();
  if (!rawAdmission) {
    throw new Error('Please enter your School Admission Number.');
  }

  let fileName = record.file ? record.file.name : `${tableName}_id.jpg`;
  if (!fileName || fileName === 'image.jpg' || fileName === 'image.jpeg' || fileName === 'image.png') {
    fileName = `${record.role.toLowerCase().replace(/\s+/g, '_')}_${Date.now()}.jpg`;
  }

  const passCode = record.registrationId;

  const res = await fetch('/api/register', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      role: record.role,
      admission_number: rawAdmission,
      image: imageBase64,
      pass_code: passCode,
      id_card_name: fileName,
    }),
  });

  let data: any = {};
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    data = await res.json().catch(() => ({}));
  } else {
    const rawText = await res.text().catch(() => '');
    if (!res.ok) {
      throw new Error(`Server error (${res.status}): ${rawText.slice(0, 150) || 'Unexpected server response.'}`);
    }
  }

  if (!res.ok) {
    const err = new Error(data.error || `Registration failed with status HTTP ${res.status}`);
    (err as any).attempts = data.attempts;
    (err as any).attemptsRemaining = data.attemptsRemaining;
    (err as any).isLocked = data.isLocked;
    (err as any).isVerificationFailed = data.isVerificationFailed;
    (err as any).isConflict = data.isConflict || res.status === 409;
    (err as any).queueFull = !!data.queueFull || (res.status === 429 && (data.error?.includes('capacity') || data.retryAfterSeconds));
    (err as any).retryAfterSeconds = data.retryAfterSeconds || 30;
    (err as any).status = res.status;
    throw err;
  }

  return {
    success: true,
    isDuplicate: !!data.isDuplicate,
    table: data.table || tableName,
    category: data.category || (tableName === 'dancers' ? 'dancer' : tableName === 'singers' ? 'singer' : 'general_performer'),
    countingNo: Number(data.countingNo || 1),
    pass_code: data.pass_code,
    admission_number: data.admission_number || rawAdmission,
    status: data.status || 'submitted',
    savedToDb: true,
    previewUrl: data.previewUrl || '',
    imageUrl: data.imageUrl || '',
    image: imageBase64,
  };
}

/**
 * Organizer authentication via backend server.
 * Returns an authenticated session token upon successful validation.
 */
export async function organizerLogin(passcode: string): Promise<string> {
  const res = await fetch('/api/organizer/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: passcode.trim() }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) {
    throw new Error(data.error || 'Invalid passcode. Access denied.');
  }

  return data.token;
}

/**
 * Fetches all registered performers and audit records from the backend database.
 */
export async function fetchAuditRecords(token: string): Promise<AuditRecord[]> {
  const res = await fetch('/api/organizer/records', {
    headers: {
      'Authorization': `Bearer ${token}`,
    },
  });

  if (!res.ok) {
    if (res.status === 401) {
      throw new Error('UNAUTHORIZED');
    }
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `Server returned error (${res.status})`);
    }
    throw new Error(`Failed to load audit records (HTTP ${res.status})`);
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    // If an HTML fallback page was returned (e.g. during server startup/restart), treat gracefully
    throw new Error('Server returned unexpected HTML response instead of JSON. Server may still be starting.');
  }

  const data = await res.json();
  if (Array.isArray(data.records)) {
    return data.records;
  }
  return [];
}

/**
 * Permanently deletes a single record and unlinks its image file from disk.
 * Subsequent records are automatically re-indexed sequentially (1, 2, 3...).
 */
export async function deleteAuditRecord(
  token: string,
  table: string,
  id: number
): Promise<{ success: boolean; message: string; table: string; id: number }> {
  const res = await fetch(`/api/organizer/record/${table}/${id}`, {
    method: 'DELETE',
    headers: {
      'Authorization': `Bearer ${token}`,
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) throw new Error('UNAUTHORIZED');
    throw new Error(data.error || 'Failed to delete record');
  }

  return data;
}

/**
 * Deletes specifically the stored ID photo for a performer while retaining the candidate row.
 */
export async function deleteAuditImage(
  token: string,
  table: string,
  id: number
): Promise<{ success: boolean; message: string; table: string; id: number }> {
  const res = await fetch(`/api/organizer/record/${table}/${id}/image`, {
    method: 'DELETE',
    headers: {
      'Authorization': `Bearer ${token}`,
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) throw new Error('UNAUTHORIZED');
    throw new Error(data.error || 'Failed to delete photo');
  }

  return data;
}

/**
 * Purges all database records and deletes uploaded files from disk storage.
 */
export async function clearAllAuditRecords(
  token: string
): Promise<{ success: boolean; message: string; deletedCount: number }> {
  const res = await fetch('/api/organizer/clear-all', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) throw new Error('UNAUTHORIZED');
    throw new Error(data.error || 'Failed to clear records');
  }

  return data;
}

/**
 * Manually triggers a background synchronization batch to Supabase Postgres & Storage.
 */
export async function triggerSupabaseSync(
  token: string
): Promise<{ success: boolean; syncedCount: number; errorsCount: number; message: string }> {
  const res = await fetch('/api/organizer/sync-supabase', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) throw new Error('UNAUTHORIZED');
    throw new Error(data.error || 'Failed to trigger Supabase sync');
  }

  return data;
}

export interface AdmissionValidationResult {
  valid: boolean;
  admission_norm?: string;
  attemptsRemaining?: number;
  attempts?: number;
  isConflict?: boolean;
  isLocked?: boolean;
  error?: string;
}

/**
 * Gate 1 Instant Admission Number Pre-Flight Check (<5ms, Zero OCR).
 * Validates format, check 5-attempt lockout, and checks duplicate against DB before image upload.
 */
export async function validateAdmissionNumber(admissionNumber: string): Promise<AdmissionValidationResult> {
  const clean = (admissionNumber || '').trim();
  if (!clean || clean.length < 3) {
    return {
      valid: false,
      error: 'invalid or ineligible participant'
    };
  }

  try {
    const res = await fetch('/api/validate-admission', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ admission_number: clean }),
    });

    const data = await res.json().catch(() => ({}));

    if (res.ok && data.valid) {
      return {
        valid: true,
        admission_norm: data.admission_norm,
        attempts: data.attempts || 0,
        attemptsRemaining: data.attemptsRemaining ?? 5,
      };
    }

    return {
      valid: false,
      isConflict: !!data.isConflict || res.status === 409,
      isLocked: !!data.isLocked || (res.status === 429 && !data.queueFull),
      attempts: data.attempts,
      attemptsRemaining: data.attemptsRemaining,
      error: data.error || 'invalid or ineligible participant',
    };
  } catch (err: any) {
    // If client network is offline or server unreachable during pre-check, allow graceful progression
    return {
      valid: true,
      error: undefined,
    };
  }
}

export interface OcrQueueStatus {
  active: number;
  waiting: number;
  total: number;
  capacity: number;
  estimatedWaitSeconds: number;
}

export async function getOcrQueueStatus(): Promise<OcrQueueStatus | null> {
  try {
    const res = await fetch('/api/ocr-queue-status');
    if (res.ok) {
      const data = await res.json();
      return {
        active: data.active ?? 0,
        waiting: data.waiting ?? 0,
        total: data.total ?? 0,
        capacity: data.capacity ?? 6,
        estimatedWaitSeconds: data.estimatedWaitSeconds ?? 0,
      };
    }
  } catch {}
  return null;
}
