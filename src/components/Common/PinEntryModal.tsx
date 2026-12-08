import React, { useState, useEffect, useRef } from 'react';
import { Lock, X, ShieldAlert, Delete, RotateCcw } from 'lucide-react';
import { globalRemote, RemoteEvent } from '../../services/RemoteController';
import { useTranslation } from '../../i18n';

interface PinEntryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  correctPin: string;
  title?: string;
  description?: string;
  targetName?: string;
}

export const PinEntryModal: React.FC<PinEntryModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  correctPin,
  title,
  description,
  targetName,
}) => {
  const { t } = useTranslation();
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isShaking, setIsShaking] = useState(false);
  const [keypadIndex, setKeypadIndex] = useState(0); // 0-8: digits 1-9, 9: Clear, 10: 0, 11: Backspace

  const buttonRefs = useRef<(HTMLElement | null)[]>([]);

  // Reset state when opening
  useEffect(() => {
    if (isOpen) {
      setPin('');
      setError(null);
      setIsShaking(false);
      setKeypadIndex(0);
      requestAnimationFrame(() => {
        const firstKey = buttonRefs.current[0];
        firstKey?.focus();
        if (firstKey) globalRemote.applyVisualFocus(firstKey);
      });
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const target = buttonRefs.current[keypadIndex];
    target?.focus();
    if (target) globalRemote.applyVisualFocus(target);
  }, [isOpen, keypadIndex]);

  const handleDigit = (digit: string) => {
    if (pin.length >= 4) return;
    setError(null);
    const newPin = pin + digit;
    setPin(newPin);

    if (newPin.length === 4) {
      if (newPin === correctPin) {
        // Success
        setTimeout(() => {
          onSuccess();
          onClose();
        }, 150);
      } else {
        // Error
        setError(t('pin.incorrect'));
        setIsShaking(true);
        setTimeout(() => {
          setIsShaking(false);
          setPin('');
        }, 600);
      }
    }
  };

  const handleBackspace = () => {
    setError(null);
    setPin((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    setError(null);
    setPin('');
  };

  // TV Remote & Keyboard Listener (preempts background views and prevents double button clicks)
  useEffect(() => {
    if (!isOpen) return;

    const unsubscribe = (globalRemote.subscribe as any)((event: RemoteEvent) => {
      event.stopDefaultNavigation?.();
      event.stopPropagation?.();
      switch (event.action) {
        case 'NUMBER':
          if (event.numberKey !== undefined && event.numberKey >= 0 && event.numberKey <= 9) {
            handleDigit(event.numberKey.toString());
          }
          break;
        case 'BACK':
          onClose();
          break;
        case 'LEFT':
          setKeypadIndex((prev) => {
            const rowStart = Math.floor(prev / 3) * 3;
            return Math.max(rowStart, prev - 1);
          });
          break;
        case 'RIGHT':
          setKeypadIndex((prev) => {
            const rowEnd = Math.min(Math.floor(prev / 3) * 3 + 2, 11);
            return Math.min(rowEnd, prev + 1);
          });
          break;
        case 'UP':
          setKeypadIndex((prev) => prev >= 3 ? prev - 3 : prev);
          break;
        case 'DOWN':
          setKeypadIndex((prev) => prev <= 8 ? prev + 3 : prev);
          break;
        case 'ENTER':
          if (keypadIndex >= 0 && keypadIndex <= 8) {
            handleDigit((keypadIndex + 1).toString());
          } else if (keypadIndex === 9) {
            handleClear();
          } else if (keypadIndex === 10) {
            handleDigit('0');
          } else if (keypadIndex === 11) {
            handleBackspace();
          }
          break;
      }
    }, true);

    return () => unsubscribe();
  }, [isOpen, pin, keypadIndex, correctPin]);

  if (!isOpen) return null;

  const effectiveTitle = title || t('pin.title');
  const effectiveDescription = description || t('pin.defaultDescription');

  const keypadLayout = [
    { key: '1', label: '1', value: '1' },
    { key: '2', label: '2', value: '2' },
    { key: '3', label: '3', value: '3' },
    { key: '4', label: '4', value: '4' },
    { key: '5', label: '5', value: '5' },
    { key: '6', label: '6', value: '6' },
    { key: '7', label: '7', value: '7' },
    { key: '8', label: '8', value: '8' },
    { key: '9', label: '9', value: '9' },
    { key: 'clear', label: t('common.clear'), action: handleClear, icon: <RotateCcw className="w-4 h-4" /> },
    { key: '0', label: '0', value: '0' },
    { key: 'del', label: t('common.del'), action: handleBackspace, icon: <Delete className="w-4 h-4" /> },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 select-none p-4 animate-fadeIn"
      onClick={onClose}
    >
      <div
        className={`w-full max-w-md rounded-3xl bg-[var(--tv-bg-surface)] border border-[var(--tv-border)] text-[var(--tv-text-primary)] p-6 sm:p-7 shadow-2xl flex flex-col items-center space-y-5 transition-transform duration-200 ${
          isShaking ? 'translate-x-[-12px] ring-2 ring-red-500' : ''
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header with Lock Icon */}
        <div className="w-full flex items-center justify-between pb-2 border-b border-[var(--tv-border)]">
          <div className="flex items-center space-x-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-red-500/20 border border-red-500/40 flex items-center justify-center text-red-400 shadow-lg shadow-red-500/20 shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-extrabold text-[var(--tv-text-primary)] tracking-tight truncate">{effectiveTitle}</h3>
              <p className="text-xs text-[var(--tv-text-secondary)] truncate">{t('pin.restrictedAccess')}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="tv-focusable p-1.5 rounded-xl bg-[var(--tv-bg-elevated)] hover:bg-white/20 text-[var(--tv-text-secondary)] hover:text-[var(--tv-text-primary)] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content info */}
        <div className="text-center space-y-1 w-full px-2">
          {targetName && (
            <div className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-red-500/15 border border-red-500/30 text-red-300 text-xs font-bold mb-1">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate max-w-[280px]">{targetName}</span>
            </div>
          )}
          <p className="text-xs text-zinc-300 leading-relaxed">{effectiveDescription}</p>
        </div>

        {/* 4 Digit Display Pills */}
        <div className="flex items-center justify-center space-x-3.5 py-1">
          {[0, 1, 2, 3].map((idx) => {
            const hasDigit = pin.length > idx;
            return (
              <div
                key={idx}
                className={`w-12 h-14 rounded-2xl border-2 flex items-center justify-center text-2xl font-black font-mono transition-all duration-200 shadow-md ${
                  hasDigit
                    ? 'bg-[var(--tv-accent-subtle)] border-[var(--tv-accent)] text-[var(--tv-accent)] shadow-[var(--tv-accent-glow)] scale-105'
                    : 'bg-black/50 border-white/15 text-zinc-600'
                }`}
              >
                {hasDigit ? '●' : '—'}
              </div>
            );
          })}
        </div>

        {/* Error message */}
        {error && (
          <div className="text-xs font-bold text-red-400 bg-red-500/10 border border-red-500/30 px-3 py-1.5 rounded-xl animate-fadeIn">
            {error}
          </div>
        )}

        {/* On-Screen Numeric Keypad (TV remote friendly) */}
        <div className="grid grid-cols-3 gap-2.5 w-full max-w-[280px]">
          {keypadLayout.map((btn, idx) => {
            const isFocused = keypadIndex === idx;
            return (
              <button
                key={btn.key}
                ref={(el) => { buttonRefs.current[idx] = el; }}
                type="button"
                aria-label={btn.label}
                onFocus={() => setKeypadIndex(idx)}
                onClick={() => {
                  setKeypadIndex(idx);
                  if (btn.action) {
                    btn.action();
                  } else if (btn.value) {
                    handleDigit(btn.value);
                  }
                }}
                className={`tv-focusable h-12 rounded-2xl font-mono text-base font-black flex items-center justify-center transition-all duration-150 cursor-pointer ${
                  isFocused
                    ? 'bg-[var(--tv-accent)] text-black ring-2 ring-white scale-105 shadow-lg shadow-[var(--tv-accent-glow)]'
                    : 'bg-white/10 hover:bg-white/20 text-white border border-white/10 hover:border-white/25'
                }`}
              >
                {btn.icon || btn.label}
              </button>
            );
          })}
        </div>

        {/* Session Unlock Guidance */}
        <div className="w-full pt-2 border-t border-white/10 flex items-start justify-between text-xs text-zinc-400 gap-3">
          <p className="text-[11px] leading-relaxed min-w-0">{t('pin.sessionHint')}</p>
          <span className="text-[10px] font-mono text-zinc-500 shrink-0">{t('pin.remoteHint')}</span>
        </div>
      </div>
    </div>
  );
};
