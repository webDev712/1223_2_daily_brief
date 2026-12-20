import type { User } from "./types";

export function canViewProduction(user: Pick<User, "id" | "main_admin_id" | "permissions">) {
    return user.id === user.main_admin_id || user.permissions.see_production_dashboard === true;
}
