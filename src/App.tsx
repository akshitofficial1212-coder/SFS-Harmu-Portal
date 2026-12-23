import React, { useState, useEffect, useRef } from 'react';
import { ArrowUpRight, ArrowLeft, ArrowRight, X, Flame, Mic, Theater, PartyPopper, ChevronDown, CheckCircle2, ShieldCheck, Share2, AlertCircle, Lightbulb, Play, ArrowDown } from 'lucide-react';
import { IdUploadPage } from './components/IdUploadPage';
import { OrganizerDashboard } from './components/OrganizerDashboard';
import { ShareModal } from './components/ShareModal';
import { CountdownTimer } from './components/CountdownTimer';
import { isRegistrationClosed } from './lib/registrationDeadline';

const TOTAL_FRAMES = 577;

const getFramePath = (index: number) => {
  const pad = String(index + 1).padStart(3, '0');
  return `/assets/frames/frame_${pad}.webp`;
};

export type RoleType = 'Dancer' | 'Singer' | 'General Performer';

interface RoleOption {
  id: RoleType;
  title: string;
  description: string;
  icon: typeof Flame;
  badge: string;
  bgImage?: string;
  images?: string[];
}

const ROLE_OPTIONS: RoleOption[] = [
  {
    id: 'Dancer',
    title: 'Dancer',
    description: 'Command the stage with rhythm and live movement.',
    icon: Flame,
    badge: 'STAGE MOVEMENT',
    bgImage: '/assets/dancer-exact.jpg',
  },
  {
    id: 'Singer',
    title: 'Singer',
    description: 'Captivate the crowd with your vocal artistry.',
    icon: Mic,
    badge: 'LIVE VOCALS',
    bgImage: '/assets/singer-bg.jpg',
  },
  {
    id: 'General Performer',
    title: 'General Performer',
    description: 'Mono Act, Mimicry, Declamation, Fashion Show, Musical Instruments.',
    icon: Theater,
    badge: 'THEATRE & COMEDY',
    images: ['/assets/drama-exact.jpg', '/assets/comedy-bg.jpg'],
  },
];

