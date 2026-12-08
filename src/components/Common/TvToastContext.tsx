import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { TvToast, TvToastPlacement, TvToastVariant } from './TvToast';

export interface ShowToastOptions {
  variant?: TvToastVariant;
  durationMs?: number;
  placement?: TvToastPlacement;
}

interface ToastState {
  message: string;
  variant: TvToastVariant;
  placement: TvToastPlacement;
}

interface TvToastContextValue {
  showToast: (message: string, options?: ShowToastOptions) => void;
  dismissToast: () => void;
}

const TvToastContext = createContext<TvToastContextValue>({
  showToast: () => {},
  dismissToast: () => {},
});

export const TvToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toast, setToast] = useState<ToastState | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dismissToast = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback((message: string, options?: ShowToastOptions) => {
    const clean = (message || '').trim();
    if (!clean) return;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const durationMs = options?.durationMs ?? 3000;
    setToast({
      message: clean,
      variant: options?.variant || 'info',
      placement: options?.placement || 'bottom',
    });
    if (durationMs > 0) {
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setToast(null);
      }, durationMs);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const value = useMemo(() => ({ showToast, dismissToast }), [showToast, dismissToast]);

  return (
    <TvToastContext.Provider value={value}>
      {children}
      <TvToast
        message={toast?.message || null}
        variant={toast?.variant}
        placement={toast?.placement}
      />
    </TvToastContext.Provider>
  );
};

export function useToast(): TvToastContextValue {
  return useContext(TvToastContext);
}
