"use client";

import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { useLocale } from "next-intl";

type TargetLocale = "en" | "es";

const translationCache = new Map<string, string>();
const inFlightKeys = new Set<string>();
const skippedKeys = new Set<string>();
const listeners = new Set<() => void>();
const MAX_BATCH = 100;
const DISABLED_COOLDOWN_MS = 15000;

let storeVersion = 0;
let disabledUntil = 0;

function cacheKey(locale: TargetLocale, text: string): string {
    return `${locale}\u0000${text}`;
}

function notifyListeners() {
    storeVersion += 1;
    listeners.forEach((fn) => fn());
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

function getSnapshot() {
    return storeVersion;
}

function getServerSnapshot() {
    return 0;
}

export function useTextTranslations(texts: Array<string | null | undefined>) {
    const locale = useLocale();
    const targetLocale: TargetLocale = locale.startsWith("es") ? "es" : "en";
    const version = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

    const requestKey = useMemo(() => {
        if (version < 0) return "";
        const unique = Array.from(
            new Set(
                texts.filter(
                    (t): t is string =>
                        typeof t === "string" && t.trim().length > 0 && t.length <= 4000
                )
            )
        );
        const missing = unique.filter((t) => {
            const key = cacheKey(targetLocale, t);
            return !translationCache.has(key) && !inFlightKeys.has(key) && !skippedKeys.has(key);
        });
        return missing.slice(0, MAX_BATCH).join("\u0001");
    }, [targetLocale, texts, version]);

    useEffect(() => {
        if (!requestKey) return;
        if (Date.now() < disabledUntil) return;
        const batch = requestKey.split("\u0001").filter(Boolean);
        if (!batch.length) return;

        const batchKeys = batch.map((t) => cacheKey(targetLocale, t));
        batchKeys.forEach((k) => inFlightKeys.add(k));

        fetch("/api/translate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ targetLocale, texts: batch }),
        })
            .then(async (res) => {
                if (!res.ok) return null;
                return res.json();
            })
            .then((data) => {
                batchKeys.forEach((k) => inFlightKeys.delete(k));
                if (!data) {
                    disabledUntil = Date.now() + DISABLED_COOLDOWN_MS;
                    batchKeys.forEach((k) => skippedKeys.add(k));
                    return;
                }
                const map = data.translations && typeof data.translations === "object"
                    ? data.translations as Record<string, string>
                    : {};
                let updated = false;
                batch.forEach((text, idx) => {
                    const key = batchKeys[idx];
                    const value = map[text];
                    if (typeof value === "string" && value.trim()) {
                        translationCache.set(key, value);
                        updated = true;
                    } else if (data.available !== false) {
                        skippedKeys.add(key);
                    }
                });
                if (data.available === false) {
                    disabledUntil = Date.now() + DISABLED_COOLDOWN_MS;
                }
                if (updated || data.available !== false) {
                    notifyListeners();
                }
            })
            .catch(() => {
                batchKeys.forEach((k) => inFlightKeys.delete(k));
                disabledUntil = Date.now() + DISABLED_COOLDOWN_MS;
            });
    }, [targetLocale, requestKey]);

    return useCallback(
        (text?: string | null): string => {
            if (!text) return "";
            if (version < 0) return text;
            return translationCache.get(cacheKey(targetLocale, text)) ?? text;
        },
        [targetLocale, version]
    );
}