export default function App() {
  // Page view state: 'film' | 'participate' | 'id-upload' | 'organizer'
  const [currentPage, setCurrentPage] = useState<'film' | 'participate' | 'id-upload' | 'organizer'>('film');
  const [selectedRole, setSelectedRole] = useState<RoleType>('Dancer');
  const [activeSlideIndex, setActiveSlideIndex] = useState<number>(0);
  const [isDismissed, setIsDismissed] = useState<boolean>(false);
  const [hasSubmitted, setHasSubmitted] = useState<boolean>(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState<boolean>(false);
  const [isDeadlineModalOpen, setIsDeadlineModalOpen] = useState<boolean>(false);
  const [isProcessModalOpen, setIsProcessModalOpen] = useState<boolean>(false);
  const [formData, setFormData] = useState({
    name: '',
    contact: '',
    notes: '',
  });

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // References to narrative beat elements for zero-overhead direct DOM updates
  const beat1Ref = useRef<HTMLDivElement>(null);
  const beat2Ref = useRef<HTMLDivElement>(null);
  const beat3Ref = useRef<HTMLDivElement>(null);
  const beat4Ref = useRef<HTMLDivElement>(null);

  // Frame store: persistent in-memory images, ZERO evictions, zero strobe
  const frameImagesRef = useRef<(HTMLImageElement | null)[]>(new Array(TOTAL_FRAMES).fill(null));
  const loadedFlagsRef = useRef<boolean[]>(new Array(TOTAL_FRAMES).fill(false));
  const lastDrawnFrameRef = useRef<number>(-1);

  // Smooth exponential lerp progress tracking (0.0 to 1.0)
  const smoothProgressRef = useRef<number>(0);
  const targetProgressRef = useRef<number>(0);
  const animFrameIdRef = useRef<number | null>(null);

  const [isFirstFrameLoaded, setIsFirstFrameLoaded] = useState<boolean>(false);

  // Scroll window to top whenever switching pages to prevent layout clipping
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [currentPage]);

  // Support direct URL access & deep-linking for shared applet URLs
  useEffect(() => {
    const handleUrlNavigation = () => {
      const hash = window.location.hash.toLowerCase();
      const params = new URLSearchParams(window.location.search);
      
      if (
        hash === '#audit' ||
        hash === '#organizer' ||
        params.get('portal') === 'organizer' ||
        params.get('audit') === 'true'
      ) {
        setCurrentPage('organizer');
      } else if (
        hash === '#upload' ||
        hash === '#id-upload' ||
        params.get('page') === 'upload' ||
        params.get('page') === 'id-upload' ||
        params.get('upload') === 'true'
      ) {
        setCurrentPage('id-upload');
      } else if (
        hash === '#participate' ||
        params.get('page') === 'participate' ||
        params.get('join') === 'true' ||
        params.get('audition') === 'true'
      ) {
        setCurrentPage('participate');
      }

      const roleParam = params.get('role');
      if (roleParam) {
        const normalized = roleParam.toLowerCase();
        if (normalized.includes('dance')) setSelectedRole('Dancer');
        else if (normalized.includes('sing')) setSelectedRole('Singer');
        else if (normalized.includes('general') || normalized.includes('comedy') || normalized.includes('drama')) {
          setSelectedRole('General Performer');
        }
      }

      if (params.get('share') === 'true' || hash === '#share') {
        setIsShareModalOpen(true);
      }

      if (hash === '#process' || hash === '#how-it-works' || params.get('process') === 'true') {
        setIsProcessModalOpen(true);
      }
    };
    handleUrlNavigation();
    window.addEventListener('hashchange', handleUrlNavigation);
    return () => window.removeEventListener('hashchange', handleUrlNavigation);
  }, []);

  // 2-second interval for General Performer (swapping drama and comedy images)
  useEffect(() => {
    if (currentPage !== 'participate') return;
    const interval = setInterval(() => {
      setActiveSlideIndex((prev) => (prev + 1) % 2);
    }, 2000);
    return () => clearInterval(interval);
  }, [currentPage]);

  const getClosestLoadedFrame = (frameIndex: number): HTMLImageElement | null => {
    if (loadedFlagsRef.current[frameIndex] && frameImagesRef.current[frameIndex]) {
      return frameImagesRef.current[frameIndex];
    }
    // Outward search for closest loaded keyframe
    for (let offset = 1; offset < TOTAL_FRAMES; offset++) {
      const prev = frameIndex - offset;
      if (prev >= 0 && loadedFlagsRef.current[prev] && frameImagesRef.current[prev]) {
        return frameImagesRef.current[prev];
      }
      const next = frameIndex + offset;
      if (next < TOTAL_FRAMES && loadedFlagsRef.current[next] && frameImagesRef.current[next]) {
        return frameImagesRef.current[next];
      }
    }
    return null;
  };

  const renderFrameToCanvas = (frameIndex: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const targetDrawable = getClosestLoadedFrame(frameIndex);
    if (!targetDrawable) return;

    const canvasWidth = canvas.width;
    const canvasHeight = canvas.height;
    const imgWidth = targetDrawable.naturalWidth || 1280;
    const imgHeight = targetDrawable.naturalHeight || 720;

    if (imgWidth === 0 || imgHeight === 0) return;

    const isPortrait = canvasHeight > canvasWidth;
    let drawWidth: number;
    let drawHeight: number;
    let drawX: number;
    let drawY: number;

    if (isPortrait) {
      // Balanced portrait framing: keeps dancer centered and sharp without overzooming
      const minCoverageScale = canvasWidth / (imgWidth * 0.52);
      const coverScale = canvasHeight / imgHeight;
      const portraitScale = Math.min(coverScale, Math.max(canvasWidth / imgWidth, minCoverageScale * 0.95));

      drawWidth = imgWidth * portraitScale;
      drawHeight = imgHeight * portraitScale;
      drawX = (canvasWidth - drawWidth) * 0.5;
      drawY = (canvasHeight - drawHeight) * 0.47;
    } else {
      const scale = Math.max(canvasWidth / imgWidth, canvasHeight / imgHeight);
      drawWidth = imgWidth * scale;
      drawHeight = imgHeight * scale;
      drawX = (canvasWidth - drawWidth) * 0.5;
      drawY = (canvasHeight - drawHeight) * 0.5;
    }

    ctx.fillStyle = '#c70717';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(
      targetDrawable,
      Math.round(drawX),
      Math.round(drawY),
      Math.round(drawWidth),
      Math.round(drawHeight)
    );
    lastDrawnFrameRef.current = frameIndex;
  };

  const resizeCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const isMobile = window.innerWidth < 768;
    const maxDpr = isMobile ? 1.5 : 2.0;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    const targetWidth = Math.round(window.innerWidth * dpr);
    const targetHeight = Math.round(window.innerHeight * dpr);

    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
    }

    const currentFrame = Math.max(
      0,
      Math.min(TOTAL_FRAMES - 1, Math.round(smoothProgressRef.current * (TOTAL_FRAMES - 1)))
    );
    renderFrameToCanvas(currentFrame);
  };

  const updateBeatElement = (
    el: HTMLElement | null,
    start: number,
    inEnd: number,
    outStart: number,
    end: number,
    isLast: boolean,
    progress: number
  ) => {
    if (!el) return;
    if (progress < start) {
      el.style.opacity = '0';
      el.style.transform = 'translate3d(0, 24px, 0)';
      el.style.pointerEvents = 'none';
      el.style.visibility = 'hidden';
    } else if (progress >= start && progress < inEnd) {
      const t = (progress - start) / (inEnd - start);
      el.style.opacity = String(Math.max(0, Math.min(1, t)));
      el.style.transform = `translate3d(0, ${(1 - t) * 20}px, 0)`;
      el.style.pointerEvents = t > 0.5 ? 'auto' : 'none';
      el.style.visibility = 'visible';
    } else if (progress >= inEnd && progress <= outStart) {
      el.style.opacity = '1';
      el.style.transform = 'translate3d(0, 0px, 0)';
      el.style.pointerEvents = 'auto';
      el.style.visibility = 'visible';
    } else if (isLast && progress > outStart) {
      el.style.opacity = '1';
      el.style.transform = 'translate3d(0, 0px, 0)';
      el.style.pointerEvents = 'auto';
      el.style.visibility = 'visible';
    } else if (progress > outStart && progress <= end) {
      const t = (progress - outStart) / (end - outStart);
      el.style.opacity = String(Math.max(0, Math.min(1, 1 - t)));
      el.style.transform = `translate3d(0, ${-t * 20}px, 0)`;
      el.style.pointerEvents = t < 0.5 ? 'auto' : 'none';
      el.style.visibility = 'visible';
    } else {
      el.style.opacity = '0';
      el.style.transform = 'translate3d(0, -24px, 0)';
      el.style.pointerEvents = 'none';
      el.style.visibility = 'hidden';
    }
  };

  useEffect(() => {
    if (currentPage !== 'film') return;

    let isCancelled = false;

    const loadFrame = (index: number): Promise<HTMLImageElement | null> => {
      if (loadedFlagsRef.current[index] && frameImagesRef.current[index]) {
        return Promise.resolve(frameImagesRef.current[index]);
      }
      return new Promise((resolve) => {
        const img = new Image();
        img.decoding = 'async';
        img.src = getFramePath(index);
        img.onload = () => {
          if (isCancelled) {
            resolve(null);
            return;
          }
          frameImagesRef.current[index] = img;
          loadedFlagsRef.current[index] = true;
          resolve(img);
        };
        img.onerror = () => {
          resolve(null);
        };
      });
    };

    // 1. Paint poster image immediately if frame 0 is loading
    const posterImg = new Image();
    posterImg.src = '/assets/dancer-poster.jpg';
    posterImg.onload = () => {
      if (!isCancelled && !loadedFlagsRef.current[0] && canvasRef.current) {
        frameImagesRef.current[0] = posterImg;
        loadedFlagsRef.current[0] = true;
        resizeCanvas();
      }
    };

    // 2. Preload first frame immediately for high-res first paint
    loadFrame(0).then(() => {
      if (isCancelled) return;
      setIsFirstFrameLoaded(true);
      resizeCanvas();
    });

    // 3. Staggered progressive loading pipeline
    const loadBatch = async (indices: number[], concurrency: number) => {
      for (let i = 0; i < indices.length; i += concurrency) {
        if (isCancelled) return;
        const batch = indices.slice(i, i + concurrency);
        await Promise.all(batch.map((idx) => loadFrame(idx)));
      }
    };

    // Phase 1: Keyframe anchors (every 12th frame across entire timeline)
    const p1: number[] = [];
    for (let i = 0; i < TOTAL_FRAMES; i += 12) {
      if (i !== 0) p1.push(i);
    }

    // Phase 2: Intermediate frames (every 3rd frame)
    const p2: number[] = [];
    for (let i = 0; i < TOTAL_FRAMES; i += 3) {
      if (i % 12 !== 0 && i !== 0) p2.push(i);
    }

    // Phase 3: All remaining frames (full 48fps)
    const p3: number[] = [];
    for (let i = 0; i < TOTAL_FRAMES; i++) {
      if (i % 3 !== 0) p3.push(i);
    }

    const startLoadingPipeline = async () => {
      await loadBatch(p1, 6);
      if (isCancelled) return;
      await loadBatch(p2, 6);
      if (isCancelled) return;
      await loadBatch(p3, 8);
    };

    startLoadingPipeline();

    // 4. Smooth continuous render loop with exponential lerp damping
    const renderLoop = () => {
      if (isCancelled) return;

      const scrollable = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const rawTargetProgress = Math.max(0, Math.min(1, window.scrollY / scrollable));
      targetProgressRef.current = rawTargetProgress;

      // Silky exponential lerp dampening eliminates mouse wheel tick stepping
      const diff = targetProgressRef.current - smoothProgressRef.current;
      if (Math.abs(diff) < 0.00002) {
        smoothProgressRef.current = targetProgressRef.current;
      } else {
        // 0.16 factor ensures responsive 60/120fps motion without lag or jitter
        smoothProgressRef.current += diff * 0.16;
      }

      const targetFrame = Math.max(
        0,
        Math.min(TOTAL_FRAMES - 1, Math.round(smoothProgressRef.current * (TOTAL_FRAMES - 1)))
      );

      if (targetFrame !== lastDrawnFrameRef.current) {
        renderFrameToCanvas(targetFrame);
      }

      // Direct DOM beat style updates (zero React re-render churn during scroll)
      updateBeatElement(beat1Ref.current, 0.00, 0.05, 0.18, 0.24, false, smoothProgressRef.current);
      updateBeatElement(beat2Ref.current, 0.25, 0.30, 0.43, 0.49, false, smoothProgressRef.current);
      updateBeatElement(beat3Ref.current, 0.50, 0.55, 0.67, 0.73, false, smoothProgressRef.current);
      updateBeatElement(beat4Ref.current, 0.74, 0.80, 0.99, 1.00, true, smoothProgressRef.current);

      animFrameIdRef.current = requestAnimationFrame(renderLoop);
    };

    animFrameIdRef.current = requestAnimationFrame(renderLoop);

    // Desktop click-and-drag scrubbing support
    let isMouseDown = false;
    let lastPointerY = 0;

    const handlePointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button === 0) {
        if ((e.target as HTMLElement)?.closest('button, a, input, select, textarea, [role="button"]')) return;
        isMouseDown = true;
        lastPointerY = e.clientY;
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (isMouseDown && e.pointerType === 'mouse') {
        const deltaY = lastPointerY - e.clientY;
        lastPointerY = e.clientY;
        window.scrollBy({ top: deltaY * 2.2, behavior: 'instant' });
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') {
        isMouseDown = false;
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (animFrameIdRef.current !== null) {
          cancelAnimationFrame(animFrameIdRef.current);
          animFrameIdRef.current = null;
        }
      } else {
        if (animFrameIdRef.current === null) {
          animFrameIdRef.current = requestAnimationFrame(renderLoop);
        }
      }
    };

    const handleResize = () => {
      resizeCanvas();
    };

    window.addEventListener('resize', handleResize, { passive: true });
    window.addEventListener('orientationchange', handleResize, { passive: true });
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    resizeCanvas();

    return () => {
      isCancelled = true;
      if (animFrameIdRef.current !== null) {
        cancelAnimationFrame(animFrameIdRef.current);
      }
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [currentPage]);

  // ==================== SCREEN 2: DEDICATED PARTICIPATION PAGE ====================
  if (currentPage === 'participate') {
    return (
      <div className="min-h-screen w-full bg-gradient-to-b from-[#80131c] via-[#6f0f18] to-[#590a12] text-white flex flex-col p-4 sm:p-10 md:p-14 pb-20 sm:pb-14 selection:bg-black selection:text-white" id="participation-page">
        {/* Top Header Navigation */}
        <header className="w-full z-20 shrink-0 flex flex-col gap-2.5 sm:gap-0">
          {/* Mobile Top Middle Timer */}
          <div className="sm:hidden w-full flex justify-center items-center">
            <CountdownTimer />
          </div>

          <div className="relative w-full flex items-center justify-between gap-3">
            <button
              onClick={() => {
                setCurrentPage('film');
                setHasSubmitted(false);
              }}
              className="group inline-flex items-center gap-2 bg-black text-white hover:bg-neutral-900 px-3.5 sm:px-5 py-2 sm:py-3 text-[11px] sm:text-sm font-impact uppercase tracking-wider transition-all duration-200 cursor-pointer shadow-[3px_3px_0px_0px_rgba(0,0,0,0.3)] active:translate-x-0.5 active:translate-y-0.5"
              aria-label="Return"
            >
              <ArrowLeft className="w-3.5 h-3.5 sm:w-5 sm:h-5 transition-transform group-hover:-translate-x-1" />
              <span>RETURN</span>
            </button>

            {/* Desktop Top Middle Timer */}
            <div className="hidden sm:flex absolute left-1/2 -translate-x-1/2 top-0 justify-center">
              <CountdownTimer />
            </div>

            <div className="flex items-center gap-2 sm:gap-3">
              <button
                type="button"
                onClick={() => setIsShareModalOpen(true)}
                className="inline-flex items-center gap-1.5 bg-black text-white hover:bg-neutral-800 px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-[11px] sm:text-xs font-impact uppercase tracking-wider transition-all border-2 border-black shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] cursor-pointer active:translate-x-0.5 active:translate-y-0.5"
                aria-label="Share this stage"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">SHARE</span>
              </button>

              <span className="font-black tracking-wider text-sm sm:text-base md:text-lg uppercase text-white font-impact drop-shadow-sm">
                SFSHARMU 2026
              </span>
            </div>
          </div>
        </header>

        {/* Main Content Stage */}
        <main className="max-w-4xl w-full mx-auto flex-1 py-4 sm:py-8 z-20 flex flex-col justify-start">
          <div className="space-y-4 sm:space-y-8 animate-in fade-in zoom-in-95 duration-300">
            
            {/* Stage Selection Header */}
            <div className="space-y-1.5 sm:space-y-2">
              <div className="flex items-center gap-2 text-[11px] sm:text-xs font-mono-meta text-white/90 uppercase font-bold tracking-wider">
                <span className="w-2 h-2 rounded-full bg-white shrink-0" />
                <span>Classes 6–9 · Open Auditions</span>
              </div>

              <h1
                id="prompt-header"
                className="font-impact text-white uppercase text-2xl xs:text-3xl sm:text-5xl md:text-6xl lg:text-[4rem] leading-[0.95] sm:leading-[0.9] tracking-tight sm:tracking-[-0.04em] break-words drop-shadow-[0_2px_10px_rgba(0,0,0,0.6)]"
              >
                Choose Your Stage
              </h1>
            </div>

            {/* Three Interactive Role Options (Optimized for Mobile Touch & Scroll) */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-6" id="role-options-grid">
              {ROLE_OPTIONS.map((role) => {
                const Icon = role.icon;
                const isSelected = selectedRole === role.id;
                const hasSingleBg = Boolean(role.bgImage);
                const hasMultiBg = Boolean(role.images && role.images.length > 0);

                return (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => setSelectedRole(role.id)}
                    className={`relative overflow-hidden text-left p-4 sm:p-7 border-3 sm:border-4 transition-all duration-200 cursor-pointer flex flex-col justify-between min-h-[115px] sm:min-h-[250px] group bg-black text-white ${
                      isSelected
                        ? 'border-white shadow-[6px_6px_0px_0px_rgba(0,0,0,1)] sm:shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] -translate-y-0.5'
                        : 'border-black hover:border-white/50 hover:shadow-[5px_5px_0px_0px_rgba(0,0,0,1)]'
                    }`}
                    aria-pressed={isSelected}
                  >
                    {/* Single background image */}
                    {hasSingleBg && (
                      <>
                        <img
                          src={role.bgImage}
                          alt={`${role.title} performance background`}
                          className="absolute inset-0 w-full h-full object-cover object-center opacity-85 group-hover:scale-105 transition-transform duration-300"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/75 to-black/40" />
                      </>
                    )}

                    {/* Alternating images cycling every 2 seconds (e.g. drama and standup comedy) */}
                    {hasMultiBg && role.images && (
                      <>
                        {role.images.map((imgSrc, imgIdx) => {
                          const isCurrent = activeSlideIndex === imgIdx;
                          return (
                            <img
                              key={imgSrc + imgIdx}
                              src={imgSrc}
                              alt={`${role.title} visual ${imgIdx + 1}`}
                              className={`absolute inset-0 w-full h-full object-cover object-center transition-all duration-700 ease-in-out transform ${
                                isCurrent
                                  ? 'opacity-85 scale-100'
                                  : 'opacity-0 scale-105 pointer-events-none'
                              }`}
                            />
                          );
                        })}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/75 to-black/40 z-[1]" />
                        {/* Slide status indicator */}
                        <div className="absolute top-3 right-3 sm:top-4 sm:right-4 z-10 flex gap-1 bg-black/70 px-2 py-1 border border-white/20">
                          {role.images.map((_, dotIdx) => (
                            <div
                              key={dotIdx}
                              className={`h-1.5 transition-all duration-300 ${
                                activeSlideIndex === dotIdx ? 'w-4 bg-white' : 'w-1.5 bg-white/40'
                              }`}
                            />
                          ))}
                        </div>
                      </>
                    )}

                    {/* Top Role Indicator */}
                    <div className="relative z-10 flex justify-between items-center w-full">
                      <div
                        className={`w-10 h-10 sm:w-12 sm:h-12 flex items-center justify-center border-2 shrink-0 ${
                          isSelected
                            ? 'bg-white text-black border-white shadow-sm'
                            : 'bg-black/70 text-white border-white/30 backdrop-blur-xs'
                        }`}
                      >
                        <Icon className="w-5 h-5 sm:w-6 sm:h-6" />
                      </div>
                      {isSelected ? (
                        <span className="inline-flex items-center gap-1.5 bg-white text-black text-[11px] sm:text-xs font-impact uppercase px-2.5 py-1 tracking-wider font-black shadow-sm">
                          <CheckCircle2 className="w-3.5 h-3.5 stroke-[2.5]" /> Selected
                        </span>
                      ) : (
                        <span className="text-[10px] sm:text-xs font-mono-meta uppercase tracking-wider font-semibold text-white/70">
                          Select
                        </span>
                      )}
                    </div>

                    {/* Role Title & Description */}
                    <div className="relative z-10 mt-3 sm:mt-5 space-y-1">
                      <h2
                        className="font-impact text-xl sm:text-2xl md:text-3xl uppercase tracking-tight leading-none text-white drop-shadow-sm"
                      >
                        {role.title}
                      </h2>
                      <p
                        className="text-[11px] sm:text-xs md:text-sm font-medium leading-snug sm:leading-relaxed text-neutral-200"
                      >
                        {role.description}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Continue to ID Verification */}
            <div className="mt-2 sm:mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 bg-black p-4 sm:p-5 border-2 border-white/20 text-white shadow-[6px_6px_0px_0px_rgba(0,0,0,0.4)]">
              <div className="flex items-center gap-2.5">
                <span className="text-[11px] sm:text-xs font-mono-meta uppercase tracking-wider text-neutral-400 font-bold">
                  Category:
                </span>
                <span className="font-impact text-lg sm:text-xl text-white uppercase tracking-wider">
                  {selectedRole}
                </span>
              </div>

              <button
                type="button"
                id="continue-to-id-upload-btn"
                onClick={() => {
                  if (isRegistrationClosed()) {
                    setIsDeadlineModalOpen(true);
                    return;
                  }
                  setCurrentPage('id-upload');
                }}
                className={`group w-full sm:w-auto inline-flex items-center justify-center gap-2.5 px-6 sm:px-8 py-3 sm:py-3.5 font-impact text-sm sm:text-base uppercase tracking-wider transition-all duration-200 cursor-pointer border-2 border-white shadow-[3px_3px_0px_0px_rgba(0,0,0,0.5)] active:translate-x-0.5 active:translate-y-0.5 shrink-0 ${
                  isRegistrationClosed()
                    ? 'bg-neutral-800 text-neutral-400 hover:bg-neutral-700'
                    : 'bg-white text-black hover:bg-neutral-200 font-black'
                }`}
              >
                <span>{isRegistrationClosed() ? 'REGISTRATION CLOSED' : `CONTINUE AS ${selectedRole.toUpperCase()}`}</span>
                <ArrowRight className="w-4 h-4 sm:w-5 sm:h-5 transition-transform group-hover:translate-x-1" />
              </button>
            </div>

          </div>
        </main>

        {/* Registration Closed Notice Modal */}
        {isDeadlineModalOpen && (
          <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-[#141414] border-4 border-black max-w-md w-full p-6 text-white shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-200">
              <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
                <div className="flex items-center gap-2 text-white font-impact text-xl uppercase tracking-wide">
                  <AlertCircle className="w-6 h-6 shrink-0 text-[#c70717]" />
                  <span>REGISTRATION CLOSED</span>
                </div>
                <button
                  onClick={() => setIsDeadlineModalOpen(false)}
                  className="text-neutral-400 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <p className="text-xs sm:text-sm text-neutral-300 font-mono-meta leading-relaxed">
                Registration is officially closed. Submissions are no longer accepted.
              </p>
              <button
                type="button"
                onClick={() => setIsDeadlineModalOpen(false)}
                className="w-full bg-black hover:bg-white hover:text-black text-white font-impact uppercase tracking-wider py-3 border-2 border-white transition-colors cursor-pointer text-sm font-black"
              >
                UNDERSTOOD
              </button>
            </div>
          </div>
        )}

        {/* Bottom Horizon Typography */}
        <footer className="w-full flex justify-between items-end z-10 pt-4 sm:pt-6 pb-2 border-t border-white/10 shrink-0" id="bottom-horizon-branding">
          <div className="font-impact text-white uppercase text-3xl sm:text-6xl md:text-7xl lg:text-[7rem] tracking-[-0.06em] leading-[0.72] opacity-90 select-none drop-shadow-[0_2px_8px_rgba(0,0,0,0.4)]">
            STAGE
          </div>
          <div className="hidden sm:flex pb-2 text-white/70 text-right font-mono-meta text-[11px] sm:text-xs">
            <span>2026 CULTURAL CELEBRATION</span>
          </div>
        </footer>

        {/* Universal Share Modal */}
        <ShareModal
          isOpen={isShareModalOpen}
          onClose={() => setIsShareModalOpen(false)}
          customUrl={typeof window !== 'undefined' ? `${window.location.origin}?page=participate&role=${encodeURIComponent(selectedRole)}` : undefined}
          title={`Join ${selectedRole} Audition - 2026 Cultural Celebration`}
          description={`Calling all performers! Step onto the stage as a ${selectedRole}. Sign up and upload your student ID:`}
        />
      </div>
    );
  }

  // ==================== SCREEN 3: DEDICATED STUDENT SCHOOL ID UPLOAD PAGE ====================
  if (currentPage === 'id-upload') {
    return (
      <IdUploadPage
        selectedRole={selectedRole}
        onBack={() => setCurrentPage('participate')}
        onReturnToFilm={() => setCurrentPage('film')}
        onOpenOrganizerPortal={() => setCurrentPage('organizer')}
      />
    );
  }

  // ==================== SCREEN 4: SECURE ORGANIZER REVIEW DASHBOARD ====================
  if (currentPage === 'organizer') {
    return (
      <OrganizerDashboard
        onBackToApp={() => setCurrentPage('film')}
      />
    );
  }

  // ==================== SCREEN 1: INTERACTIVE DANCE FILM ====================
  return (
    <main className="scroll-container" id="scroll-dancer-root">
      {/* Interactive Screen Stage with Canvas Accelerated Rendering */}
      <section
        ref={containerRef}
        className="stage-container"
        id="stage-container"
        aria-label="Interactive cultural celebration stage with live dancer film"
      >
        <canvas
          ref={canvasRef}
          className="dancer-canvas"
          id="dancer-canvas-player"
          aria-label="High performance canvas dance animation"
          style={{ opacity: isFirstFrameLoaded ? 1 : 0.85, transition: 'opacity 0.2s ease' }}
        />

        {/* High-Impact Editorial Layout Overlay (Graphic Brutalism) */}
        <div className="absolute inset-0 z-20 pointer-events-none flex flex-col justify-between p-4 sm:p-10 md:p-14 select-none overflow-hidden">
          
          {/* Top Bar Editorial Metadata with Top Middle Timer */}
          <header className="relative flex flex-col sm:flex-row justify-between items-center sm:items-start w-full text-white font-impact tracking-tight text-[11px] sm:text-sm uppercase z-20 gap-2 sm:gap-0">
            {/* Mobile Top Middle Timer */}
            <div className="sm:hidden w-full flex justify-center items-center pointer-events-auto">
              <CountdownTimer />
            </div>

            <div className="w-full sm:w-auto flex justify-between sm:justify-start items-center" id="top-left-metadata">
              <div className="flex flex-col leading-tight drop-shadow-md">
                <span className="font-black tracking-wider text-base sm:text-lg md:text-xl text-white uppercase">sfsharmucultural2026</span>
                <span className="bg-black text-white px-2 py-0.5 font-mono-meta text-[10px] sm:text-xs md:text-sm font-extrabold mt-1 tracking-wider inline-block w-fit">STAGE CALL 2026</span>
              </div>
            </div>

            {/* Desktop Top Middle Timer */}
            <div className="hidden sm:flex absolute left-1/2 -translate-x-1/2 top-0 pointer-events-auto">
              <CountdownTimer />
            </div>


          </header>

          {/* Sequential Scroll Stage Area */}
          <div className="max-w-4xl my-auto w-full relative min-h-[300px] sm:min-h-[360px] flex items-center z-20">
            
            {/* Beat 1: Massive Headline */}
            <div
              ref={beat1Ref}
              id="narrative-beat-1"
              style={{ opacity: 1, transform: 'translate3d(0, 0px, 0)', visibility: 'visible', pointerEvents: 'auto' }}
              className="absolute inset-x-0 transition-none will-change-transform"
            >
              <div className="inline-block bg-black text-white border border-white/30 px-2.5 py-1 text-[10px] sm:text-[11px] font-mono-meta uppercase tracking-wider mb-2.5 sm:mb-3 font-bold">
                THE INVITATION
              </div>
              <h1
                id="hero-talent-title"
                className="font-impact text-white uppercase leading-[0.92] sm:leading-[0.88] tracking-tight sm:tracking-[-0.045em] text-[2.2rem] xs:text-4xl sm:text-6xl md:text-7xl lg:text-[5.5rem] xl:text-[6.2rem] max-w-4xl drop-shadow-[0_4px_16px_rgba(0,0,0,0.65)] break-words"
              >
                GOT TALENT? Then Make a Start!
              </h1>
              <div className="mt-3 sm:mt-4">
                <button
                  type="button"
                  onClick={() => {
                    const scrollable = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
                    window.scrollTo({ top: scrollable * 0.35, behavior: 'smooth' });
                  }}
                  className="inline-flex items-center gap-1.5 bg-black text-white border border-white/30 hover:border-white px-2.5 sm:px-3 py-1 text-[10px] sm:text-[11px] font-mono-meta uppercase tracking-wider font-bold cursor-pointer transition-colors hover:bg-neutral-900 group"
                >
                  <span>SCROLL TO ENTER THE SPOTLIGHT</span>
                  <ChevronDown className="w-3 h-3 text-white transition-transform group-hover:translate-y-0.5" />
                </button>
              </div>
            </div>

            {/* Beat 2: Sub-Headline */}
            <div
              ref={beat2Ref}
              id="narrative-beat-2"
              style={{ opacity: 0, transform: 'translate3d(0, 24px, 0)', visibility: 'hidden', pointerEvents: 'none' }}
              className="absolute inset-x-0 transition-none will-change-transform"
            >
              <div className="inline-block bg-black text-white border border-white/30 px-2.5 py-1 text-[10px] sm:text-[11px] font-mono-meta uppercase tracking-wider mb-2.5 sm:mb-3 font-bold">
                THE SPOTLIGHT
              </div>
              <h2
                id="narrative-statement"
                className="font-impact text-white uppercase leading-[0.92] sm:leading-[0.88] tracking-tight sm:tracking-[-0.04em] text-[2rem] xs:text-3xl sm:text-6xl md:text-7xl lg:text-[5.4rem] max-w-3xl break-words drop-shadow-[0_4px_16px_rgba(0,0,0,0.65)]"
              >
                Let your talent take the stage.
              </h2>
              <p className="mt-3 sm:mt-4 text-sm sm:text-xl font-bold tracking-normal sm:tracking-tight text-white/95 max-w-lg drop-shadow-md">
                Every story begins with the courage to step forward.
              </p>
            </div>

            {/* Beat 3: Poetic Narrative */}
            <div
              ref={beat3Ref}
              id="narrative-beat-3"
              style={{ opacity: 0, transform: 'translate3d(0, 24px, 0)', visibility: 'hidden', pointerEvents: 'none' }}
              className="absolute inset-x-0 transition-none will-change-transform"
            >
              <div className="inline-block bg-black text-white border border-white/30 px-2.5 py-1 text-[10px] sm:text-[11px] font-mono-meta uppercase tracking-wider mb-2.5 sm:mb-3 font-bold">
                THE CELEBRATION
              </div>
              <h2
                id="narrative-celebration"
                className="font-impact text-white uppercase leading-[0.96] sm:leading-[0.92] tracking-tight sm:tracking-[-0.035em] text-[1.65rem] xs:text-2xl sm:text-5xl md:text-6xl lg:text-[4.5rem] max-w-3xl break-words drop-shadow-[0_4px_16px_rgba(0,0,0,0.65)]"
              >
                Dance with fire, sing with desire, and help us make this cultural celebration unforgettable.
              </h2>
            </div>

            {/* Beat 4: Action & Buttons */}
            <div
              ref={beat4Ref}
              id="narrative-beat-4"
              style={{ opacity: 0, transform: 'translate3d(0, 24px, 0)', visibility: 'hidden', pointerEvents: 'none' }}
              className="absolute inset-x-0 transition-none will-change-transform"
            >
              <div className="inline-block bg-black text-white border border-white/30 px-2.5 py-1 text-[10px] sm:text-[11px] font-mono-meta uppercase tracking-wider mb-2.5 sm:mb-3 font-bold">
                YOUR DECISION
              </div>
              <h2 className="font-impact text-white uppercase leading-[0.92] sm:leading-[0.9] tracking-tight sm:tracking-[-0.04em] text-[2rem] xs:text-3xl sm:text-5xl md:text-6xl lg:text-[5rem] max-w-3xl break-words drop-shadow-[0_4px_16px_rgba(0,0,0,0.65)]">
                Ready to take the stage?
              </h2>
              <p className="mt-2 text-xs sm:text-lg font-bold tracking-tight text-white/95 max-w-lg drop-shadow-md">
                Auditions and open calls are now officially open.
              </p>

              {/* Brutalist Button Group */}
              <div className="mt-5 sm:mt-8 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 pointer-events-auto" id="hero-actions-container">
                
                {/* Primary Button: "I Want to Participate" -> Navigates to dedicated page */}
                <button
                  id="btn-participate-primary"
                  onClick={() => {
                    setIsDismissed(false);
                    setCurrentPage('participate');
                  }}
                  className="group w-full sm:w-auto inline-flex items-stretch bg-black text-white hover:bg-neutral-900 transition-all duration-200 active:scale-[0.98] shadow-2xl cursor-pointer border-2 border-white"
                  aria-label="I Want to Participate in the Cultural Celebration"
                >
                  <span className="flex-1 sm:flex-none px-5 sm:px-7 py-3.5 sm:py-4 text-xs sm:text-sm md:text-base font-impact tracking-wider uppercase flex items-center justify-center font-black">
                    I Want to Participate
                  </span>
                  <span className="bg-white group-hover:bg-neutral-200 px-3.5 sm:px-4 flex items-center justify-center transition-colors border-l-2 border-white text-black">
                    <ArrowUpRight className="w-5 h-5 sm:w-6 sm:h-6 stroke-[3] transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
                  </span>
                </button>

                {/* Secondary Button: "I Dont Want" */}
                <button
                  id="btn-dont-want-secondary"
                  onClick={() => {
                    setIsDismissed(true);
                  }}
                  className="w-full sm:w-auto inline-flex items-center justify-center px-5 sm:px-6 py-3.5 sm:py-4 text-xs sm:text-sm md:text-base font-impact tracking-wider uppercase border-2 border-white bg-black/80 text-white hover:bg-white hover:text-black transition-all duration-200 active:scale-[0.98] cursor-pointer shadow-lg"
                  aria-label="I Dont Want"
                >
                  I Dont Want
                </button>

              </div>

              {/* Dismissal Feedback Notice */}
              {isDismissed && (
                <div
                  id="dismissal-notice-toast"
                  onClick={() => setIsDismissed(false)}
                  className="mt-4 pointer-events-auto inline-flex items-center gap-3 bg-black/95 backdrop-blur-md text-white text-xs sm:text-sm px-4 py-2.5 border border-white/30 shadow-lg animate-in fade-in slide-in-from-top-2 duration-300 max-w-xl cursor-pointer"
                  title="Click to dismiss"
                >
                  <span className="font-medium text-white/95">
                    No problem! Got a friend who belongs on stage? Share the link with them!
                  </span>
                </div>
              )}
            </div>

          </div>

          {/* Bottom Horizon Watermark Typography mirroring "REATIG" from reference image */}
          <footer className="w-full flex justify-between items-end z-10 pt-4" id="bottom-horizon-branding">
            <div className="font-impact text-white uppercase text-4xl sm:text-6xl md:text-8xl lg:text-[9.5rem] tracking-[-0.06em] leading-[0.72] opacity-90 pointer-events-none select-none drop-shadow-[0_2px_8px_rgba(0,0,0,0.4)]">
              STAGE
            </div>
            <div className="hidden sm:flex pb-2 text-white/70 text-right font-mono-meta text-[11px] sm:text-xs">
              <span>2026 CULTURAL CELEBRATION</span>
            </div>
          </footer>

        </div>
      </section>

      {/* Interactive Process Breakdown Modal (In Simple Terms) */}
      {isProcessModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-neutral-950 border-4 border-white max-w-2xl w-full p-5 sm:p-8 text-white shadow-2xl space-y-6 animate-in fade-in zoom-in-95 duration-200 max-h-[90vh] overflow-y-auto my-auto">
            
            {/* Modal Header */}
            <div className="flex items-start justify-between border-b-2 border-neutral-800 pb-4">
              <div className="space-y-1">
                <span className="inline-block bg-[#c70717] text-white px-2.5 py-0.5 font-mono-meta text-[10px] sm:text-xs font-bold uppercase tracking-wider">
                  OFFICIAL PROCEDURE
                </span>
                <h2 className="font-impact text-2xl sm:text-4xl uppercase tracking-tight text-white">
                  How The Process Works (In Simple Terms)
                </h2>
                <p className="text-xs text-neutral-400 font-mono-meta">
                  4 simple steps from registration to taking the grand stage at sfsharmucultural2026.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsProcessModalOpen(false)}
                className="bg-black hover:bg-neutral-800 text-white p-2 border border-neutral-700 transition-colors cursor-pointer shrink-0"
                aria-label="Close process modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Step-by-Step Breakdown */}
            <div className="space-y-4">
              
              {/* Step 1 */}
              <div className="bg-black border-2 border-neutral-800 p-4 sm:p-5 flex gap-4 items-start">
                <div className="w-9 h-9 sm:w-11 sm:h-11 bg-[#c70717] text-white font-impact text-lg sm:text-xl flex items-center justify-center shrink-0 border border-white">
                  01
                </div>
                <div className="space-y-1 flex-1">
                  <div className="flex items-center justify-between flex-wrap gap-1">
                    <h3 className="font-impact text-base sm:text-lg uppercase text-white tracking-wide">
                      Select Your Performance Role
                    </h3>
                    <span className="text-[10px] font-mono-meta bg-neutral-900 px-2 py-0.5 text-amber-400 font-bold border border-neutral-800">
                      1 ROLE PER STUDENT
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-neutral-300 font-mono-meta leading-relaxed">
                    Choose <strong>Dancer</strong>, <strong>Singer</strong>, or <strong>General Performer</strong> (Drama, Standup Comedy, Theatre). Every student is allowed 1 performance entry.
                  </p>
                </div>
              </div>

              {/* Step 2 */}
              <div className="bg-black border-2 border-neutral-800 p-4 sm:p-5 flex gap-4 items-start">
                <div className="w-9 h-9 sm:w-11 sm:h-11 bg-white text-black font-impact text-lg sm:text-xl flex items-center justify-center shrink-0 border border-black font-black">
                  02
                </div>
                <div className="space-y-1 flex-1">
                  <div className="flex items-center justify-between flex-wrap gap-1">
                    <h3 className="font-impact text-base sm:text-lg uppercase text-white tracking-wide">
                      Upload 2026-27 Student ID Photo
                    </h3>
                    <span className="text-[10px] font-mono-meta bg-neutral-900 px-2 py-0.5 text-emerald-400 font-bold border border-neutral-800">
                      INSTANT RECEIPT
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-neutral-300 font-mono-meta leading-relaxed">
                    Type your <strong>School Admission Number</strong> (e.g. ADM-2026-0842) and snap or upload a photo of your Student ID Card. You receive an official Entry # and Pass Code.
                  </p>
                </div>
              </div>

              {/* Step 3 */}
              <div className="bg-black border-2 border-neutral-800 p-4 sm:p-5 flex gap-4 items-start">
                <div className="w-9 h-9 sm:w-11 sm:h-11 bg-amber-500 text-black font-impact text-lg sm:text-xl flex items-center justify-center shrink-0 border border-white font-black">
                  03
                </div>
                <div className="space-y-1 flex-1">
                  <div className="flex items-center justify-between flex-wrap gap-1">
                    <h3 className="font-impact text-base sm:text-lg uppercase text-white tracking-wide">
                      Organizer Audit & Verification
                    </h3>
                    <span className="text-[10px] font-mono-meta bg-neutral-900 px-2 py-0.5 text-amber-300 font-bold border border-neutral-800">
                      OFFICIAL REVIEW
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-neutral-300 font-mono-meta leading-relaxed">
                    Organizers review uploaded student ID cards on the secure Organizer Portal (`#organizer`) to verify admission authenticity and enforce eligibility (Classes 6-9).
                  </p>
                </div>
              </div>

              {/* Step 4 */}
              <div className="bg-black border-2 border-neutral-800 p-4 sm:p-5 flex gap-4 items-start">
                <div className="w-9 h-9 sm:w-11 sm:h-11 bg-emerald-500 text-black font-impact text-lg sm:text-xl flex items-center justify-center shrink-0 border border-white font-black">
                  04
                </div>
                <div className="space-y-1 flex-1">
                  <div className="flex items-center justify-between flex-wrap gap-1">
                    <h3 className="font-impact text-base sm:text-lg uppercase text-white tracking-wide">
                      Audition Call & Grand Stage
                    </h3>
                    <span className="text-[10px] font-mono-meta bg-neutral-900 px-2 py-0.5 text-emerald-300 font-bold border border-neutral-800">
                      LIVE PERFORMANCE
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-neutral-300 font-mono-meta leading-relaxed">
                    Approved performers receive audition schedule time slots and perform live on stage with synchronized background motion scores, lights, and audio setup.
                  </p>
                </div>
              </div>

            </div>

            {/* Modal Actions */}
            <div className="pt-2 flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                onClick={() => {
                  setIsProcessModalOpen(false);
                  setCurrentPage('participate');
                }}
                className="flex-1 bg-white hover:bg-neutral-200 text-black py-3.5 px-5 font-impact text-sm uppercase tracking-wider font-black transition-all cursor-pointer border-2 border-white text-center shadow-[3px_3px_0px_0px_rgba(0,0,0,1)]"
              >
                START REGISTRATION NOW
              </button>
              <button
                type="button"
                onClick={() => setIsProcessModalOpen(false)}
                className="bg-black hover:bg-neutral-900 text-white py-3.5 px-6 font-impact text-sm uppercase tracking-wider transition-all cursor-pointer border-2 border-neutral-700 text-center"
              >
                CLOSE GUIDE
              </button>
            </div>

          </div>
        </div>
      )}

      {/* Universal Share Modal */}
      <ShareModal
        isOpen={isShareModalOpen}
        onClose={() => setIsShareModalOpen(false)}
        title="sfsharmucultural2026 – Cultural Celebration Stage"
        description="GOT TALENT? Then Make a Start! Auditions are open for Dancers, Singers, and General Performers. Join now:"
      />
    </main>
  );
}
