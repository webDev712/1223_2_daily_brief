"use client";

import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { interfaceCookieName, type InterfaceMode } from "@/lib/interface";
import { getPendingInterfaceRequests, subscribeInterfaceRequests } from "@/lib/interfaceRequests";
import { invalidateClientCache } from "@/lib/clientCache";

type InterfaceContextValue = {
  mode: InterfaceMode;
  enabled: boolean;
  busy: boolean;
  toggle: () => void;
  lock: (id: string, active: boolean) => void;
};

const InterfaceContext = createContext<InterfaceContextValue | null>(null);

export default function InterfaceProvider({
  userId, companyId, initialMode, enabled, children,
}: {
  userId: string;
  companyId: string;
  initialMode: InterfaceMode;
  enabled: boolean;
  children: React.ReactNode;
}) {
  const [selectedMode, setSelectedMode] = useState(initialMode);
  const [lockCount, setLockCount] = useState(0);
  const locks = useRef(new Set<string>());
  const pending = useSyncExternalStore(subscribeInterfaceRequests, getPendingInterfaceRequests, () => 0);
  const mode = enabled ? selectedMode : "current";
  const busy = pending > 0 || lockCount > 0;
  const lock = useCallback((id: string, active: boolean) => {
    if (active) locks.current.add(id);
    else locks.current.delete(id);
    setLockCount(locks.current.size);
  }, []);

  useEffect(() => {
    invalidateClientCache();
    return () => invalidateClientCache();
  }, [userId, companyId]);

  const toggle = useCallback(() => {
    if (!enabled || busy) return;
    const next = mode === "legacy" ? "current" : "legacy";
    const secure = location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${interfaceCookieName(userId, companyId)}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
    invalidateClientCache();
    setSelectedMode(next);
  }, [enabled, busy, mode, userId, companyId]);

  const value = useMemo(() => ({ mode, enabled, busy, toggle, lock }), [mode, enabled, busy, toggle, lock]);
  return <InterfaceContext.Provider value={value}>{children}</InterfaceContext.Provider>;
}

export function useInterface() {
  const value = useContext(InterfaceContext);
  if (!value) throw new Error("InterfaceProvider missing");
  return value;
}

export function useInterfaceLock(active: boolean) {
  const value = useContext(InterfaceContext);
  const id = useId();
  const lock = value?.lock;
  useEffect(() => {
    lock?.(id, active);
    return () => lock?.(id, false);
  }, [lock, id, active]);
}
