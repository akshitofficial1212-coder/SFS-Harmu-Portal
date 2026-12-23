import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Sparkles, X, CheckCircle, HeartHandshake, Music, Flame, ChevronRight, User, Mail, Award } from 'lucide-react';

interface HeroSectionProps {
  onExploreScroll?: () => void;
}

export default function HeroSection({ onExploreScroll }: HeroSectionProps) {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [showDeclineNotice, setShowDeclineNotice] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    talentCategory: 'Dance',
    performanceTitle: '',
  });

  const handleParticipateClick = () => {
    setShowDeclineNotice(false);
    setIsModalOpen(true);
  };

  const handleDeclineClick = () => {
    setIsModalOpen(false);
    setShowDeclineNotice(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name.trim()) return;
    setSubmitted(true);
  };

  const handleReset = () => {
    setSubmitted(false);
    setIsModalOpen(false);
    setFormData({
      name: '',
      email: '',
      talentCategory: 'Dance',
      performanceTitle: '',
    });
  };

  return (
    <>
      {/* Hero Section Container */}
      <div 
        id="hero-section"
        className="relative z-20 w-full pointer-events-none flex flex-col items-center justify-between min-h-[100dvh] px-4 sm:px-6 md:px-12 py-8 sm:py-12"
      >
        {/* Top Branding Pill / Badge */}
        <header className="pointer-events-auto flex items-center justify-between w-full max-w-5xl">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-black/40 backdrop-blur-md border border-white/15 text-white/90 text-xs sm:text-sm font-medium tracking-wide shadow-lg">
            <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
            <span>Cultural Celebration 2026</span>
          </div>

          <div className="hidden sm:flex items-center gap-3 text-xs tracking-wider uppercase text-white/70 font-mono">
            <span>Live Stage</span>
            <span className="text-white/30">•</span>
            <span>Open Call</span>
          </div>
        </header>

        {/* Center Content Card */}
        <main className="pointer-events-auto my-auto max-w-2xl w-full text-center flex flex-col items-center">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
            className="w-full flex flex-col items-center"
          >
            {/* Main Headline */}
            <h1 
              id="hero-title"
              className="text-3xl sm:text-4xl md:text-5xl lg:text-6xl font-extrabold text-white tracking-tight leading-[1.12] drop-shadow-md text-balance"
            >
              GOT TALENT? <br />
              <span className="text-amber-300 drop-shadow-sm">Then Make a Start!</span>
            </h1>

            {/* Subheading and Description */}
            <div className="mt-4 sm:mt-5 space-y-2 max-w-xl mx-auto">
              <p 
                id="hero-tagline"
                className="text-lg sm:text-xl font-semibold text-white/95 tracking-wide"
              >
                Let your talent take the stage.
              </p>
              <p 
                id="hero-description"
                className="text-sm sm:text-base text-white/80 leading-relaxed font-normal px-2 text-balance"
              >
                Dance with fire, sing with desire, and help us make this cultural celebration unforgettable.
              </p>
            </div>

            {/* Action Buttons */}
            <div 
              id="hero-cta-group"
              className="mt-7 sm:mt-9 flex flex-col sm:flex-row items-center justify-center gap-3.5 sm:gap-4 w-full max-w-md px-2"
            >
              {/* Primary: I Want to Participate */}
              <button
                id="btn-participate"
                type="button"
                onClick={handleParticipateClick}
                className="w-full sm:w-auto flex-1 min-h-[48px] px-6 py-3.5 rounded-xl bg-white text-[#90000e] hover:bg-amber-100 active:scale-[0.98] font-bold text-sm sm:text-base tracking-wide shadow-xl hover:shadow-2xl transition-all duration-150 flex items-center justify-center gap-2.5 cursor-pointer focus:outline-none focus:ring-2 focus:ring-amber-300 focus:ring-offset-2 focus:ring-offset-black"
                aria-label="I Want to Participate in the celebration"
              >
                <Flame className="w-4 h-4 text-amber-600 fill-amber-500" />
                <span>I Want to Participate</span>
                <ChevronRight className="w-4 h-4 opacity-70" />
              </button>

              {/* Secondary: I Dont Want */}
              <button
                id="btn-dont-want"
                type="button"
                onClick={handleDeclineClick}
                className="w-full sm:w-auto flex-1 min-h-[48px] px-6 py-3.5 rounded-xl bg-black/40 hover:bg-black/60 active:scale-[0.98] text-white/85 hover:text-white border border-white/20 backdrop-blur-md font-medium text-sm sm:text-base tracking-wide transition-all duration-150 flex items-center justify-center gap-2 cursor-pointer focus:outline-none focus:ring-2 focus:ring-white/40"
                aria-label="I Do Not Want to Participate"
              >
                <span>I Dont Want</span>
              </button>
            </div>
          </motion.div>
        </main>

        {/* Bottom Scroll Cue */}
        <footer className="pointer-events-auto flex flex-col items-center gap-2 text-center pb-2">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/30 backdrop-blur-sm border border-white/10 text-white/70 text-xs">
            <span className="w-1.5 h-1.5 rounded-full bg-white/60 animate-bounce" />
            <span>Scroll or swipe on screen to control the dance film</span>
          </div>
        </footer>
      </div>

      {/* Decline Feedback Banner */}
      <AnimatePresence>
        {showDeclineNotice && (
          <motion.div
            id="decline-notice"
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="fixed bottom-6 left-1/2 -translate-x-1/2 z-30 w-[92%] max-w-lg p-4 rounded-2xl bg-neutral-900/90 backdrop-blur-xl border border-white/15 shadow-2xl text-white flex items-center justify-between gap-3"
          >
            <div className="flex items-start gap-3">
              <HeartHandshake className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs sm:text-sm text-white/85">
                <p className="font-semibold text-white">No problem!</p>
                <p className="text-white/70 mt-0.5">Got a friend who's interested? Share the stage with them!</p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setShowDeclineNotice(false);
                  setIsModalOpen(true);
                }}
                className="px-2.5 py-1 text-xs font-semibold text-amber-300 hover:text-amber-200 underline underline-offset-2 cursor-pointer"
              >
                Change mind
              </button>
              <button
                type="button"
                onClick={() => setShowDeclineNotice(false)}
                className="p-1 rounded-lg text-white/60 hover:text-white hover:bg-white/10 cursor-pointer"
                aria-label="Dismiss notification"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Participation Registration Modal */}
      <AnimatePresence>
        {isModalOpen && (
          <div 
            id="participate-modal-backdrop"
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md overflow-y-auto"
            role="dialog"
            aria-modal="true"
            aria-labelledby="modal-title"
          >
            <motion.div
              id="participate-modal"
              initial={{ scale: 0.95, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 20 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className="relative w-full max-w-lg bg-[#140204] border border-amber-500/25 rounded-2xl shadow-2xl p-6 sm:p-8 text-white overflow-hidden my-auto"
            >
              {/* Close Button */}
              <button
                id="btn-close-modal"
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="absolute top-4 right-4 p-2 rounded-xl text-white/60 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>

              {!submitted ? (
                <div>
                  <div className="flex items-center gap-2.5 text-amber-400 mb-2">
                    <Sparkles className="w-5 h-5" />
                    <span className="text-xs font-mono tracking-wider uppercase">Artist Registration</span>
                  </div>
                  <h2 id="modal-title" className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
                    Step Onto the Stage
                  </h2>
                  <p className="text-sm text-white/70 mt-1.5">
                    Share your craft with our audience. Sign up below to join the cultural lineup.
                  </p>

                  <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                    <div>
                      <label htmlFor="input-name" className="block text-xs font-semibold text-white/80 uppercase tracking-wider mb-1.5">
                        Your Name / Performer Name *
                      </label>
                      <div className="relative">
                        <User className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-white/40" />
                        <input
                          id="input-name"
                          name="name"
                          type="text"
                          autoComplete="name"
                          required
                          value={formData.name}
                          onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                          placeholder="e.g., Maya Lin"
                          className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white/5 border border-white/15 text-white placeholder-white/30 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 focus:border-transparent transition-all"
                        />
                      </div>
                    </div>

                    <div>
                      <label htmlFor="input-email" className="block text-xs font-semibold text-white/80 uppercase tracking-wider mb-1.5">
                        Contact Email
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-white/40" />
                        <input
                          id="input-email"
                          name="email"
                          type="email"
                          autoComplete="email"
                          value={formData.email}
                          onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                          placeholder="performer@example.com"
                          className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white/5 border border-white/15 text-white placeholder-white/30 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 focus:border-transparent transition-all"
                        />
                      </div>
                    </div>

                    <div>
                      <label htmlFor="select-category" className="block text-xs font-semibold text-white/80 uppercase tracking-wider mb-1.5">
                        Performance Discipline
                      </label>
                      <select
                        id="select-category"
                        name="talentCategory"
                        value={formData.talentCategory}
                        onChange={(e) => setFormData({ ...formData, talentCategory: e.target.value })}
                        className="w-full px-4 py-2.5 rounded-xl bg-[#200508] border border-white/15 text-white text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 focus:border-transparent transition-all cursor-pointer"
                      >
                        <option value="Dance">Dance (Classical / Contemporary / Fusion)</option>
                        <option value="Singing">Singing (Vocal Solo / Duet / Choir)</option>
                        <option value="Instrumental">Instrumental Music</option>
                        <option value="Theatre">Theatre & Drama</option>
                        <option value="Poetry">Poetry & Spoken Word</option>
                        <option value="Other">Other Creative Art</option>
                      </select>
                    </div>

                    <div>
                      <label htmlFor="input-title" className="block text-xs font-semibold text-white/80 uppercase tracking-wider mb-1.5">
                        Piece / Act Title (Optional)
                      </label>
                      <div className="relative">
                        <Award className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-white/40" />
                        <input
                          id="input-title"
                          name="performanceTitle"
                          type="text"
                          value={formData.performanceTitle}
                          onChange={(e) => setFormData({ ...formData, performanceTitle: e.target.value })}
                          placeholder="e.g., Rhythm of Fire"
                          className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white/5 border border-white/15 text-white placeholder-white/30 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 focus:border-transparent transition-all"
                        />
                      </div>
                    </div>

                    <div className="pt-2 flex items-center justify-end gap-3">
                      <button
                        type="button"
                        onClick={() => setIsModalOpen(false)}
                        className="px-4 py-2.5 rounded-xl text-sm font-medium text-white/70 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        id="btn-submit-participate"
                        type="submit"
                        className="px-6 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-neutral-950 font-bold text-sm tracking-wide shadow-lg hover:shadow-xl transition-all duration-150 cursor-pointer flex items-center gap-2"
                      >
                        <Flame className="w-4 h-4 fill-current" />
                        <span>Confirm Participation</span>
                      </button>
                    </div>
                  </form>
                </div>
              ) : (
                <div className="text-center py-4 space-y-4">
                  <div className="w-16 h-16 rounded-full bg-amber-400/20 text-amber-400 flex items-center justify-center mx-auto ring-8 ring-amber-400/10">
                    <CheckCircle className="w-8 h-8" />
                  </div>
                  <h3 className="text-2xl font-bold text-white">You are on the Roster!</h3>
                  <p className="text-sm text-white/80 max-w-sm mx-auto">
                    Thank you, <span className="text-amber-300 font-semibold">{formData.name}</span>. We are thrilled to celebrate your <span className="text-amber-300 font-semibold">{formData.talentCategory}</span> performance!
                  </p>
                  <div className="p-4 rounded-xl bg-white/5 border border-white/10 text-left text-xs space-y-1.5 text-white/70">
                    <div className="flex justify-between">
                      <span>Category:</span>
                      <span className="text-white font-medium">{formData.talentCategory}</span>
                    </div>
                    {formData.performanceTitle && (
                      <div className="flex justify-between">
                        <span>Piece:</span>
                        <span className="text-white font-medium">{formData.performanceTitle}</span>
                      </div>
                    )}
                    {formData.email && (
                      <div className="flex justify-between">
                        <span>Email:</span>
                        <span className="text-white font-medium">{formData.email}</span>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleReset}
                    className="w-full py-3 rounded-xl bg-white text-neutral-950 font-bold text-sm hover:bg-amber-100 transition-colors cursor-pointer"
                  >
                    Back to Experience
                  </button>
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
