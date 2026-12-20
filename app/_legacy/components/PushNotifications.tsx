"use client";
import { interfaceFetch as fetch } from "@/lib/interfaceRequests";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
type PushSettings = {
    registration: ServiceWorkerRegistration;
    subscription: PushSubscription | null;
    publicKey: string;
    enabled: boolean;
};
async function updatePushSettings(body: Record<string, unknown>) {
    const response = await fetch("/api/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
    });
    if (!response.ok)
        throw new Error("Push settings unavailable");
    return response.json();
}
export default function PushNotifications() {
    const t = useTranslations("Push");
    const locale = useLocale();
    const detailsRef = useRef<HTMLDetailsElement>(null);
    const [open, setOpen] = useState(false);
    const [settings, setSettings] = useState<PushSettings | null>(null);
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState<"loading" | "unsupported" | "ios" | "blocked" | "unavailable" | "failed" | null>("loading");
    useEffect(() => {
        const details = detailsRef.current;
        if (!open || !details)
            return;
        const onClick = (event: MouseEvent) => {
            if (!details.contains(event.target as Node))
                details.open = false;
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape")
                details.open = false;
        };
        document.addEventListener("click", onClick);
        document.addEventListener("keydown", onKeyDown);
        return () => {
            document.removeEventListener("click", onClick);
            document.removeEventListener("keydown", onKeyDown);
        };
    }, [open]);
    useEffect(() => {
        if (!open)
            return;
        let cancelled = false;
        async function load() {
            try {
                if ("standalone" in navigator && navigator.standalone === false) {
                    setStatus("ios");
                    return;
                }
                if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
                    setStatus("unsupported");
                    return;
                }
                if (Notification.permission === "denied") {
                    setStatus("blocked");
                    return;
                }
                await navigator.serviceWorker.register("/push-worker.js");
                const registration = await navigator.serviceWorker.ready;
                const subscription = await registration.pushManager.getSubscription();
                const { publicKey, enabled } = await updatePushSettings({ action: "status", endpoint: subscription?.endpoint });
                if (cancelled)
                    return;
                setSettings(publicKey ? { registration, subscription, publicKey, enabled } : null);
                setStatus(publicKey ? null : "unavailable");
            }
            catch {
                if (!cancelled)
                    setStatus("unavailable");
            }
        }
        void load();
        return () => { cancelled = true; };
    }, [open]);
    async function togglePush() {
        if (!settings || busy)
            return;
        setBusy(true);
        setStatus(null);
        try {
            if (settings.enabled && settings.subscription) {
                await updatePushSettings({ action: "disable", endpoint: settings.subscription.endpoint });
                setSettings({ ...settings, enabled: false });
            }
            else {
                const subscription = settings.subscription
                    ?? await settings.registration.pushManager.subscribe({
                        userVisibleOnly: true,
                        applicationServerKey: settings.publicKey
                    });
                await updatePushSettings({ action: "enable", subscription: subscription.toJSON(), locale });
                setSettings({ ...settings, subscription, enabled: true });
            }
            if (detailsRef.current)
                detailsRef.current.open = false;
        }
        catch {
            setStatus(Notification.permission === "denied" ? "blocked" : "failed");
        }
        finally {
            setBusy(false);
        }
    }
    return (<details ref={detailsRef} id="notifications" onToggle={event => {
            if (event.currentTarget.open)
                setStatus("loading");
            setOpen(event.currentTarget.open);
        }}>
            <summary aria-label={t("settings")} title={t("settings")}/>
            <div className={"push-settings"}>
                <label>
                    <input type="checkbox" checked={settings?.enabled ?? false} disabled={!settings || busy || (status !== null && status !== "failed")} onChange={togglePush}/>
                    {t("onDevice")}
                </label>
                {status && <small role="status">{t(status)}</small>}
            </div>
        </details>);
}
