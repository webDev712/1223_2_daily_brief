import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
/** OLD VERSION */
import { interfaceFetch as fetch } from "@/lib/interfaceRequests";

type Integration = {
  configured: boolean;
  connection: { company_name: string; active: boolean } | null;
};

function connectionStatus(data: Integration | null, error: boolean) {
  if (error) return { tone: "danger", label: "v2.statusError", description: "invenasset.error" } as const;
  if (!data) return { tone: "neutral", label: "v2.statusChecking", description: "invenasset.loading" } as const;
  if (!data.configured) return { tone: "neutral", label: "v2.statusNotConfigured", description: "invenasset.notConfigured" } as const;
  if (!data.connection) return { tone: "neutral", label: "v2.statusNotConnected", description: "invenasset.description" } as const;
  return data.connection.active
    ? { tone: "success", label: "v2.statusConnected", description: "invenasset.connected" } as const
    : { tone: "warning", label: "v2.statusInactive", description: "invenasset.inactive" } as const;
}

export function useInvenasset(managerId: string | undefined, canEdit: boolean, reload: number) {
  const t = useTranslations("settings");
  const [invenasset, setInvenasset] = useState<Integration | null>(null);
  const [invenassetBusy, setInvenassetBusy] = useState(false);
  const [invenassetError, setInvenassetError] = useState(false);

  useEffect(() => {
    if (!managerId) return;
    const controller = new AbortController();
    async function loadConnection() {
      try {
        const response = await fetch("/api/integrations/invenasset", {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) throw new Error("connection_unavailable");
        setInvenasset(await response.json());
        setInvenassetError(false);
      } catch {
        if (!controller.signal.aborted) setInvenassetError(true);
      }
    }
    loadConnection();
    return () => controller.abort();
  }, [managerId, reload]);

  const connectInvenasset = async () => {
    if (!canEdit || !managerId) return;
    setInvenassetBusy(true);
    try {
      const response = await fetch("/api/integrations/invenasset", {
        method: "POST",
        signal: AbortSignal.timeout(20000),
      });
      const result = await response.json();
      if (!response.ok || !result.url) throw new Error("connection_failed");
      window.location.assign(result.url);
    } catch {
      toast.error(t("invenasset.error"));
      setInvenassetBusy(false);
    }
  };

  const disconnectInvenasset = async () => {
    if (!canEdit || !managerId) return;
    setInvenassetBusy(true);
    try {
      const response = await fetch("/api/integrations/invenasset", {
        method: "DELETE",
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) throw new Error("disconnect_failed");
      setInvenasset({ configured: true, connection: null });
      toast.success(t("invenasset.disconnected"));
    } catch {
      toast.error(t("invenasset.error"));
    } finally {
      setInvenassetBusy(false);
    }
  };

  return {
    invenasset, invenassetBusy, invenassetError, connectInvenasset, disconnectInvenasset,
    ...connectionStatus(invenasset, invenassetError),
  };
}
