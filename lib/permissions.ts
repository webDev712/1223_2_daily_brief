import type { User } from "./types";

type PermissionUser = Pick<User, "id" | "main_admin_id" | "permissions">;

export function canManageConfiguration(user: PermissionUser) {
  return user.id === user.main_admin_id || user.permissions.manage_configuration === true
    || user.permissions.edit_app_settings === true || user.permissions.reasign_reports === true
    || (user.permissions.see_all_briefs === true && user.permissions.update_brief === true);
}

export function canCreateShift(user: PermissionUser, leadsCanEditSchedule = true) {
  return canManageConfiguration(user) || user.permissions.edit_reports === true
    || (user.permissions.update_brief === true && leadsCanEditSchedule);
}

export function canEditOwnProfile(user: PermissionUser) {
  return user.id === user.main_admin_id || user.permissions.edit_profile_settings === true
    || user.permissions.edit_app_settings === true;
}

export function canSeeSection(user: PermissionUser, section: string) {
  if (user.id === user.main_admin_id) return true;
  const permissions = user.permissions;
  if (section === "settings") return permissions.see_profile_settings === true
    || permissions.see_app_settings === true || permissions.edit_app_settings === true
    || permissions.manage_configuration === true;
  const keys: Record<string, string> = {
    dashboard: "see_dashboard",
    "daily-brief": "see_brief",
    "brief-history": "see_briefs_history",
    reports: "see_reports_page",
    "teams-and-roles": "see_team_roles",
    "production-dashboard": "see_production_dashboard",
  };
  return !keys[section] || permissions[keys[section]] === true;
}
