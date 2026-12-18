export const MOBILE_FALLBACK_CONFIG = {
  enabled: true,
  routes: {
    dashboard: true,
    dailyBrief: true,
    reports: true,
  },
} as const;

export function getMobileFallbackClass(segment: string): string {
  if (!MOBILE_FALLBACK_CONFIG.enabled) return "";
  if (segment === "dashboard" && MOBILE_FALLBACK_CONFIG.routes.dashboard) {
    return "db-mf-active db-mf-dashboard";
  }
  if (segment === "daily-brief" && MOBILE_FALLBACK_CONFIG.routes.dailyBrief) {
    return "db-mf-active db-mf-daily-brief";
  }
  if (segment === "reports" && MOBILE_FALLBACK_CONFIG.routes.reports) {
    return "db-mf-active db-mf-reports";
  }
  return "";
}
