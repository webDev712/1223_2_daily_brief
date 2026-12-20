import { useEffect, useEffectEvent, useState } from "react";
import { fetchCachedJson, getCachedJson } from "@/lib/clientCache";
import type {
  InvenassetSupplyProductOption,
  InvenassetSupplyWarehouseOption,
} from "@/app/src/components/InvenassetSupplyPicker";

export type EquipmentOptions = {
  equipments: {
    id: number;
    name: string;
    custom_id: string;
    warehouse: string;
  }[];
  issue_types: { id: number; name: string; name_es: string }[];
  assignees: {
    id: number;
    name: string;
    daily_brief_user_id?: string | null;
    matched?: boolean;
  }[];
};

export type SupplyOptions = {
  warehouses: InvenassetSupplyWarehouseOption[];
  products: InvenassetSupplyProductOption[];
};

export const equipmentUrl = "/api/integrations/invenasset/options";
export const supplyUrl = equipmentUrl + "?target=supply";

export function useInvenassetOptions<T>(
  url: string,
  enabled: boolean,
  onDisconnect: () => void,
  onLoad?: (data: T) => void,
) {
  const [options, setOptions] = useState<T | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const disconnect = useEffectEvent(onDisconnect);
  const apply = useEffectEvent((data: T) => {
    setOptions(data);
    setError("");
    onLoad?.(data);
  });

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const cached = getCachedJson<T>(url);
    const update = (data: T) => {
      if (active) apply(data);
    };
    if (!cached) queueMicrotask(() => {
      if (active) setLoading(true);
    });
    fetchCachedJson<T>(url, { onUpdate: update })
      .then(update)
      .catch((err) => {
        if (!active || cached) return;
        setOptions(null);
        if (err.message === "invenasset_not_connected") disconnect();
        else setError("invenasset_unavailable");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [enabled, url]);

  return { options, loading, error, clearError: () => setError("") };
}
