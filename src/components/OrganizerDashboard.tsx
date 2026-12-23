import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ArrowLeft,
  Search,
  RefreshCw,
  Eye,
  Download,
  Flame,
  Mic,
  Theater,
  Lock,
  KeyRound,
  X,
  CheckCircle2,
  AlertCircle,
  Share2,
  Trash2,
  ImageIcon,
  Users,
  LayoutGrid,
  Table as TableIcon,
  Check,
  ExternalLink,
} from 'lucide-react';
import {
  AuditRecord,
  fetchAuditRecords,
  deleteAuditRecord,
  deleteAuditImage,
  clearAllAuditRecords,
  organizerLogin,
  triggerSupabaseSync,
} from '../lib/api';
import { copyToClipboard } from '../lib/shareUtils';
import { ShareModal } from './ShareModal';

interface OrganizerDashboardProps {
  onBackToApp: () => void;
}

type FilterRole = 'all' | 'dancers' | 'singers' | 'general_performers';

export function OrganizerDashboard({ onBackToApp }: OrganizerDashboardProps) {
  // Authentication state
  const [sessionToken, setSessionToken] = useState<string | null>(() => {
    return typeof window !== 'undefined' ? localStorage.getItem('cc_org_token') : null;
  });
  const [passcode, setPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // Data state
  const [records, setRecords] = useState<AuditRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [roleFilter, setRoleFilter] = useState<FilterRole>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [failedImageMap, setFailedImageMap] = useState<Record<number, boolean>>({});

  // Modal & Selection state
  const [selectedRecord, setSelectedRecord] = useState<AuditRecord | null>(null);
  const [recordToDelete, setRecordToDelete] = useState<{ record: AuditRecord; photoOnly: boolean } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [showClearAllModal, setShowClearAllModal] = useState(false);
  const [isClearingAll, setIsClearingAll] = useState(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // Notification feedback state (for unmistakable effect on delete/actions)
  const [notification, setNotification] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
    details?: string;
  } | null>(null);

  // Clear notification timer
  useEffect(() => {
    if (!notification) return;
    const timer = setTimeout(() => {
      setNotification(null);
    }, 5000);
    return () => clearTimeout(timer);
  }, [notification]);

  // Load records from authenticated API
  const loadRecords = useCallback(async (tokenToUse?: string) => {
    const token = tokenToUse || sessionToken;
    if (!token) return;

    setIsLoading(true);
    try {
      const data = await fetchAuditRecords(token);
      setRecords(data);
    } catch (err: any) {
      if (err?.message === 'UNAUTHORIZED') {
        localStorage.removeItem('cc_org_token');
        setSessionToken(null);
        setAuthError('Your session has expired. Please enter passcode again.');
      } else {
        console.warn('Failed to load audit records:', err);
      }
    } finally {
      setIsLoading(false);
    }
  }, [sessionToken]);

  // Verify session, load records on mount, and auto-poll every 5 seconds for real-time collective sync
  useEffect(() => {
    if (sessionToken) {
      loadRecords(sessionToken);
      const interval = setInterval(() => {
        loadRecords(sessionToken);
      }, 5000);
      return () => clearInterval(interval);
    }
  }, [sessionToken, loadRecords]);

  // Handle Login
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcode.trim()) return;

    setAuthError(null);
    setIsLoggingIn(true);

    try {
      const token = await organizerLogin(passcode.trim());
      localStorage.setItem('cc_org_token', token);
      setSessionToken(token);
      setPasscode('');
      await loadRecords(token);
      setNotification({
        type: 'success',
        message: 'Organizer session verified. Welcome to the audit portal.',
      });
    } catch (err: any) {
      setAuthError(err?.message || 'Invalid passcode. Access denied.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  // Handle Logout
  const handleLogout = () => {
    localStorage.removeItem('cc_org_token');
    setSessionToken(null);
    setRecords([]);
    setSelectedRecord(null);
    setNotification(null);
  };

  // Confirm and Execute Deletion (either entire record or photo only)
  const handleExecuteDelete = async () => {
    if (!recordToDelete || !sessionToken) return;

    const { record, photoOnly } = recordToDelete;
    setIsDeleting(true);
    setDeletingId(record.id);

    try {
      const tableKey = record.table || record.category || 'general_performers';

      if (photoOnly) {
        // Delete only the photo file from disk and database
        await deleteAuditImage(sessionToken, tableKey, record.id);

        // Optimistically update the record in state so user sees immediate change
        setRecords(prev =>
          prev.map(r =>
            r.id === record.id && (r.table === record.table || r.id === record.id)
              ? { ...r, image: '', file_path: '', image_url: '' }
              : r
          )
        );

        if (selectedRecord?.id === record.id) {
          setSelectedRecord(prev => prev ? { ...prev, image: '', file_path: '', image_url: '' } : null);
        }

        setNotification({
          type: 'success',
          message: `ID photo for Performer #${record.id} (${record.role}) was permanently deleted from storage.`,
          details: 'The performer registration entry remains active without an attached photo.',
        });
      } else {
        // Delete entire record and unlink file from disk
        await deleteAuditRecord(sessionToken, tableKey, record.id);

        // Optimistically remove record while preserving original database primary keys
        setRecords(prev => prev.filter(r => r.id !== record.id));

        if (selectedRecord?.id === record.id && selectedRecord?.table === record.table) {
          setSelectedRecord(null);
        }

        setNotification({
          type: 'success',
          message: `Performer #${record.id} (${record.role}) and associated ID photo were permanently deleted.`,
          details: 'Remaining records in this category were automatically re-indexed sequentially.',
        });
      }

      setRecordToDelete(null);
    } catch (err: any) {
      setNotification({
        type: 'error',
        message: err?.message || 'Failed to complete deletion request.',
      });
    } finally {
      setIsDeleting(false);
      setDeletingId(null);
    }
  };

  // Confirm and Execute Clear All Records
  const handleExecuteClearAll = async () => {
    if (!sessionToken) return;
    setIsClearingAll(true);

    try {
      const result = await clearAllAuditRecords(sessionToken);
      setRecords([]);
      setSelectedRecord(null);
      setShowClearAllModal(false);

      setNotification({
        type: 'success',
        message: `Database successfully purged. Removed ${result.deletedCount} records and all associated image files.`,
        details: 'The database is now completely clean and ready for fresh performer registrations.',
      });
    } catch (err: any) {
      setNotification({
        type: 'error',
        message: err?.message || 'Failed to clear database.',
      });
    } finally {
      setIsClearingAll(false);
    }
  };

  const [isSyncingSupabase, setIsSyncingSupabase] = useState(false);

  // Manual Trigger Supabase Synchronization Batch
  const handleTriggerSupabaseSync = async () => {
    if (!sessionToken) return;
    setIsSyncingSupabase(true);
    try {
      const result = await triggerSupabaseSync(sessionToken);
      await loadRecords();
      setNotification({
        type: 'success',
        message: 'Supabase Database & Storage Bucket sync completed.',
        details: result.message || 'Records and student ID photos are synchronized with Supabase.',
      });
    } catch (err: any) {
      setNotification({
        type: 'error',
        message: err?.message || 'Failed to sync with Supabase.',
      });
    } finally {
      setIsSyncingSupabase(false);
    }
  };

  // Export category records as AI/OCR-ready printable PDF
  const handleExportCategoryPdf = (cat: 'dancer' | 'singer' | 'general_performer' | 'dancers' | 'singers' | 'general_performers', title: string) => {
    const normCat = cat.replace(/s$/, '').toLowerCase();
    const categoryRecords = normCat === 'all' 
      ? records 
      : records.filter(r => (r.category || r.table || '').toLowerCase().startsWith(normCat));

    if (categoryRecords.length === 0) {
      setNotification({
        type: 'info',
        message: `No candidate records registered for ${title} yet.`,
        details: 'The PDF roster will include performer entries once candidates submit their audition cards.',
      });
      return;
    }

    const tokenParam = sessionToken ? `?token=${encodeURIComponent(sessionToken)}` : '';

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${title} - Official Audition Roster</title>
  <style>
    @page { size: A4 portrait; margin: 12mm 15mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #111; background: #fff; margin: 0; padding: 12px; }
    .header { border-bottom: 2px solid #000; padding-bottom: 8px; margin-bottom: 16px; }
    .header h1 { margin: 0 0 4px 0; font-size: 19px; text-transform: uppercase; letter-spacing: 0.5px; font-weight: 900; }
    .header .meta { font-size: 11px; color: #444; font-family: monospace; display: flex; justify-content: space-between; }
    .candidate-card { border: 1.5px solid #222; margin-bottom: 14px; padding: 12px; page-break-inside: avoid; break-inside: avoid; background: #fff; }
    .card-header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #e0e0e0; padding-bottom: 6px; margin-bottom: 8px; }
    .card-title { font-size: 13px; font-weight: 800; text-transform: uppercase; }
    .card-status { font-size: 10px; font-weight: 700; background: #eee; padding: 2px 6px; border-radius: 2px; }
    .card-body { display: flex; gap: 16px; align-items: flex-start; }
    .card-fields { flex: 1; font-family: monospace; font-size: 12px; line-height: 1.6; }
    .field-row { margin-bottom: 2px; }
    .field-label { font-weight: 700; color: #555; }
    .field-value { font-weight: 700; color: #000; }
    .card-photo { width: 140px; height: 100px; border: 1px solid #888; object-fit: contain; background: #f8f8f8; shrink: 0; }
    .no-photo { width: 140px; height: 100px; border: 1px dashed #bbb; display: flex; align-items: center; justify-content: center; font-size: 10px; color: #888; font-family: monospace; }
    .footer { margin-top: 24px; border-top: 1px solid #ccc; padding-top: 8px; font-size: 10px; color: #666; text-align: center; font-family: monospace; }
  </style>
</head>
<body>
  <div class="header">
    <h1>2026 CULTURAL CELEBRATION AUDITION ROSTER</h1>
    <div class="meta">
      <span>CATEGORY: ${title.toUpperCase()}</span>
      <span>TOTAL CANDIDATES: ${categoryRecords.length}</span>
      <span>PRINTED: ${new Date().toLocaleString()}</span>
    </div>
  </div>

  ${categoryRecords.map((r, idx) => {
    const rawUrl = r.image_url || r.file_path || r.image || '';
    const fullPhotoUrl = rawUrl
      ? (rawUrl.startsWith('http') ? rawUrl : `${window.location.origin}${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`)
      : '';
    const finalPhotoSrc = fullPhotoUrl
      ? (fullPhotoUrl.includes('token=') ? fullPhotoUrl : `${fullPhotoUrl}${tokenParam}`)
      : '';

    return `
    <div class="candidate-card">
      <div class="card-header">
        <span class="card-title">CANDIDATE ENTRY #${String(idx + 1).padStart(3, '0')}</span>
        <span class="card-status">${(r.status || 'SUBMITTED').toUpperCase()}</span>
      </div>
      <div class="card-body">
        <div class="card-fields">
          <div class="field-row"><span class="field-label">CATEGORY:</span> <span class="field-value">${r.role || title}</span></div>
          <div class="field-row"><span class="field-label">ADMISSION_NUMBER:</span> <span class="field-value">${r.admission_number || 'NOT_SPECIFIED'}</span></div>
          <div class="field-row"><span class="field-label">PASS_CODE:</span> <span class="field-value">${r.pass_code || 'N/A'}</span></div>
          <div class="field-row"><span class="field-label">REGISTRATION_DATE:</span> <span class="field-value">${r.created_at ? new Date(r.created_at).toLocaleString() : 'N/A'}</span></div>
          <div class="field-row"><span class="field-label">RECORD_ID:</span> <span class="field-value">#${r.id}</span></div>
        </div>
        ${finalPhotoSrc ? `
          <img class="card-photo" src="${finalPhotoSrc}" alt="ID Photo" />
        ` : `
          <div class="no-photo">NO PHOTO</div>
        `}
      </div>
    </div>
  `;
  }).join('')}

  <div class="footer">
    OFFICIAL AUDITION ROSTER · 2026 CULTURAL CELEBRATION · CONFIDENTIAL STUDENT DATA
  </div>

  <script>
    window.onload = function() {
      setTimeout(function() { window.print(); }, 400);
    };
  </script>
</body>
</html>`;

    // Attempt popup window first, fallback to hidden print iframe if blocked
    let printed = false;
    try {
      const printWindow = window.open('', '_blank');
      if (printWindow) {
        printWindow.document.open();
        printWindow.document.write(html);
        printWindow.document.close();
        printed = true;
      }
    } catch {
      printed = false;
    }

    if (!printed) {
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.style.opacity = '0';
      document.body.appendChild(iframe);
      if (iframe.contentDocument) {
        iframe.contentDocument.open();
        iframe.contentDocument.write(html);
        iframe.contentDocument.close();
      }
      setTimeout(() => {
        try { document.body.removeChild(iframe); } catch {}
      }, 60000);
    }
  };

  // Export records as CSV (Database Schema Compatible for direct Supabase / SQL import)
  const handleExportCsv = () => {
    if (records.length === 0) return;

    const headers = [
      'id',
      'event_id',
      'admission_raw',
      'admission_norm',
      'category',
      'role_label',
      'pass_code',
      'status',
      'created_at',
      'updated_at',
      'id_photo_url'
    ];

    const rows = records.map(r => {
      const rawAdm = r.admission_number || '';
      const normAdm = rawAdm.toUpperCase().replace(/[\s\-_./]/g, '');
      const cat = r.category || r.table || 'dancers';
      const role = r.role || 'Dancer';
      const pass = r.pass_code || '';
      const status = r.status || 'submitted';
      const createdAt = r.created_at || new Date().toISOString();
      const updatedAt = r.updated_at || createdAt;
      const photoUrl = r.image_url || r.file_path || '';

      return [
        r.id,
        '"cultural-fest-2026"',
        `"${rawAdm}"`,
        `"${normAdm}"`,
        `"${cat}"`,
        `"${role}"`,
        `"${pass}"`,
        `"${status}"`,
        `"${createdAt}"`,
        `"${updatedAt}"`,
        `"${photoUrl}"`,
      ];
    });

    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `registrations_schema_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Computed metrics
  const metrics = useMemo(() => {
    const total = records.length;
    const dancers = records.filter(r => (r.category || r.table || '').toLowerCase().startsWith('dancer')).length;
    const singers = records.filter(r => (r.category || r.table || '').toLowerCase().startsWith('singer')).length;
    const generals = records.filter(r => (r.category || r.table || '').toLowerCase().includes('general')).length;
    const withPhotos = records.filter(r => Boolean(r.image || r.file_path || r.image_url)).length;
    return { total, dancers, singers, generals, withPhotos };
  }, [records]);

  // Filtered records
  const filteredRecords = useMemo(() => {
    return records.filter(r => {
      const recTable = (r.table || r.category || '').toLowerCase();
      const matchesRole = roleFilter === 'all' || recTable.startsWith(roleFilter.replace(/s$/, ''));
      const query = searchQuery.trim().toLowerCase();
      if (!query) return matchesRole;

      const matchesId = String(r.id).includes(query);
      const matchesRoleName = (r.role || '').toLowerCase().includes(query);
      const matchesPass = (r.pass_code || '').toLowerCase().includes(query);
      const matchesAdmission = (r.admission_number || '').toLowerCase().includes(query);
      return matchesRole && (matchesId || matchesRoleName || matchesPass || matchesAdmission);
    });
  }, [records, roleFilter, searchQuery]);

  const getRoleIcon = (roleName: string) => {
    const norm = (roleName || '').toLowerCase();
    if (norm.includes('dance')) return <Flame className="w-3.5 h-3.5 text-rose-500" />;
    if (norm.includes('sing')) return <Mic className="w-3.5 h-3.5 text-sky-400" />;
    return <Theater className="w-3.5 h-3.5 text-amber-400" />;
  };

  // =========================================================================
  // 1. LOGIN SCREEN (Strictly Isolated - Zero Passcodes or Leaks)
  // =========================================================================
  if (!sessionToken) {
    return (
      <div className="min-h-screen w-full bg-[#0a0a0a] text-white flex flex-col justify-between p-6 sm:p-10 md:p-14 selection:bg-[#c70717] selection:text-white" id="organizer-login-screen">
        <header className="flex justify-between items-center w-full">
          <button
            onClick={onBackToApp}
            className="inline-flex items-center gap-2 bg-neutral-900 hover:bg-neutral-800 text-white px-4 py-2.5 text-xs font-bold uppercase tracking-wider border border-neutral-800 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>RETURN TO STAGE</span>
          </button>
          <div className="text-right font-mono text-xs text-neutral-500 uppercase tracking-widest">
            AUTHENTICATED AUDIT
          </div>
        </header>

        <main className="w-full max-w-md mx-auto my-auto py-8">
          <div className="bg-[#141414] border-2 border-neutral-800 p-8 shadow-2xl text-center space-y-6">
            <div className="space-y-2">
              <div className="w-14 h-14 bg-black border border-neutral-800 mx-auto flex items-center justify-center text-rose-400 rounded-sm">
                <Lock className="w-7 h-7" />
              </div>
              <h1 className="font-extrabold text-2xl uppercase tracking-wider text-white pt-2">
                ORGANIZER AUDIT PORTAL
              </h1>
              <p className="text-xs text-neutral-400">
                Candidate verification roster and stored ID photos.
              </p>
            </div>

            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-1.5 text-left">
                <label className="text-[11px] font-mono uppercase tracking-wider text-neutral-400 font-bold block">
                  ORGANIZER PASSCODE
                </label>
                <div className="relative">
                  <input
                    id="organizer-passcode-input"
                    name="organizer_passcode"
                    type="password"
                    autoComplete="current-password"
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="Enter passcode"
                    className="w-full bg-[#0d0d0d] border border-neutral-700 px-3.5 py-3 text-sm text-white font-mono placeholder:text-neutral-600 focus:outline-none focus:border-rose-500"
                    autoFocus
                  />
                  <KeyRound className="w-4 h-4 text-neutral-500 absolute right-3.5 top-3.5 pointer-events-none" />
                </div>
              </div>

              {authError && (
                <div className="p-3 bg-red-950/70 border border-red-800 text-red-300 text-xs flex items-center gap-2 text-left">
                  <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
                  <span>{authError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isLoggingIn || !passcode}
                className="w-full bg-[#8a1824] hover:bg-[#78141e] text-white font-bold uppercase tracking-wider py-3 text-xs border border-rose-900 cursor-pointer transition-all disabled:opacity-40"
              >
                {isLoggingIn ? 'AUTHENTICATING...' : 'ENTER AUDIT PORTAL'}
              </button>
            </form>
          </div>
        </main>

        <footer className="w-full text-center text-neutral-600 font-mono text-xs">
          2026 CULTURAL CELEBRATION • AUDIT ROSTER
        </footer>
      </div>
    );
  }

  // =========================================================================
  // 2. MAIN DECLUTTERED AUDIT DASHBOARD
  // =========================================================================
  return (
    <div className="min-h-screen w-full bg-[#0a0a0a] text-white flex flex-col justify-between p-4 sm:p-8 md:p-10 selection:bg-[#8a1824] selection:text-white" id="organizer-audit-portal">
      {/* Top Navbar */}
      <header className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 w-full border-b border-neutral-800 pb-5">
        <div className="flex items-center gap-3">
          <button
            onClick={onBackToApp}
            className="inline-flex items-center gap-2 bg-neutral-900 hover:bg-neutral-800 text-white px-3.5 py-2 text-xs font-bold uppercase tracking-wider border border-neutral-800 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>RETURN TO STAGE</span>
          </button>
          <div>
            <h1 className="text-xl sm:text-2xl font-black uppercase tracking-wider text-white flex items-center gap-2.5">
              <span>AUDIT ROSTER</span>
              <span className="text-xs bg-[#8a1824] text-white px-2 py-0.5 font-mono font-bold rounded-sm">
                {records.length} {records.length === 1 ? 'RECORD' : 'RECORDS'}
              </span>
            </h1>
          </div>
        </div>

        {/* Action Toolbar */}
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {/* 3 Dedicated Category PDF Exports */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={() => handleExportCategoryPdf('dancers', 'Dancers')}
              className="inline-flex items-center gap-1.5 bg-neutral-900 hover:bg-neutral-800 text-neutral-200 border border-neutral-700 hover:border-rose-500 px-3 py-2 text-xs font-mono font-bold uppercase transition-colors cursor-pointer"
              title="Download clean printable PDF roster for Dancers"
            >
              <Download className="w-3.5 h-3.5 text-rose-400" />
              <span>DANCERS PDF</span>
            </button>
            <button
              onClick={() => handleExportCategoryPdf('singers', 'Singers')}
              className="inline-flex items-center gap-1.5 bg-neutral-900 hover:bg-neutral-800 text-neutral-200 border border-neutral-700 hover:border-sky-500 px-3 py-2 text-xs font-mono font-bold uppercase transition-colors cursor-pointer"
              title="Download clean printable PDF roster for Singers"
            >
              <Download className="w-3.5 h-3.5 text-sky-400" />
              <span>SINGERS PDF</span>
            </button>
            <button
              onClick={() => handleExportCategoryPdf('general_performers', 'General Performers')}
              className="inline-flex items-center gap-1.5 bg-neutral-900 hover:bg-neutral-800 text-neutral-200 border border-neutral-700 hover:border-amber-500 px-3 py-2 text-xs font-mono font-bold uppercase transition-colors cursor-pointer"
              title="Download clean printable PDF roster for General Performers"
            >
              <Download className="w-3.5 h-3.5 text-amber-400" />
              <span>GENERAL PDF</span>
            </button>
          </div>

          {/* Export CSV */}
          <button
            onClick={handleExportCsv}
            disabled={records.length === 0}
            className="inline-flex items-center gap-1.5 bg-neutral-900 hover:bg-neutral-800 text-emerald-300 border border-neutral-700 hover:border-emerald-600 px-3.5 py-2 text-xs font-mono font-bold uppercase transition-colors disabled:opacity-40 cursor-pointer"
            title="Download CSV report of registered performers"
          >
            <Download className="w-3.5 h-3.5" />
            <span>EXPORT CSV</span>
          </button>

          {/* Sync Supabase */}
          <button
            onClick={handleTriggerSupabaseSync}
            disabled={isSyncingSupabase}
            className="inline-flex items-center gap-1.5 bg-neutral-900 hover:bg-neutral-800 text-sky-300 border border-neutral-700 hover:border-sky-600 px-3.5 py-2 text-xs font-mono font-bold uppercase transition-colors disabled:opacity-50 cursor-pointer"
            title="Push records and ID photos to Supabase Storage Bucket & Database"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncingSupabase ? 'animate-spin text-sky-400' : ''}`} />
            <span>SYNC SUPABASE</span>
          </button>

          {/* Refresh */}
          <button
            onClick={() => loadRecords()}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 bg-neutral-900 hover:bg-neutral-800 text-white border border-neutral-700 px-3.5 py-2 text-xs font-mono uppercase transition-colors disabled:opacity-50 cursor-pointer"
            title="Reload performer database"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-rose-400' : ''}`} />
            <span>REFRESH</span>
          </button>

          {/* Clear All Data */}
          <button
            onClick={() => setShowClearAllModal(true)}
            disabled={records.length === 0}
            className="inline-flex items-center gap-1.5 bg-neutral-900 hover:bg-rose-950/70 text-rose-300 border border-neutral-700 hover:border-rose-700 px-3.5 py-2 text-xs font-mono font-bold uppercase transition-colors disabled:opacity-40 cursor-pointer"
            title="Purge all test records and uploaded photos"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>CLEAR ALL</span>
          </button>

          {/* Lock / Sign Out */}
          <button
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 bg-neutral-900 hover:bg-neutral-800 text-neutral-400 hover:text-white border border-neutral-700 px-3 py-2 text-xs font-mono uppercase transition-colors cursor-pointer"
            title="Lock audit portal"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>LOCK</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-7xl mx-auto py-6 space-y-6">
        {/* Prominent Real-Time Feedback Notification Banner */}
        {notification && (
          <div
            className={`p-4 border-2 flex items-start justify-between gap-3 text-xs font-mono transition-all animate-in fade-in slide-in-from-top-2 duration-200 ${
              notification.type === 'success'
                ? 'bg-emerald-950/80 border-emerald-600 text-emerald-200 shadow-[0_0_20px_rgba(16,185,129,0.15)]'
                : notification.type === 'error'
                ? 'bg-rose-950/80 border-rose-600 text-rose-200 shadow-[0_0_20px_rgba(244,63,94,0.15)]'
                : 'bg-neutral-900 border-neutral-700 text-neutral-200'
            }`}
          >
            <div className="flex items-start gap-3">
              {notification.type === 'success' ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              )}
              <div className="space-y-0.5">
                <p className="font-bold text-sm tracking-wide">{notification.message}</p>
                {notification.details && (
                  <p className="text-[11px] opacity-80">{notification.details}</p>
                )}
              </div>
            </div>
            <button
              onClick={() => setNotification(null)}
              className="text-white/60 hover:text-white px-2 py-1 bg-black/40 hover:bg-black/80 text-[10px] uppercase font-bold transition-colors cursor-pointer"
            >
              DISMISS
            </button>
          </div>
        )}

        {/* Crisp Executive Metric Cards */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div className="bg-[#141414] border border-neutral-800 p-4 rounded-sm flex items-center justify-between">
            <div className="space-y-1">
              <span className="text-[11px] font-mono text-neutral-400 uppercase tracking-wider block">
                TOTAL REGISTERED
              </span>
              <span className="text-2xl sm:text-3xl font-black text-white font-mono">
                {metrics.total}
              </span>
            </div>
            <div className="w-10 h-10 bg-neutral-900 border border-neutral-800 flex items-center justify-center text-[#c70717]">
              <Users className="w-5 h-5" />
            </div>
          </div>

          <div className="bg-[#141414] border border-neutral-800 p-4 rounded-sm flex items-center justify-between">
            <div className="space-y-1">
              <span className="text-[11px] font-mono text-neutral-400 uppercase tracking-wider block">
                DANCERS
              </span>
              <span className="text-2xl sm:text-3xl font-black text-rose-400 font-mono">
                {metrics.dancers}
              </span>
            </div>
            <div className="w-10 h-10 bg-neutral-900 border border-neutral-800 flex items-center justify-center text-rose-500">
              <Flame className="w-5 h-5" />
            </div>
          </div>

          <div className="bg-[#141414] border border-neutral-800 p-4 rounded-sm flex items-center justify-between">
            <div className="space-y-1">
              <span className="text-[11px] font-mono text-neutral-400 uppercase tracking-wider block">
                SINGERS
              </span>
              <span className="text-2xl sm:text-3xl font-black text-sky-400 font-mono">
                {metrics.singers}
              </span>
            </div>
            <div className="w-10 h-10 bg-neutral-900 border border-neutral-800 flex items-center justify-center text-sky-400">
              <Mic className="w-5 h-5" />
            </div>
          </div>

          <div className="bg-[#141414] border border-neutral-800 p-4 rounded-sm flex items-center justify-between">
            <div className="space-y-1">
              <span className="text-[11px] font-mono text-neutral-400 uppercase tracking-wider block">
                GENERAL / DRAMA
              </span>
              <span className="text-2xl sm:text-3xl font-black text-amber-400 font-mono">
                {metrics.generals}
              </span>
            </div>
            <div className="w-10 h-10 bg-neutral-900 border border-neutral-800 flex items-center justify-center text-amber-400">
              <Theater className="w-5 h-5" />
            </div>
          </div>
        </section>

        {/* Filter & Search Bar */}
        <section className="bg-[#141414] border border-neutral-800 p-3 sm:p-4 rounded-sm flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          {/* Role Filter Tabs */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={() => setRoleFilter('all')}
              className={`px-3 py-1.5 text-xs font-mono font-bold uppercase transition-colors cursor-pointer border ${
                roleFilter === 'all'
                  ? 'bg-[#8a1824] border-[#8a1824] text-white shadow-sm'
                  : 'bg-neutral-900 border-neutral-800 text-neutral-400 hover:text-white'
              }`}
            >
              ALL ({metrics.total})
            </button>
            <button
              onClick={() => setRoleFilter('dancers')}
              className={`px-3 py-1.5 text-xs font-mono font-bold uppercase transition-colors cursor-pointer border flex items-center gap-1.5 ${
                roleFilter === 'dancers'
                  ? 'bg-[#8a1824] border-[#8a1824] text-white shadow-sm'
                  : 'bg-neutral-900 border-neutral-800 text-neutral-400 hover:text-white'
              }`}
            >
              <Flame className="w-3 h-3 text-rose-400" />
              <span>DANCERS ({metrics.dancers})</span>
            </button>
            <button
              onClick={() => setRoleFilter('singers')}
              className={`px-3 py-1.5 text-xs font-mono font-bold uppercase transition-colors cursor-pointer border flex items-center gap-1.5 ${
                roleFilter === 'singers'
                  ? 'bg-[#8a1824] border-[#8a1824] text-white shadow-sm'
                  : 'bg-neutral-900 border-neutral-800 text-neutral-400 hover:text-white'
              }`}
            >
              <Mic className="w-3 h-3 text-sky-400" />
              <span>SINGERS ({metrics.singers})</span>
            </button>
            <button
              onClick={() => setRoleFilter('general_performers')}
              className={`px-3 py-1.5 text-xs font-mono font-bold uppercase transition-colors cursor-pointer border flex items-center gap-1.5 ${
                roleFilter === 'general_performers'
                  ? 'bg-[#8a1824] border-[#8a1824] text-white shadow-sm'
                  : 'bg-neutral-900 border-neutral-800 text-neutral-400 hover:text-white'
              }`}
            >
              <Theater className="w-3 h-3 text-amber-400" />
              <span>GENERAL ({metrics.generals})</span>
            </button>
          </div>

          {/* Search Box & View Mode */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1 md:w-64">
              <input
                type="text"
                placeholder="Search by #ID or role..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-[#0d0d0d] border border-neutral-700 px-3 py-1.5 text-xs text-white placeholder:text-neutral-500 font-mono focus:outline-none focus:border-rose-500"
              />
              {searchQuery ? (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-2 text-neutral-500 hover:text-white"
                >
                  <X className="w-3 h-3" />
                </button>
              ) : (
                <Search className="w-3 h-3 text-neutral-500 absolute right-2.5 top-2 pointer-events-none" />
              )}
            </div>

            <div className="flex border border-neutral-800 bg-neutral-900">
              <button
                onClick={() => setViewMode('grid')}
                className={`p-1.5 text-neutral-400 hover:text-white cursor-pointer transition-colors ${
                  viewMode === 'grid' ? 'bg-[#8a1824] text-white' : ''
                }`}
                title="Grid view"
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                onClick={() => setViewMode('table')}
                className={`p-1.5 text-neutral-400 hover:text-white cursor-pointer transition-colors ${
                  viewMode === 'table' ? 'bg-[#8a1824] text-white' : ''
                }`}
                title="Table view"
              >
                <TableIcon className="w-4 h-4" />
              </button>
            </div>
          </div>
        </section>

        {/* Performer Records Section */}
        {filteredRecords.length === 0 ? (
          <div className="bg-[#141414] border-2 border-dashed border-neutral-800 p-12 text-center rounded-sm space-y-3">
            <div className="w-12 h-12 bg-neutral-900 border border-neutral-800 mx-auto flex items-center justify-center text-neutral-500">
              <Users className="w-6 h-6" />
            </div>
            <h3 className="font-bold text-lg text-white uppercase tracking-wider">
              {searchQuery ? 'NO MATCHING PERFORMERS FOUND' : 'NO PERFORMERS REGISTERED YET'}
            </h3>
            <p className="text-xs text-neutral-400 font-mono max-w-md mx-auto">
              {searchQuery
                ? `No candidate records matched the search query "${searchQuery}". Try clearing search.`
                : 'Performers who submit their ID card on the celebration stage will automatically appear here with counting numbers (#1, #2, #3...).'}
            </p>
          </div>
        ) : viewMode === 'grid' ? (
          /* Grid View of Performer Cards */
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredRecords.map((record) => {
              const hasPhoto = Boolean(record.image_url || record.file_path || record.image);
              const isItemDeleting = isDeleting && deletingId === record.id;
              const rawUrl = record.image_url || record.file_path || record.image || '';
              const photoSrc = rawUrl.startsWith('http') || rawUrl.startsWith('data:')
                ? rawUrl
                : (rawUrl.includes('token=') ? rawUrl : `${rawUrl}?token=${encodeURIComponent(sessionToken || '')}`);
              const isImageFailed = Boolean(failedImageMap[record.id]);

              return (
                <div
                  key={`${record.table}_${record.id}`}
                  className={`bg-[#141414] border-2 transition-all duration-200 rounded-sm overflow-hidden flex flex-col justify-between ${
                    isItemDeleting
                      ? 'border-rose-600 bg-rose-950/20 opacity-60 scale-95'
                      : 'border-neutral-800 hover:border-neutral-700 shadow-md'
                  }`}
                >
                  {/* Card Header: Counting Number & Role */}
                  <div className="p-3 bg-[#1a1a1a] border-b border-neutral-800 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-black text-sm px-2 py-0.5 bg-[#8a1824] text-white rounded-xs">
                        #{record.id}
                      </span>
                      <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-neutral-200">
                        {getRoleIcon(record.role)}
                        <span>{record.role}</span>
                      </div>
                    </div>
                    <span className="text-[10px] font-mono text-emerald-300 bg-emerald-950/70 px-2 py-0.5 border border-emerald-800/80 uppercase font-bold">
                      VERIFIED
                    </span>
                  </div>

                  {/* Card Photo Preview */}
                  <div
                    onClick={() => setSelectedRecord(record)}
                    className="relative w-full h-48 bg-black flex items-center justify-center cursor-pointer group overflow-hidden border-b border-neutral-800"
                  >
                    {hasPhoto && !isImageFailed ? (
                      <>
                        <img
                          src={photoSrc}
                          alt={`Candidate #${record.id} Student ID Photo`}
                          className="w-full h-full object-contain transition-transform duration-300 group-hover:scale-105"
                          loading="lazy"
                          onError={() => {
                            setFailedImageMap(prev => ({ ...prev, [record.id]: true }));
                          }}
                        />
                        <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2 text-xs font-mono font-bold uppercase text-white">
                          <Eye className="w-4 h-4 text-rose-400" />
                          <span>INSPECT PHOTO</span>
                        </div>
                      </>
                    ) : isImageFailed ? (
                      <div className="flex flex-col items-center justify-center p-3 text-center space-y-2">
                        <ImageIcon className="w-6 h-6 text-amber-400" />
                        <span className="text-[10px] font-mono text-amber-300 font-bold uppercase">
                          ID PHOTO STORED IN DATABASE
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setFailedImageMap(prev => ({ ...prev, [record.id]: false }));
                            loadRecords();
                          }}
                          className="px-2.5 py-1 bg-neutral-800 hover:bg-neutral-700 text-white text-[10px] font-mono uppercase font-bold border border-neutral-600 cursor-pointer"
                        >
                          RE-LOAD PHOTO
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center gap-2 text-neutral-600 font-mono text-xs">
                        <ImageIcon className="w-8 h-8 opacity-40" />
                        <span>NO PHOTO ATTACHED</span>
                      </div>
                    )}
                  </div>

                  {/* Card Metadata & Actions */}
                  <div className="p-3.5 space-y-3 flex-1 flex flex-col justify-between">
                    <div className="space-y-1 font-mono text-[11px] text-neutral-400">
                      <div className="flex justify-between items-center">
                        <span className="text-neutral-500 uppercase">CATEGORY:</span>
                        <span className="text-neutral-300 font-bold uppercase">{record.table}</span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-neutral-500 uppercase">REGISTERED:</span>
                        <span className="text-neutral-300 truncate max-w-[140px]">
                          {record.created_at ? new Date(record.created_at).toLocaleDateString() : 'Active'}
                        </span>
                      </div>
                    </div>

                    {/* Dedicated Action Buttons */}
                    <div className="pt-2 border-t border-neutral-800/80 flex items-center gap-1.5">
                      <button
                        onClick={() => setSelectedRecord(record)}
                        className="flex-1 bg-neutral-900 hover:bg-neutral-800 text-white border border-neutral-700 py-1.5 px-2 text-[11px] font-mono uppercase font-bold transition-colors cursor-pointer flex items-center justify-center gap-1"
                        title="View ID card full preview"
                      >
                        <Eye className="w-3 h-3 text-neutral-400" />
                        <span>VIEW ID</span>
                      </button>

                      {hasPhoto && (
                        <button
                          onClick={() => setRecordToDelete({ record, photoOnly: true })}
                          className="bg-neutral-900 hover:bg-amber-950/80 text-amber-300 border border-neutral-700 hover:border-amber-700 py-1.5 px-2 text-[11px] font-mono uppercase transition-colors cursor-pointer"
                          title="Delete photo only from storage"
                        >
                          <ImageIcon className="w-3 h-3" />
                        </button>
                      )}

                      <button
                        onClick={() => setRecordToDelete({ record, photoOnly: false })}
                        className="bg-neutral-900 hover:bg-rose-950/90 text-rose-400 border border-neutral-700 hover:border-rose-700 py-1.5 px-2 text-[11px] font-mono uppercase transition-colors cursor-pointer"
                        title="Delete entire performer record"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* Table View of Performers (Responsively Aligned for Laptop and Mobile) */
          <div className="space-y-4">
            {/* Desktop / Laptop Aligned Table View (md:block) */}
            <div className="hidden md:block bg-[#141414] border border-neutral-800 rounded-sm overflow-x-auto shadow-md">
              <table className="w-full text-left font-mono text-xs border-collapse min-w-[760px]">
                <thead className="bg-[#1a1a1a] border-b border-neutral-800 text-[11px] text-neutral-400 uppercase tracking-wider select-none">
                  <tr>
                    <th className="py-3 px-3 text-center w-20">Count #</th>
                    <th className="py-3 px-3 text-center w-20">ID Photo</th>
                    <th className="py-3 px-4 text-left">Candidate & Admission</th>
                    <th className="py-3 px-4 text-left w-36">Category</th>
                    <th className="py-3 px-3 text-center w-28">Status</th>
                    <th className="py-3 px-4 text-left w-40">Registered</th>
                    <th className="py-3 px-4 text-right w-36">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-800/80">
                  {filteredRecords.map((record, idx) => {
                    const hasPhoto = Boolean(record.image_url || record.file_path || record.image);
                    const rawUrl = record.image_url || record.file_path || record.image || '';
                    const photoSrc = rawUrl.startsWith('http') || rawUrl.startsWith('data:')
                      ? rawUrl
                      : (rawUrl.includes('token=') ? rawUrl : `${rawUrl}?token=${encodeURIComponent(sessionToken || '')}`);

                    return (
                      <tr
                        key={`${record.table}_${record.id}`}
                        className={`hover:bg-neutral-900/60 transition-colors ${
                          idx % 2 === 1 ? 'bg-neutral-950/30' : ''
                        }`}
                      >
                        {/* 1. Counting # */}
                        <td className="py-3 px-3 text-center align-middle">
                          <span className="inline-block bg-[#8a1824] text-white px-2 py-0.5 rounded-xs font-mono font-bold text-xs">
                            #{record.id}
                          </span>
                        </td>

                        {/* 2. Photo Preview */}
                        <td className="py-3 px-3 text-center align-middle">
                          {hasPhoto ? (
                            <div
                              onClick={() => setSelectedRecord(record)}
                              className="w-12 h-10 mx-auto bg-black border border-neutral-700 cursor-pointer overflow-hidden rounded-xs flex items-center justify-center hover:opacity-80 transition-opacity"
                              title="Click to view full photo"
                            >
                              <img
                                src={photoSrc}
                                alt={`Performer #${record.id}`}
                                className="w-full h-full object-cover"
                              />
                            </div>
                          ) : (
                            <span className="text-neutral-600 text-[10px] block">No Photo</span>
                          )}
                        </td>

                        {/* 3. Candidate & Admission */}
                        <td className="py-3 px-4 align-middle">
                          <div className="flex flex-col">
                            <div className="flex items-center gap-1.5 font-bold text-white uppercase text-xs">
                              {getRoleIcon(record.role)}
                              <span>{record.role}</span>
                            </div>
                            <div className="flex items-center gap-1.5 text-[11px] text-neutral-400 mt-0.5">
                              <span>ADM:</span>
                              <span className="text-amber-300 font-bold font-mono">
                                {record.admission_number || 'N/A'}
                              </span>
                            </div>
                          </div>
                        </td>

                        {/* 4. Category */}
                        <td className="py-3 px-4 text-neutral-300 uppercase text-xs align-middle">
                          <span className="text-neutral-400 font-mono text-[11px]">{record.table}</span>
                        </td>

                        {/* 5. Status */}
                        <td className="py-3 px-3 text-center align-middle">
                          <span className="inline-block text-[10px] text-emerald-300 bg-emerald-950/70 px-2 py-0.5 border border-emerald-800/80 uppercase font-bold">
                            VERIFIED
                          </span>
                        </td>

                        {/* 6. Registered Date */}
                        <td className="py-3 px-4 text-neutral-400 text-[11px] align-middle">
                          {record.created_at ? new Date(record.created_at).toLocaleDateString() : 'Active'}
                        </td>

                        {/* 7. Actions */}
                        <td className="py-3 px-4 text-right align-middle">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              onClick={() => setSelectedRecord(record)}
                              className="p-1.5 bg-neutral-900 hover:bg-neutral-800 text-white border border-neutral-700 cursor-pointer transition-colors"
                              title="Inspect ID Photo"
                            >
                              <Eye className="w-3.5 h-3.5 text-neutral-300" />
                            </button>
                            {hasPhoto && (
                              <button
                                onClick={() => setRecordToDelete({ record, photoOnly: true })}
                                className="p-1.5 bg-neutral-900 hover:bg-amber-950/80 text-amber-300 border border-neutral-700 hover:border-amber-700 cursor-pointer transition-colors"
                                title="Delete Photo Only"
                              >
                                <ImageIcon className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              onClick={() => setRecordToDelete({ record, photoOnly: false })}
                              className="p-1.5 bg-neutral-900 hover:bg-rose-950/80 text-rose-300 border border-neutral-700 hover:border-rose-700 cursor-pointer transition-colors"
                              title="Delete Performer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Aligned Card-Table View (md:hidden) */}
            <div className="md:hidden space-y-3 font-mono">
              {filteredRecords.map((record) => {
                const hasPhoto = Boolean(record.image_url || record.file_path || record.image);
                const rawUrl = record.image_url || record.file_path || record.image || '';
                const photoSrc = rawUrl.startsWith('http') || rawUrl.startsWith('data:')
                  ? rawUrl
                  : (rawUrl.includes('token=') ? rawUrl : `${rawUrl}?token=${encodeURIComponent(sessionToken || '')}`);

                return (
                  <div
                    key={`mobile_${record.table}_${record.id}`}
                    className="bg-[#141414] border border-neutral-800 p-3 rounded-sm space-y-2.5 shadow-sm"
                  >
                    {/* Top Row: Counting # & Role Header + Status */}
                    <div className="flex items-center justify-between border-b border-neutral-800/80 pb-2">
                      <div className="flex items-center gap-2">
                        <span className="bg-[#8a1824] text-white px-2 py-0.5 rounded-xs font-mono font-bold text-xs">
                          #{record.id}
                        </span>
                        <div className="flex items-center gap-1.5 font-bold text-white uppercase text-xs">
                          {getRoleIcon(record.role)}
                          <span>{record.role}</span>
                        </div>
                      </div>
                      <span className="text-[10px] text-emerald-300 bg-emerald-950/70 px-2 py-0.5 border border-emerald-800/80 uppercase font-bold">
                        VERIFIED
                      </span>
                    </div>

                    {/* Middle Row: Photo + Details + Quick Actions */}
                    <div className="flex items-center gap-3">
                      {/* Thumbnail */}
                      <div
                        onClick={() => setSelectedRecord(record)}
                        className="w-16 h-14 bg-black border border-neutral-700 shrink-0 overflow-hidden rounded-xs flex items-center justify-center cursor-pointer"
                        title="View photo"
                      >
                        {hasPhoto ? (
                          <img
                            src={photoSrc}
                            alt={`Candidate #${record.id}`}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <ImageIcon className="w-5 h-5 text-neutral-600" />
                        )}
                      </div>

                      {/* Info Table Details */}
                      <div className="flex-1 min-w-0 space-y-1 text-xs">
                        <div className="flex items-center gap-1.5">
                          <span className="text-neutral-500 text-[10px]">ADM:</span>
                          <span className="text-amber-300 font-bold truncate">
                            {record.admission_number || 'N/A'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-neutral-400">
                          <span className="uppercase">{record.table}</span>
                          <span>
                            {record.created_at ? new Date(record.created_at).toLocaleDateString() : 'Active'}
                          </span>
                        </div>
                      </div>

                      {/* Mobile Actions */}
                      <div className="flex flex-col gap-1.5 shrink-0 pl-1 border-l border-neutral-800/80">
                        <button
                          onClick={() => setSelectedRecord(record)}
                          className="p-2 bg-neutral-900 hover:bg-neutral-800 text-white border border-neutral-700 rounded-xs cursor-pointer"
                          title="View"
                          aria-label="View ID"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => setRecordToDelete({ record, photoOnly: false })}
                          className="p-2 bg-neutral-900 hover:bg-rose-950 text-rose-300 border border-neutral-700 rounded-xs cursor-pointer"
                          title="Delete"
                          aria-label="Delete Record"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </main>

      {/* Footer Bar */}
      <footer className="w-full border-t border-neutral-800 pt-4 flex flex-col sm:flex-row justify-between items-center gap-2 text-xs font-mono text-neutral-500">
        <div>2026 CULTURAL CELEBRATION • AUDIT ROSTER</div>
        <div>STRICT FRONTEND-BACKEND-DATABASE ISOLATION ACTIVE</div>
      </footer>

      {/* ========================================================================= */}
      {/* 3. ROBUST DELETION CONFIRMATION MODAL (Clearly shows target before action) */}
      {/* ========================================================================= */}
      {recordToDelete && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#141414] border-2 border-neutral-700 max-w-md w-full p-6 shadow-2xl space-y-5 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
              <div className="flex items-center gap-2 text-rose-500 font-bold uppercase tracking-wider text-sm">
                <Trash2 className="w-5 h-5 shrink-0" />
                <span>
                  {recordToDelete.photoOnly ? 'DELETE ID PHOTO ONLY?' : 'DELETE PERFORMER REGISTRATION?'}
                </span>
              </div>
              <button
                onClick={() => setRecordToDelete(null)}
                className="text-neutral-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="p-3 bg-black border border-neutral-800 flex items-center gap-3">
                {(recordToDelete.record.image || recordToDelete.record.file_path || recordToDelete.record.image_url) ? (
                  <div className="w-16 h-16 bg-neutral-900 border border-neutral-700 shrink-0 overflow-hidden flex items-center justify-center">
                    <img
                      src={recordToDelete.record.image_url || recordToDelete.record.file_path || recordToDelete.record.image}
                      alt="Thumbnail"
                      className="w-full h-full object-cover"
                    />
                  </div>
                ) : (
                  <div className="w-16 h-16 bg-neutral-900 border border-neutral-700 shrink-0 flex items-center justify-center text-neutral-600">
                    <ImageIcon className="w-6 h-6" />
                  </div>
                )}
                <div className="space-y-1 font-mono text-xs">
                  <div className="flex items-center gap-2">
                    <span className="bg-[#8a1824] text-white px-2 py-0.2 rounded-xs font-bold">
                      #{recordToDelete.record.id}
                    </span>
                    <span className="font-bold text-white uppercase">
                      {recordToDelete.record.role}
                    </span>
                  </div>
                  <div className="text-neutral-400 text-[11px]">
                    Table: <span className="text-neutral-200">{recordToDelete.record.table}</span>
                  </div>
                </div>
              </div>

              <p className="text-xs text-neutral-300 leading-relaxed font-mono">
                {recordToDelete.photoOnly
                  ? `Are you sure you want to delete the ID photo for Performer #${recordToDelete.record.id}? The image file will be purged from disk storage, but the candidate's entry will remain.`
                  : `Are you sure you want to permanently delete Performer #${recordToDelete.record.id} (${recordToDelete.record.role})? The stored ID photo will be unlinked and purged from disk, and subsequent performers will be re-indexed sequentially.`}
              </p>
            </div>

            <div className="flex gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setRecordToDelete(null)}
                className="flex-1 bg-neutral-900 hover:bg-neutral-800 text-white border border-neutral-700 py-2.5 text-xs font-mono font-bold uppercase transition-colors cursor-pointer"
              >
                CANCEL
              </button>
              <button
                type="button"
                onClick={handleExecuteDelete}
                disabled={isDeleting}
                className="flex-1 bg-rose-700 hover:bg-rose-600 text-white py-2.5 text-xs font-mono font-bold uppercase transition-colors cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {isDeleting ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Trash2 className="w-4 h-4" />
                )}
                <span>{isDeleting ? 'DELETING...' : 'YES, DELETE NOW'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 4. CLEAR ALL CONFIRMATION MODAL */}
      {/* ========================================================================= */}
      {showClearAllModal && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#141414] border-2 border-red-700 max-w-md w-full p-6 shadow-2xl space-y-5 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
              <div className="flex items-center gap-2 text-rose-500 font-bold uppercase tracking-wider text-sm">
                <AlertCircle className="w-5 h-5 shrink-0" />
                <span>PURGE ALL PERFORMER RECORDS?</span>
              </div>
              <button
                onClick={() => setShowClearAllModal(false)}
                className="text-neutral-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-neutral-300 leading-relaxed font-mono">
              This will permanently delete <strong className="text-white">{records.length} registered performers</strong> and delete all stored ID card photos from Supabase Storage. This operation cannot be undone.
            </p>

            <div className="flex gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowClearAllModal(false)}
                className="flex-1 bg-neutral-900 hover:bg-neutral-800 text-white border border-neutral-700 py-2.5 text-xs font-mono font-bold uppercase transition-colors cursor-pointer"
              >
                CANCEL
              </button>
              <button
                type="button"
                onClick={handleExecuteClearAll}
                disabled={isClearingAll}
                className="flex-1 bg-rose-700 hover:bg-rose-600 text-white py-2.5 text-xs font-mono font-bold uppercase transition-colors cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {isClearingAll ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Trash2 className="w-4 h-4" />
                )}
                <span>{isClearingAll ? 'PURGING...' : 'CONFIRM PURGE ALL'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 5. PHOTO INSPECTION MODAL */}
      {/* ========================================================================= */}
      {selectedRecord && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#141414] border-2 border-neutral-700 max-w-2xl w-full max-h-[92vh] flex flex-col shadow-2xl rounded-sm overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Header */}
            <div className="p-4 bg-[#1a1a1a] border-b border-neutral-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="bg-[#8a1824] text-white px-2 py-0.5 font-mono font-bold text-sm rounded-xs">
                  #{selectedRecord.id}
                </span>
                <span className="font-extrabold uppercase tracking-wide text-white text-base">
                  {selectedRecord.role} ID Photo Inspection
                </span>
              </div>
              <button
                onClick={() => setSelectedRecord(null)}
                className="text-neutral-400 hover:text-white p-1 cursor-pointer transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Photo Box */}
            <div className="flex-1 bg-black p-4 flex items-center justify-center overflow-auto min-h-[300px] max-h-[500px]">
              {(selectedRecord.image_url || selectedRecord.file_path || selectedRecord.image) ? (() => {
                const rawUrl = selectedRecord.image_url || selectedRecord.file_path || selectedRecord.image || '';
                const modalPhotoSrc = rawUrl.startsWith('http') || rawUrl.startsWith('data:')
                  ? rawUrl
                  : (rawUrl.includes('token=') ? rawUrl : `${rawUrl}?token=${encodeURIComponent(sessionToken || '')}`);
                return (
                  <img
                    src={modalPhotoSrc}
                    alt={`Candidate #${selectedRecord.id} Student ID Photo`}
                    className="max-h-full max-w-full object-contain"
                  />
                );
              })() : (
                <div className="text-center space-y-2 text-neutral-500 font-mono text-xs">
                  <ImageIcon className="w-10 h-10 mx-auto opacity-40" />
                  <p>Photo has been removed or was not provided.</p>
                </div>
              )}
            </div>

            {/* Details & Actions */}
            <div className="p-4 bg-[#1a1a1a] border-t border-neutral-800 space-y-3 font-mono text-xs">
              <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5 text-[11px] p-3 bg-black border border-neutral-800 rounded-xs">
                <div className="space-y-0.5">
                  <span className="text-neutral-500 block text-[10px] font-bold">COUNTING NO:</span>
                  <span className="text-white font-bold">#{selectedRecord.id}</span>
                </div>
                <div className="space-y-0.5">
                  <span className="text-neutral-500 block text-[10px] font-bold">ROLE:</span>
                  <span className="text-white font-bold">{selectedRecord.role}</span>
                </div>
                <div className="space-y-0.5">
                  <span className="text-neutral-500 block text-[10px] font-bold">ADMISSION NO:</span>
                  <span className="text-amber-300 font-bold">{selectedRecord.admission_number || 'N/A'}</span>
                </div>
                <div className="space-y-0.5">
                  <span className="text-neutral-500 block text-[10px] font-bold">PASS CODE:</span>
                  <span className="text-white font-bold">{selectedRecord.pass_code || 'N/A'}</span>
                </div>
                <div className="col-span-2 md:col-span-1 space-y-0.5">
                  <span className="text-neutral-500 block text-[10px] font-bold">DATE:</span>
                  <span className="text-white truncate block">
                    {selectedRecord.created_at ? new Date(selectedRecord.created_at).toLocaleDateString() : 'Active'}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                {(selectedRecord.image || selectedRecord.file_path || selectedRecord.image_url) && (() => {
                  const rawUrl = selectedRecord.image_url || selectedRecord.file_path || selectedRecord.image || '';
                  const downloadHref = rawUrl.startsWith('http') || rawUrl.startsWith('data:')
                    ? rawUrl
                    : (rawUrl.includes('token=') ? rawUrl : `${rawUrl}?token=${encodeURIComponent(sessionToken || '')}`);
                  return (
                    <>
                      <a
                        href={downloadHref}
                        download={`candidate_${selectedRecord.table}_${selectedRecord.id}.jpg`}
                        className="flex-1 min-w-[120px] bg-neutral-900 hover:bg-neutral-800 text-white border border-neutral-700 py-2 px-3 text-center uppercase font-bold transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>DOWNLOAD</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => {
                          setRecordToDelete({ record: selectedRecord, photoOnly: true });
                        }}
                        className="bg-neutral-900 hover:bg-amber-950 text-amber-300 border border-neutral-700 hover:border-amber-700 py-2 px-3 uppercase font-bold transition-colors cursor-pointer flex items-center gap-1.5"
                      >
                        <ImageIcon className="w-3.5 h-3.5" />
                        <span>DELETE PHOTO</span>
                      </button>
                    </>
                  );
                })()}

                <button
                  type="button"
                  onClick={() => {
                    setRecordToDelete({ record: selectedRecord, photoOnly: false });
                  }}
                  className="bg-rose-950 hover:bg-rose-900 text-rose-200 border border-rose-800 py-2 px-3 uppercase font-bold transition-colors cursor-pointer flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>DELETE PERFORMER</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedRecord(null)}
                  className="bg-neutral-900 hover:bg-neutral-800 text-neutral-300 border border-neutral-700 py-2 px-4 uppercase font-bold transition-colors cursor-pointer"
                >
                  CLOSE
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Share Modal */}
      <ShareModal
        isOpen={isShareModalOpen}
        onClose={() => setIsShareModalOpen(false)}
        title="sfsharmucultural2026 - Performer Auditions"
        description="Auditions are open for Dancers, Singers, and General Performers. Register now!"
      />
    </div>
  );
}
