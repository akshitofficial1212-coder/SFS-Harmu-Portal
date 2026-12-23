import React, { useState, useEffect } from 'react';
import { 
  X, 
  Share2, 
  Copy, 
  Check, 
  QrCode, 
  ExternalLink, 
  Sparkles,
  MessageCircle,
  Smartphone,
  Instagram
} from 'lucide-react';
import { copyToClipboard, shareApplet, getShareableUrl } from '../lib/shareUtils';

interface ShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  customUrl?: string;
  title?: string;
  description?: string;
}

export function ShareModal({ 
  isOpen, 
  onClose, 
  customUrl, 
  title = 'sfsharmucultural2026 – Cultural Celebration Stage', 
  description = 'GOT TALENT? Then Make a Start! Auditions are open for Dancers, Singers, and General Performers.' 
}: ShareModalProps) {
  const [copied, setCopied] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [shareUrl, setShareUrl] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const target = customUrl || getShareableUrl() || window.location.href;
      setShareUrl(target);
    }
  }, [customUrl, isOpen]);

  if (!isOpen) return null;

  const handleCopy = async () => {
    const success = await copyToClipboard(shareUrl);
    if (success) {
      setCopied(true);
      setStatusMessage('Link copied to clipboard!');
      setTimeout(() => {
        setCopied(false);
        setStatusMessage(null);
      }, 2500);
    } else {
      setStatusMessage('Please copy link manually: ' + shareUrl);
    }
  };

  const handleNativeShare = async () => {
    const result = await shareApplet({
      title,
      text: description,
      url: shareUrl,
    });

    if (result === 'shared') {
      setStatusMessage('Shared successfully!');
      setTimeout(() => setStatusMessage(null), 2500);
    } else if (result === 'copied') {
      setCopied(true);
      setStatusMessage('Link copied to clipboard!');
      setTimeout(() => {
        setCopied(false);
        setStatusMessage(null);
      }, 2500);
    }
  };

  const handleInstagramClick = async () => {
    // Copy formatted invitation message and portal link to clipboard so it's ready to paste
    const fullMessage = `${title}\n${description}\n\nJoin here: ${shareUrl}`;
    await copyToClipboard(fullMessage);
    setCopied(true);
    setStatusMessage('Link copied! Opening Instagram Direct to choose recipient...');
    setTimeout(() => {
      setCopied(false);
      setStatusMessage(null);
    }, 4000);

    // Deep link directly to Instagram Direct Messages on mobile devices
    if (typeof window !== 'undefined') {
      const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
      if (isMobile) {
        window.location.href = 'instagram://direct_inbox';
      }
    }
  };

  // Encoded URLs for social sharing
  const encodedUrl = encodeURIComponent(shareUrl);
  const encodedText = encodeURIComponent(`${title}\n${description}\n\nJoin here: `);
  const whatsappUrl = `https://api.whatsapp.com/send?text=${encodedText}${encodedUrl}`;
  const instagramDirectUrl = 'https://www.instagram.com/direct/inbox/';
  const mailUrl = `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(`${description}\n\nAccess the portal here: ${shareUrl}`)}`;

  // High-contrast simple QR code SVG generator using standard public QR API fallback
  const qrApiUrl = `https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=${encodeURIComponent(shareUrl)}&color=0-0-0&bgcolor=255-255-255&margin=1`;

  return (
    <div 
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-modal-title"
      onClick={onClose}
    >
      <div 
        className="relative w-full max-w-lg bg-black border-4 border-neutral-800 p-6 sm:p-8 shadow-[12px_12px_0px_0px_rgba(0,0,0,1)] text-white my-auto selection:bg-neutral-800 selection:text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 p-2 bg-neutral-900 text-white hover:text-neutral-300 transition-colors cursor-pointer border-2 border-neutral-800"
          aria-label="Close share modal"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Modal Header */}
        <div className="space-y-1 pr-10 border-b-2 border-neutral-800 pb-4">
          <div className="inline-flex items-center gap-1.5 bg-black text-white px-2.5 py-0.5 text-xs font-mono-meta uppercase tracking-wider font-black border border-white/40">
            <Share2 className="w-3.5 h-3.5" />
            <span>SHARE APPLET</span>
          </div>
          <h2 id="share-modal-title" className="font-impact text-2xl sm:text-3xl uppercase tracking-tight text-white drop-shadow-sm">
            Share Celebration Stage
          </h2>
          <p className="text-xs sm:text-sm font-semibold text-neutral-300">
            Send the audition portal link to friends, performers, or organizers.
          </p>
        </div>

        {/* Status Notification */}
        {statusMessage && (
          <div className="mt-4 p-3 bg-neutral-900 border border-white/40 text-white font-mono-meta text-xs font-bold uppercase tracking-wider flex items-center gap-2 animate-in fade-in">
            <Check className="w-4 h-4 text-green-400 stroke-[2.5]" />
            <span>{statusMessage}</span>
          </div>
        )}

        {/* URL Input & Quick Copy Row */}
        <div className="mt-5 space-y-2">
          <label htmlFor="share-portal-direct-url" className="block text-[11px] font-mono-meta uppercase tracking-wider font-bold text-neutral-300">
            DIRECT PORTAL LINK
          </label>
          <div className="flex gap-2">
            <input
              id="share-portal-direct-url"
              name="share_portal_url"
              type="text"
              readOnly
              value={shareUrl}
              onClick={(e) => (e.target as HTMLInputElement).select()}
              className="flex-1 bg-neutral-900 border-2 border-neutral-700 px-3 py-2.5 font-mono-meta text-xs font-bold text-white select-all focus:outline-none focus:border-white"
            />
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center justify-center gap-1.5 bg-black hover:bg-neutral-800 text-white px-4 py-2.5 font-impact text-xs uppercase tracking-wider transition-colors cursor-pointer border-2 border-white shrink-0 active:translate-x-0.5 active:translate-y-0.5 font-black"
            >
              {copied ? <Check className="w-4 h-4 stroke-[3]" /> : <Copy className="w-4 h-4" />}
              <span>{copied ? 'COPIED' : 'COPY'}</span>
            </button>
          </div>
        </div>

        {/* Quick Action Buttons */}
        <div className="mt-5 grid grid-cols-2 gap-3">
          {/* Native System Share */}
          <button
            type="button"
            onClick={handleNativeShare}
            className="flex items-center justify-center gap-2 bg-black hover:bg-neutral-800 text-white p-3 font-impact text-xs uppercase tracking-wider transition-colors cursor-pointer border-2 border-white shadow-[3px_3px_0px_0px_rgba(0,0,0,1)] active:translate-x-0.5 active:translate-y-0.5 font-black"
          >
            <Smartphone className="w-4 h-4" />
            <span>NATIVE SHARE</span>
          </button>

          {/* Toggle QR Code */}
          <button
            type="button"
            onClick={() => setShowQr(!showQr)}
            className="flex items-center justify-center gap-2 bg-neutral-900 hover:bg-neutral-800 text-white p-3 font-impact text-xs uppercase tracking-wider transition-colors cursor-pointer border-2 border-neutral-700 shadow-[3px_3px_0px_0px_rgba(0,0,0,1)] active:translate-x-0.5 active:translate-y-0.5"
          >
            <QrCode className="w-4 h-4 text-white" />
            <span>{showQr ? 'HIDE QR' : 'SCAN QR CODE'}</span>
          </button>
        </div>

        {/* QR Code Card */}
        {showQr && (
          <div className="mt-4 p-4 bg-neutral-900 border-2 border-neutral-700 flex flex-col items-center justify-center gap-3 animate-in fade-in zoom-in-95">
            <span className="text-[11px] font-mono-meta font-bold uppercase text-neutral-300">
              SCAN WITH PHONE CAMERA
            </span>
            <div className="p-2 bg-white border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)]">
              <img 
                src={qrApiUrl} 
                alt="Applet Share QR Code" 
                className="w-44 h-44 object-contain"
                loading="lazy"
              />
            </div>
            <span className="text-[10px] font-mono-meta text-neutral-400 text-center max-w-xs">
              Directly opens the 2026 Cultural Celebration portal on mobile.
            </span>
          </div>
        )}

        {/* Social Share Badges */}
        <div className="mt-5 pt-4 border-t-2 border-neutral-800">
          <span className="block text-[11px] font-mono-meta uppercase tracking-wider font-bold text-neutral-400 mb-2.5">
            SHARE VIA SOCIAL & MESSENGERS
          </span>
          <div className="grid grid-cols-3 gap-2">
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex flex-col items-center justify-center p-2.5 bg-green-600 hover:bg-green-700 text-white font-mono-meta text-[10px] font-bold uppercase border-2 border-black transition-colors"
            >
              <MessageCircle className="w-4 h-4 mb-1" />
              <span>WhatsApp</span>
            </a>
            <a
              href={instagramDirectUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={handleInstagramClick}
              className="flex flex-col items-center justify-center p-2.5 bg-gradient-to-tr from-[#f09433] via-[#dc2743] to-[#bc1888] hover:opacity-90 text-white font-mono-meta text-[10px] font-bold uppercase border-2 border-black transition-opacity cursor-pointer shadow-sm active:translate-x-0.5 active:translate-y-0.5"
              aria-label="Open Instagram DM page"
              title="Open Instagram DM"
            >
              <Instagram className="w-4 h-4 mb-1" />
              <span>Instagram DM</span>
            </a>
            <a
              href={mailUrl}
              className="flex flex-col items-center justify-center p-2.5 bg-neutral-800 hover:bg-neutral-700 text-white font-mono-meta text-[10px] font-bold uppercase border-2 border-neutral-700 transition-colors"
            >
              <ExternalLink className="w-4 h-4 mb-1" />
              <span>Email</span>
            </a>
          </div>
        </div>

        {/* Footer Note */}
        <div className="mt-5 text-center">
          <span className="text-[10px] font-mono-meta text-neutral-500">
            2026 Cultural Celebration • Universal Share Gateway
          </span>
        </div>
      </div>
    </div>
  );
}
