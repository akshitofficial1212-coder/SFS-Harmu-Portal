import React, { useState, useEffect } from 'react';
import { getTimeRemaining } from '../lib/registrationDeadline';

interface CountdownTimerProps {
  className?: string;
}

export function CountdownTimer({ className = '' }: CountdownTimerProps) {
  const [time, setTime] = useState(getTimeRemaining);

  useEffect(() => {
    // Update every 1 second in real time
    const interval = setInterval(() => {
      setTime(getTimeRemaining());
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  const pad = (n: number) => String(n).padStart(2, '0');

  return (
    <div
      className={`flex flex-col items-center select-none pointer-events-auto ${className}`}
      id="registration-countdown-container"
      aria-label="Registration countdown timer"
    >
      <span
        className="bg-black text-white px-3.5 sm:px-4 py-1 text-[11px] sm:text-xs md:text-sm font-mono-meta uppercase tracking-wider font-extrabold leading-tight mb-1.5 text-center border border-black shadow-sm"
        id="countdown-label"
      >
        Registration ends in
      </span>
      <div
        className="bg-black text-white px-4 sm:px-6 py-2 sm:py-2.5 border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,0.6)] font-mono font-black text-sm sm:text-base md:text-lg tracking-wider tabular-nums flex items-center justify-center gap-1.5 shrink-0"
        id="countdown-clock"
      >
        {time.isExpired ? (
          <span className="text-rose-400 font-bold text-sm sm:text-base md:text-lg">CLOSED</span>
        ) : (
          <span className="text-white text-sm sm:text-base md:text-lg">
            <span className="font-black text-white">{time.days}d</span> {pad(time.hours)}h {pad(time.minutes)}m {pad(time.seconds)}s
          </span>
        )}
      </div>
    </div>
  );
}
