import React, { useState, useRef, useEffect } from 'react';
import { 
  ArrowLeft, 
  Trash2, 
  CheckCircle2, 
  AlertCircle, 
  Flame, 
  Mic, 
  Theater, 
  RotateCcw, 
  Loader2,
  Camera,
  UploadCloud,
  IdCard,
  ShieldCheck,
  Check,
  ArrowRight,
  Clock,
  Timer,
  ShieldAlert,
  RefreshCw
} from 'lucide-react';
import { saveRegistration, convertFileToBase64, getTargetTableName, validateAdmissionNumber } from '../lib/api';
import { CountdownTimer } from './CountdownTimer';
import { isRegistrationClosed } from '../lib/registrationDeadline';
import { getActiveClassForDate } from '../lib/classSchedule';

export type RoleType = 'Dancer' | 'Singer' | 'General Performer';

interface IdUploadPageProps {
  selectedRole: RoleType;
  onBack: () => void;
  onReturnToFilm: () => void;
  onOpenOrganizerPortal?: () => void;
}

export function IdUploadPage({ selectedRole, onBack, onReturnToFilm, onOpenOrganizerPortal }: IdUploadPageProps) {
  const [admissionNumber, setAdmissionNumber] = useState<string>('');
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [countingNo, setCountingNo] = useState<number>(1);
  const [submittedAdmissionNo, setSubmittedAdmissionNo] = useState<string>('');
  const [submittedPassCode, setSubmittedPassCode] = useState<string>('');
  const [savedTableName, setSavedTableName] = useState<string>('dancers');

  // Gate 1: Instant Admission Pre-Flight Status (<5ms, Zero OCR)
  const [admissionStatus, setAdmissionStatus] = useState<'idle' | 'checking' | 'valid' | 'invalid' | 'conflict' | 'locked'>('idle');
  const [admissionMsg, setAdmissionMsg] = useState<string>('');

  // Gate 2: Live Verification Queue Progress
  const [submittingSeconds, setSubmittingSeconds] = useState<number>(0);

  // Gate 3: Circuit Breaker State (30s Cooldown when Queue >= 6)
  const [circuitBreakerActive, setCircuitBreakerActive] = useState<boolean>(false);
  const [circuitBreakerRemaining, setCircuitBreakerRemaining] = useState<number>(30);
  const circuitBreakerTimerRef = useRef<any>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const admissionInputRef = useRef<HTMLInputElement>(null);

  const [attemptInfo, setAttemptInfo] = useState<{
    attempts?: number;
    attemptsRemaining?: number;
    isLocked?: boolean;
  } | null>(null);
  const [isConflictError, setIsConflictError] = useState(false);

  // Elapsed timer while in verification line
  useEffect(() => {
    let interval: any;
    if (isSubmitting) {
      setSubmittingSeconds(0);
      interval = setInterval(() => {
        setSubmittingSeconds((s) => s + 1);
      }, 1000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isSubmitting]);

  // Circuit breaker 30s countdown with auto-retry
  useEffect(() => {
    if (circuitBreakerActive) {
      setCircuitBreakerRemaining(30);
      if (circuitBreakerTimerRef.current) clearInterval(circuitBreakerTimerRef.current);

      circuitBreakerTimerRef.current = setInterval(() => {
        setCircuitBreakerRemaining((prev) => {
          if (prev <= 1) {
            clearInterval(circuitBreakerTimerRef.current);
            setCircuitBreakerActive(false);
            // Automatic retry when 30s cooldown finishes
            setTimeout(() => {
              handleProcessSubmission();
            }, 100);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    } else {
      if (circuitBreakerTimerRef.current) clearInterval(circuitBreakerTimerRef.current);
    }
    return () => {
      if (circuitBreakerTimerRef.current) clearInterval(circuitBreakerTimerRef.current);
    };
  }, [circuitBreakerActive]);

  const handleAdmissionChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    // Standardize uppercase alphanumeric input
    const val = e.target.value.toUpperCase().replace(/[^A-Z0-9\-_/]/g, '').slice(0, 40);
    setAdmissionNumber(val);
    setAdmissionStatus('idle');
    setAdmissionMsg('');
    if (fileError) setFileError(null);
    if (isConflictError) setIsConflictError(false);
  };

  // Gate 1: Fast Instant Admission Pre-Flight Validation on Blur (<5ms, Zero OCR)
  const handleAdmissionBlur = async () => {
    const clean = admissionNumber.trim();
    if (clean.length < 3) {
      if (clean.length > 0) {
        setAdmissionStatus('invalid');
        setAdmissionMsg('invalid or ineligible participant');
        setFileError('invalid or ineligible participant');
      } else {
        setAdmissionStatus('idle');
        setAdmissionMsg('');
      }
      return;
    }

    setAdmissionStatus('checking');
    setAdmissionMsg('Checking eligibility...');

    const res = await validateAdmissionNumber(clean);
    if (res.valid) {
      setAdmissionStatus('valid');
      setAdmissionMsg('Eligible for registration');
      setFileError(null);
      setIsConflictError(false);
      if (attemptInfo?.isLocked) setAttemptInfo(null);
    } else if (res.isConflict) {
      setAdmissionStatus('conflict');
      setAdmissionMsg('This admission number is already registered.');
      setIsConflictError(true);
      setFileError(res.error || 'This admission number is already registered.');
    } else if (res.isLocked) {
      setAdmissionStatus('locked');
      setAdmissionMsg('Maximum attempts reached.');
      setIsConflictError(false);
      setAttemptInfo({ isLocked: true, attempts: 5, attemptsRemaining: 0 });
      setFileError('Maximum attempts reached. Please contact event organizers.');
    } else {
      setAdmissionStatus('invalid');
      setAdmissionMsg('invalid or ineligible participant');
      setFileError('invalid or ineligible participant');
    }
  };

  const batchSchedule = getActiveClassForDate();

  // Validate image file from mobile/desktop and register performer
  const handleProcessSubmission = async (fileToUse?: File) => {
    setFileError(null);

    if (batchSchedule.isClosed) {
      setFileError('Registration is officially closed. Submissions after November 6th, 2026 are not accepted.');
      return false;
    }

    if (batchSchedule.isBufferDay) {
      setFileError('Registration is paused today for scheduled maintenance. Please return tomorrow.');
      return false;
    }

    const targetAdmission = admissionNumber.trim();
    if (!targetAdmission || targetAdmission.length < 2) {
      setFileError('invalid or ineligible participant');
      admissionInputRef.current?.focus();
      return false;
    }

    if (admissionStatus === 'invalid') {
      setFileError('invalid or ineligible participant');
      return false;
    }

    if (attemptInfo?.isLocked) {
      setFileError('Maximum attempts reached. Please contact event organizers.');
      return false;
    }

    const file = fileToUse || uploadedFile;
    if (!file) {
      setFileError('Please upload a photo of your ID card.');
      return false;
    }

    if (isRegistrationClosed()) {
      setFileError('Registration is officially closed. Submissions are no longer accepted.');
      return false;
    }

    const isImage = file.type ? file.type.startsWith('image/') : true;
    const extension = (file.name.split('.').pop() || '').toLowerCase();
    const isKnownExt = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'heic', 'heif', 'avif', ''].includes(extension);

    if (!isImage && !isKnownExt) {
      setFileError('Please select a valid image file (JPEG, PNG, or WebP).');
      return false;
    }

    if (file.size > 25 * 1024 * 1024) {
      setFileError('File size is over 25MB. Please choose a smaller photo under 25MB.');
      return false;
    }

    setIsSubmitting(true);

    try {
      // 1. Convert to compressed, properly oriented Base64 image
      const imageBase64 = await convertFileToBase64(file);

      // 2. Target role table
      const targetTable = getTargetTableName(selectedRole);
      setSavedTableName(targetTable);

      // 3. Atomically save registration with School Admission Number
      const result = await saveRegistration({
        role: selectedRole,
        admissionNumber: targetAdmission,
        file: file,
        imageBase64: imageBase64,
      });

      if (result && result.countingNo) {
        setCountingNo(result.countingNo);
        setSubmittedAdmissionNo(result.admission_number || targetAdmission);
        setSubmittedPassCode(result.pass_code || '');
        setAttemptInfo(null);
        setIsConflictError(false);
        setIsSubmitting(false);
        setIsSubmitted(true);
      } else {
        throw new Error('Registration failed. Please try again.');
      }
    } catch (err: any) {
      console.error('[IdUploadPage] Upload failed:', err);
      setIsSubmitting(false);
      setIsSubmitted(false);
      
      const isQueueFull = Boolean(
        err?.queueFull || 
        (err?.status === 429 && (err?.message?.includes('capacity') || err?.retryAfterSeconds || err?.error?.includes('capacity')))
      );

      if (isQueueFull) {
        setCircuitBreakerActive(true);
        setFileError('Verification line is currently at peak capacity. Retry in 30 s');
        return false;
      }

      const isConflict = Boolean(err?.isConflict || err?.status === 409);
      setIsConflictError(isConflict);

      if (!isConflict && (err?.attempts !== undefined || err?.isLocked)) {
        setAttemptInfo({
          attempts: err.attempts,
          attemptsRemaining: err.attemptsRemaining,
          isLocked: err.isLocked,
        });
      } else {
        setAttemptInfo(null);
      }
      setFileError(err?.message || 'Upload interrupted. Please check your network and tap RETRY.');
    }
    return true;
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const selected = e.target.files[0];
      e.target.value = ''; // Reset so same file re-selection triggers reliably

      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
      const objectUrl = URL.createObjectURL(selected);
      setUploadedFile(selected);
      setPreviewUrl(objectUrl);
      setFileError(null);

      // If admission number is already entered, trigger submission smoothly
      if (admissionNumber.trim().length >= 2) {
        handleProcessSubmission(selected);
      }
    }
  };

  const handleRemoveFile = () => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setUploadedFile(null);
    setPreviewUrl(null);
    setFileError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
  };

  const getRoleIcon = () => {
    switch (selectedRole) {
      case 'Dancer':
        return <Flame className="w-5 h-5 text-rose-400" />;
      case 'Singer':
        return <Mic className="w-5 h-5 text-sky-400" />;
      case 'General Performer':
        return <Theater className="w-5 h-5 text-amber-400" />;
    }
  };

  // SUCCESS CONFIRMATION VIEW (Truthful Submission Status)
  if (isSubmitted) {
    return (
      <div className="min-h-screen w-full bg-gradient-to-b from-[#80131c] via-[#6f0f18] to-[#590a12] text-white flex flex-col p-4 sm:p-10 md:p-14 pb-20 sm:pb-14 selection:bg-black selection:text-white" id="registration-success-screen">
        <header className="flex justify-between items-center w-full z-20 shrink-0">
          <button
            onClick={onReturnToFilm}
            className="group inline-flex items-center gap-2 bg-black text-white hover:bg-neutral-900 px-3.5 sm:px-5 py-2 sm:py-2.5 text-[11px] sm:text-sm font-impact uppercase tracking-wider transition-all duration-200 cursor-pointer shadow-[3px_3px_0px_0px_rgba(0,0,0,0.5)] active:translate-x-0.5 active:translate-y-0.5 border-2 border-black"
            aria-label="Return to Main Experience"
          >
            <ArrowLeft className="w-3.5 h-3.5 sm:w-5 sm:h-5 transition-transform group-hover:-translate-x-1 text-white" />
            <span>RETURN</span>
          </button>
          
          <span className="font-extrabold tracking-wider text-[11px] sm:text-sm text-white uppercase font-impact drop-shadow-sm">
            SFSHARMU 2026
          </span>
        </header>

        <main className="max-w-2xl w-full mx-auto flex-1 py-6 sm:py-10 z-20 flex flex-col justify-center">
          <div className="bg-black border-2 sm:border-4 border-neutral-800 p-5 sm:p-10 shadow-[10px_10px_0px_0px_rgba(0,0,0,0.7)] space-y-6 text-white text-center">
            
            <div className="w-16 h-16 sm:w-20 sm:h-20 bg-emerald-500 text-black mx-auto rounded-full flex items-center justify-center border-4 border-white shadow-[0_0_20px_rgba(16,185,129,0.2)]">
              <Check className="w-10 h-10 sm:w-12 sm:h-12 stroke-[3]" />
            </div>

            <div className="space-y-2">
              <span className="inline-block bg-neutral-900 text-neutral-300 border border-neutral-700 px-3 py-1 font-mono-meta text-xs uppercase tracking-wider font-bold">
                AUDITION ENTRY #{String(countingNo).padStart(3, '0')} · {selectedRole.toUpperCase()}
              </span>
              <h1 className="font-impact text-2xl sm:text-4xl uppercase tracking-tight text-white drop-shadow-sm">
                REGISTRATION SUBMITTED
              </h1>
              <p className="text-xs sm:text-sm text-neutral-300 font-mono-meta max-w-lg mx-auto leading-relaxed">
                Your registration has been received.
              </p>
            </div>

            {/* Official Performer Receipt Box (Aligned for Laptop and Mobile) */}
            <div className="bg-neutral-950/90 border border-neutral-800 p-4 sm:p-6 text-left space-y-4 shadow-lg rounded-xs">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4 font-mono-meta text-xs">
                <div className="space-y-0.5">
                  <span className="text-neutral-500 uppercase block font-bold text-[10px] tracking-wider">ADMISSION NUMBER</span>
                  <span className="text-white font-bold text-sm tracking-wider">{submittedAdmissionNo || 'RECORDED'}</span>
                </div>
                <div className="space-y-0.5">
                  <span className="text-neutral-500 uppercase block font-bold text-[10px] tracking-wider">CATEGORY</span>
                  <span className="text-white font-bold text-sm tracking-wider">{selectedRole}</span>
                </div>
                <div className="space-y-0.5">
                  <span className="text-neutral-500 uppercase block font-bold text-[10px] tracking-wider">PASS CODE</span>
                  <span className="text-amber-300 font-bold text-sm tracking-wider">{submittedPassCode || 'ACTIVE'}</span>
                </div>
                <div className="space-y-0.5">
                  <span className="text-neutral-500 uppercase block font-bold text-[10px] tracking-wider">STATUS</span>
                  <span className="text-emerald-300 font-bold text-sm tracking-wider">SUBMITTED</span>
                </div>
              </div>

              {previewUrl && (
                <div className="border-t border-neutral-800 pt-4 flex items-center gap-3">
                  <div className="w-16 h-12 bg-black border border-neutral-700 overflow-hidden shrink-0 flex items-center justify-center">
                    <img src={previewUrl} alt="Submitted ID" className="w-full h-full object-contain" />
                  </div>
                  <div className="text-[11px] font-mono-meta text-neutral-400">
                    <p className="text-white font-bold">ID Photo Attached</p>
                    <p>Your ID photo has been received.</p>
                  </div>
                </div>
              )}
            </div>

            <div className="pt-2 flex flex-col sm:flex-row gap-3 justify-center">
              <button
                onClick={onReturnToFilm}
                className="bg-white hover:bg-neutral-200 active:scale-95 text-black py-3.5 px-6 font-impact text-sm uppercase tracking-wider transition-all cursor-pointer font-black border-2 border-white shadow-[3px_3px_0px_0px_rgba(0,0,0,1)]"
              >
                RETURN TO STAGE
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // STANDARD UPLOAD FORM VIEW
  return (
    <div className="min-h-screen w-full bg-gradient-to-b from-[#80131c] via-[#6f0f18] to-[#590a12] text-white flex flex-col p-4 sm:p-10 md:p-14 pb-20 sm:pb-14 selection:bg-black selection:text-white" id="registration-upload-screen">
      
      {/* Top Header */}
      <header className="flex justify-between items-center w-full z-20 shrink-0">
        <button
          onClick={onBack}
          className="group inline-flex items-center gap-2 bg-black text-white hover:bg-neutral-900 px-3.5 sm:px-5 py-2 sm:py-2.5 text-[11px] sm:text-sm font-impact uppercase tracking-wider transition-all duration-200 cursor-pointer shadow-[3px_3px_0px_0px_rgba(0,0,0,0.5)] active:translate-x-0.5 active:translate-y-0.5 border-2 border-black"
          aria-label="Back to Role Selection"
        >
          <ArrowLeft className="w-3.5 h-3.5 sm:w-5 sm:h-5 transition-transform group-hover:-translate-x-1 text-white" />
          <span>CHANGE ROLE</span>
        </button>

        {/* Desktop Top Middle Timer */}
        <div className="hidden sm:flex absolute left-1/2 -translate-x-1/2 top-0 justify-center">
          <CountdownTimer />
        </div>

        <span className="font-extrabold tracking-wider text-[11px] sm:text-sm text-white uppercase font-impact drop-shadow-sm">
          SFSHARMU 2026
        </span>
      </header>

      {/* Main Upload Card */}
      <main className="max-w-[490px] w-full mx-auto flex-1 py-6 sm:py-10 z-20 flex flex-col justify-center my-auto">
        <div className="bg-[#faf6f3] border border-[#ede4df] rounded-3xl sm:rounded-[28px] p-7 sm:p-9 md:p-10 shadow-[0_20px_50px_rgba(0,0,0,0.35)] space-y-6 text-[#2b0811] relative">
          
          {/* Header matching design mockup */}
          <div className="text-center pb-2">
            <div className="text-xs sm:text-[12px] font-bold uppercase tracking-[0.28em] text-[#78202d] mb-2.5">
              ENTRY CHECK
            </div>
            <h1 className="text-2xl sm:text-[30px] md:text-[32px] font-extrabold tracking-tight text-[#2b0811] leading-tight pt-1.5 mb-2">
              Student ID Verification
            </h1>
            <p className="text-xs sm:text-sm text-[#736664] font-normal mt-2">
              One entry per student
            </p>
          </div>

          <div className="space-y-6 sm:space-y-7 pt-1">
            
            {/* 1. School Admission Number Input (Gate 1 Instant Pre-Flight onBlur) */}
            <div className="space-y-1.5 text-left">
              <div className="flex items-center justify-between">
                <label 
                  htmlFor="school-admission-input"
                  className="block text-xs sm:text-sm font-semibold text-[#2f1c20]"
                >
                  Admission number
                </label>
                {admissionStatus === 'checking' && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Checking...
                  </span>
                )}
                {admissionStatus === 'valid' && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                    Eligible
                  </span>
                )}
                {admissionStatus === 'invalid' && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-700">
                    <AlertCircle className="w-3.5 h-3.5 stroke-[2.5]" />
                    Ineligible
                  </span>
                )}
                {admissionStatus === 'conflict' && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-700">
                    <AlertCircle className="w-3.5 h-3.5 stroke-[2.5]" />
                    Already Registered
                  </span>
                )}
                {admissionStatus === 'locked' && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-700">
                    <ShieldAlert className="w-3.5 h-3.5 stroke-[2.5]" />
                    Max Attempts Reached
                  </span>
                )}
              </div>

              <div className="relative">
                <input
                  ref={admissionInputRef}
                  id="school-admission-input"
                  type="text"
                  value={admissionNumber}
                  onChange={handleAdmissionChange}
                  onBlur={handleAdmissionBlur}
                  placeholder="e.g. G 2026-0842"
                  maxLength={40}
                  disabled={isSubmitting || circuitBreakerActive}
                  className={`w-full bg-[#fcfbf9] border rounded-2xl px-5 py-4 sm:py-4.5 min-h-[58px] sm:min-h-[62px] text-base sm:text-lg font-medium tracking-normal focus:outline-none transition-all shadow-2xs pr-12 ${
                    admissionStatus === 'valid'
                      ? 'border-emerald-600 focus:border-emerald-600 text-[#2f1c20]'
                      : admissionStatus === 'conflict' || admissionStatus === 'locked' || admissionStatus === 'invalid'
                      ? 'border-red-500 focus:border-red-600 text-red-900 bg-red-50/30'
                      : 'border-[#ded5cf] focus:border-[#78202d] text-[#2f1c20]'
                  }`}
                />
                <div className="absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none">
                  {admissionStatus === 'checking' && <Loader2 className="w-5 h-5 animate-spin text-amber-600" />}
                  {admissionStatus === 'valid' && <CheckCircle2 className="w-5 h-5 text-emerald-600" />}
                  {(admissionStatus === 'conflict' || admissionStatus === 'locked') && <AlertCircle className="w-5 h-5 text-red-600" />}
                </div>
              </div>

              {admissionMsg && admissionStatus !== 'idle' && (
                <p className={`text-[12px] font-medium pt-0.5 ${
                  admissionStatus === 'valid' ? 'text-emerald-700' : 'text-red-700'
                }`}>
                  {admissionMsg}
                </p>
              )}
            </div>

            {/* 2. School ID Card Photo Upload Area */}
            <div className="space-y-2 text-left pt-1">
              <label className="block text-xs sm:text-sm font-semibold text-[#2f1c20] mb-2">
                Student ID photo
              </label>

              {/* Hidden File Inputs */}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/*"
                onChange={handleFileChange}
                className="hidden"
                id="school-id-file-input"
                name="school_id_file"
              />
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/*"
                capture="environment"
                onChange={handleFileChange}
                className="hidden"
                id="school-id-camera-input"
                name="school_id_camera"
              />

              {isSubmitting ? (
                /* Gate 2: Live Verification Queue Progress Card */
                <div className="border-2 border-[#78202d]/30 rounded-2xl p-6 sm:p-7 bg-[#fdfaf8] shadow-sm flex flex-col items-center justify-center text-center gap-4">
                  <div className="relative flex items-center justify-center">
                    <div className="w-14 h-14 rounded-full bg-[#78202d]/10 flex items-center justify-center">
                      <Loader2 className="w-7 h-7 animate-spin text-[#78202d]" />
                    </div>
                    <div className="absolute -bottom-1 -right-1 bg-amber-500 text-white rounded-full p-1 shadow-xs">
                      <ShieldCheck className="w-3.5 h-3.5 stroke-[2.5]" />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <h3 className="text-base sm:text-lg font-extrabold text-[#2b0811]">
                      Verifying ID Card Authenticity
                    </h3>
                  </div>

                  {/* Live Progress Bar & Estimated Time */}
                  <div className="w-full bg-white border border-[#ded4cf] rounded-xl p-3.5 space-y-2">
                    <div className="flex items-center justify-between text-xs text-[#524442]">
                      <span className="font-semibold flex items-center gap-1.5 text-[#78202d]">
                        <Clock className="w-3.5 h-3.5" /> Estimated time
                      </span>
                      <span className="font-mono font-bold text-[#2b0811]">
                        ~{Math.max(2, 8 - submittingSeconds)}s
                      </span>
                    </div>
                    <div className="w-full bg-[#ede4df] h-2 rounded-full overflow-hidden">
                      <div 
                        className="bg-[#78202d] h-full transition-all duration-300"
                        style={{ width: `${Math.min(95, 15 + submittingSeconds * 11)}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-[#736664]">
                      Please keep this screen open · Your registration is processing
                    </p>
                  </div>
                </div>
              ) : !uploadedFile ? (
                /* Upload ID Photo Dropzone & Take Photo Button */
                <div className="flex flex-col gap-4 sm:gap-5">
                  {/* Non-Technical Photo Framing Hint Card */}
                  <div className="bg-[#fbf7f4] border border-[#e6ded8] rounded-2xl p-4 sm:p-5 text-left shadow-2xs space-y-3">
                    <div className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-xl bg-[#78202d]/10 flex items-center justify-center shrink-0 mt-0.5 text-[#78202d]">
                        <Camera className="w-4.5 h-4.5 stroke-[2.2]" />
                      </div>
                      <div className="space-y-1">
                        <h4 className="text-xs sm:text-sm font-bold text-[#2b0811] uppercase tracking-wide">
                          Photo Guideline
                        </h4>
                        <p className="text-xs sm:text-[13px] text-[#4a363a] font-medium leading-relaxed">
                          Take a <span className="font-bold text-[#78202d]">close, clear, and crisp</span> photo of your ID card. Please click a <span className="font-bold text-[#78202d]">full-length picture</span> starting from your own portrait photo down to the very end of the card.
                        </p>
                      </div>
                    </div>

                    {/* Quick Dos & Don'ts */}
                    <div className="bg-white border border-[#ded5cf] rounded-xl p-3 sm:p-3.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                        <div className="flex items-center gap-1.5 text-emerald-800">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          <span>Full length from your portrait to the end</span>
                        </div>
                        <div className="flex items-center gap-1.5 text-emerald-800">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          <span>Closer look, crisp and well-focused</span>
                        </div>
                        <div className="flex items-center gap-1.5 text-red-700">
                          <AlertCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                          <span>Do not cut off the bottom of the card</span>
                        </div>
                        <div className="flex items-center gap-1.5 text-red-700">
                          <AlertCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                          <span>Avoid blurry photos or heavy glare</span>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => fileInputRef.current?.click()}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click(); }}
                    className="border-2 border-dashed border-[#ded4cf] hover:border-[#78202d] bg-[#f8f4f1]/80 hover:bg-[#f5eeea] rounded-2xl py-8 sm:py-10 px-6 flex flex-col items-center justify-center gap-3 cursor-pointer transition-all group"
                  >
                    <UploadCloud className="w-9 h-9 sm:w-10 sm:h-10 text-[#78202d] stroke-[1.8] group-hover:scale-105 transition-transform" />
                    <span className="text-xs sm:text-sm font-semibold text-[#3b1d24] group-hover:text-[#78202d]">
                      Upload ID photo
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    className="w-full bg-white hover:bg-[#faf4f0] text-[#78202d] border-2 border-[#78202d] rounded-2xl min-h-[66px] sm:min-h-[72px] py-4.5 sm:py-5 px-7 text-lg sm:text-xl font-bold flex items-center justify-center gap-3.5 transition-all cursor-pointer shadow-xs hover:shadow-sm active:scale-[0.99] mb-3 sm:mb-4"
                  >
                    <Camera className="w-6 h-6 sm:w-7 sm:h-7 text-[#78202d] stroke-[2.2]" />
                    <span>Take photo</span>
                  </button>
                </div>
              ) : (
                /* Selected File Preview Box */
                <div className="flex flex-col gap-4">
                  <div className="border border-[#ded4cf] bg-[#f8f4f1] rounded-xl p-3.5 flex items-center gap-3.5 text-[#2b0811]">
                    {previewUrl && (
                      <div className="relative w-18 h-16 bg-white border border-[#ded4cf] rounded-lg shrink-0 overflow-hidden flex items-center justify-center">
                        <img
                          src={previewUrl}
                          alt="ID Preview"
                          className="w-full h-full object-contain"
                        />
                      </div>
                    )}
                    <div className="flex-1 min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 text-[#15803d] text-xs font-semibold">
                        <CheckCircle2 className="w-3.5 h-3.5 stroke-[2.5]" />
                        <span>Photo Selected</span>
                      </div>
                      <p className="text-xs sm:text-sm text-[#524442] truncate font-medium">
                        {uploadedFile.name} ({(uploadedFile.size / 1024).toFixed(0)} KB)
                      </p>
                      <button
                        type="button"
                        onClick={handleRemoveFile}
                        className="inline-flex items-center gap-1 text-[11px] sm:text-xs font-semibold text-[#78202d] hover:underline cursor-pointer pt-0.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Change</span>
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    className="w-full bg-white hover:bg-[#faf4f0] text-[#78202d] border-2 border-[#78202d] rounded-2xl min-h-[64px] sm:min-h-[70px] py-4.5 px-6 text-base sm:text-lg font-bold flex items-center justify-center gap-3 transition-colors cursor-pointer shadow-xs active:scale-[0.99] mb-3 sm:mb-4"
                  >
                    <Camera className="w-6 h-6 text-[#78202d] stroke-[2.2]" />
                    <span>Retake photo</span>
                  </button>
                </div>
              )}
            </div>

            {/* 3. Primary Continue Button (isolated with generous space) */}
            <div className="pt-10 sm:pt-14 mt-4 sm:mt-6 pb-2">
              <button
                type="button"
                onClick={() => handleProcessSubmission()}
                disabled={isSubmitting || batchSchedule.isBufferDay || admissionStatus === 'invalid'}
                className="w-full bg-[#6b1b2a] hover:bg-[#591421] active:scale-[0.99] text-white min-h-[62px] sm:min-h-[66px] py-4.5 sm:py-5 px-6 rounded-2xl font-bold text-base sm:text-lg flex items-center justify-center gap-3 transition-all cursor-pointer shadow-md hover:shadow-lg disabled:opacity-60 mt-3 sm:mt-4"
              >
                <span>Continue</span>
                <ArrowRight className="w-5 h-5 sm:w-6 sm:h-6 stroke-[2.5]" />
              </button>
            </div>

            {/* 4. Bottom Stepper */}
            <div className="flex flex-col items-center justify-center pt-3 sm:pt-4 select-none">
              <span className="text-xs text-[#8c807e] font-medium tracking-tight">
                Step 1 of 2
              </span>
            </div>

            {/* Error Message & Conflict Resolution */}
            {fileError && (
              <div className="space-y-2 pt-1 text-left">
                {isConflictError ? (
                  /* Specific Conflict Resolution Box */
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-300 rounded-xl p-3.5 shadow-sm">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 text-amber-700" />
                        <span className="font-bold text-amber-950 uppercase tracking-wide">
                          Already Registered
                        </span>
                      </div>
                      <p className="text-[11px] text-amber-900 pl-6 leading-relaxed">
                        {fileError || 'This ID card or admission number is already registered.'}
                      </p>
                    </div>
                  </div>
                ) : (
                  /* Standard Verification or Network Error */
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs font-medium text-red-900 bg-red-50 border border-red-300 rounded-xl p-3.5 shadow-sm">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 text-red-700" />
                        <span className="font-bold text-red-950">
                          {fileError || 'Verification failed. Please upload a clear photo of your ID card.'}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="w-full flex justify-between items-end z-10 pt-4 border-t border-white/10 shrink-0">
        <div className="font-impact text-white uppercase text-3xl sm:text-5xl tracking-[-0.06em] leading-[0.72] opacity-90 select-none drop-shadow-[0_2px_8px_rgba(0,0,0,0.4)]">
          STAGE
        </div>
        <div className="hidden sm:flex pb-2 text-white/70 text-right font-mono-meta text-[11px]">
          <span>2026 CULTURAL CELEBRATION</span>
        </div>
      </footer>

      {/* Gate 3: Circuit Breaker Modal (30s Cooldown when Queue is at Peak Capacity 6) */}
      {circuitBreakerActive && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6 animate-in fade-in duration-200">
          <div className="bg-[#faf6f3] border-2 border-[#78202d] rounded-3xl max-w-md w-full p-6 sm:p-8 shadow-2xl text-center space-y-5 text-[#2b0811] relative">
            <div className="w-16 h-16 rounded-full bg-amber-100 border-2 border-amber-300 text-amber-700 mx-auto flex items-center justify-center shadow-xs">
              <Timer className="w-8 h-8 stroke-[2.2] animate-pulse" />
            </div>

            <div className="space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-amber-800 bg-amber-100 inline-block px-3 py-0.5 rounded-full">
                Verification Line Full
              </div>
              <h2 className="text-xl sm:text-2xl font-black text-[#2b0811] leading-snug">
                Verification line is currently at peak capacity. Retry in 30 s
              </h2>
              <p className="text-xs sm:text-sm text-[#736664] leading-relaxed">
                6 students are currently in active verification. To maintain fast verification speeds and prevent server timeouts, your spot is saved.
              </p>
            </div>

            {/* 30-Second Countdown Gauge */}
            <div className="bg-white border border-[#ded4cf] rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between text-xs text-[#524442]">
                <span className="font-semibold text-[#78202d] flex items-center gap-1.5">
                  <Clock className="w-4 h-4" /> Auto-Retrying In
                </span>
                <span className="font-mono text-2xl font-black text-[#78202d]">
                  {circuitBreakerRemaining}s
                </span>
              </div>
              <div className="w-full bg-[#ede4df] h-2.5 rounded-full overflow-hidden">
                <div 
                  className="bg-[#78202d] h-full transition-all duration-1000 ease-linear rounded-full"
                  style={{ width: `${((30 - circuitBreakerRemaining) / 30) * 100}%` }}
                />
              </div>
              <p className="text-[11px] text-[#736664] flex items-center justify-center gap-1.5 font-medium">
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#78202d]" />
                Photo and details preserved. Auto-submitting at 0s.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  setCircuitBreakerActive(false);
                  handleProcessSubmission();
                }}
                className="flex-1 bg-[#78202d] hover:bg-[#591421] active:scale-98 text-white py-3.5 px-4 rounded-xl font-bold text-sm transition-all cursor-pointer shadow-sm"
              >
                Retry Now ({circuitBreakerRemaining}s)
              </button>
              <button
                type="button"
                onClick={() => setCircuitBreakerActive(false)}
                className="bg-transparent hover:bg-neutral-200/50 text-[#736664] py-3.5 px-4 rounded-xl font-semibold text-sm transition-all cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
