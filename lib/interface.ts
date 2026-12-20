export type InterfaceMode = "current" | "legacy";

export const LEGACY_INTERFACE_ENABLED = true;

export function interfaceCookieName(userId: string, companyId: string) {
  return `db_interface_${companyId}_${userId}`;
}

export function resolveInterface(value: string | undefined, enabled: boolean): InterfaceMode {
  return enabled && value === "legacy" ? "legacy" : "current";
}
