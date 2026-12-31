import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { canManageConfiguration } from "@/lib/permissions";
import { getActivePushConfig } from "@/lib/push";
import {
    getCompanyNotificationConfig,
    getUserNotificationPreferences,
    saveCompanyNotificationConfig,
    saveUserNotificationPreferences,
} from "@/lib/notifications";

export async function GET() {
    try {
        const user = await getCurrentUser();
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        const isManager = canManageConfiguration(user);
        const [preferences, companyConfig, pushConfig] = await Promise.all([
            getUserNotificationPreferences(user.company_id, user.id, isManager),
            isManager ? getCompanyNotificationConfig(user.company_id) : Promise.resolve(null),
            getActivePushConfig().catch(() => null),
        ]);
        return NextResponse.json({
            preferences,
            companyConfig,
            canManageCompanyConfig: isManager,
            pushConfigured: Boolean(pushConfig),
        });
    } catch (error) {
        console.error("Failed to load notification preferences:", error);
        return NextResponse.json({ error: "Database error" }, { status: 500 });
    }
}

export async function PUT(request: Request) {
    try {
        const user = await getCurrentUser();
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        let body: {
            preferences?: {
                global?: { email_enabled?: boolean; push_enabled?: boolean };
                groups?: Record<string, { email_enabled?: boolean; push_enabled?: boolean }>;
            };
            companyConfig?: unknown;
        };
        try {
            body = await request.json();
        } catch {
            return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
        }
        const isManager = canManageConfiguration(user);
        if (body?.companyConfig !== undefined && !isManager) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        if (body?.preferences && typeof body.preferences === "object") {
            await saveUserNotificationPreferences(user.company_id, user.id, {
                global: body.preferences.global,
                groups: body.preferences.groups,
            });
        }

        let updatedCompanyConfig = null;
        if (body?.companyConfig !== undefined) {
            updatedCompanyConfig = await saveCompanyNotificationConfig(user.company_id, body.companyConfig);
        } else if (isManager) {
            updatedCompanyConfig = await getCompanyNotificationConfig(user.company_id);
        }

        const preferences = await getUserNotificationPreferences(user.company_id, user.id, isManager);
        return NextResponse.json({
            success: true,
            preferences,
            companyConfig: updatedCompanyConfig,
            canManageCompanyConfig: isManager,
        });
    } catch (error) {
        console.error("Failed to save notification preferences:", error);
        return NextResponse.json({ error: "Database error" }, { status: 500 });
    }
}
