'use client';

import { useEffect, useRef } from 'react';
import { Toaster, toast, useSonner } from 'sonner';

const DEFAULT_TOAST_DURATION_MS = 3500;
const FALLBACK_DISMISS_BUFFER_MS = 1000;

export default function AppToaster() {
  const { toasts } = useSonner();
  const timersRef = useRef<Map<string | number, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    const activeIds = new Set(toasts.map((item) => item.id));

    for (const [id, timer] of timersRef.current.entries()) {
      if (!activeIds.has(id)) {
        clearTimeout(timer);
        timersRef.current.delete(id);
      }
    }

    for (const item of toasts) {
      if (item.type === 'loading' || item.duration === Infinity) continue;
      if (timersRef.current.has(item.id)) continue;

      const ms =
        typeof item.duration === 'number' && Number.isFinite(item.duration)
          ? item.duration
          : DEFAULT_TOAST_DURATION_MS;

      const timer = setTimeout(() => {
        timersRef.current.delete(item.id);
        toast.dismiss(item.id);
      }, ms + FALLBACK_DISMISS_BUFFER_MS);

      timersRef.current.set(item.id, timer);
    }
  }, [toasts]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  return (
    <Toaster
      richColors
      position="top-right"
      closeButton
      duration={DEFAULT_TOAST_DURATION_MS}
      visibleToasts={2}
    />
  );
}
