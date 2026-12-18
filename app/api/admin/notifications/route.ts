import { NextRequest, NextResponse } from "next/server";
import sql from "@/lib/db";
import {
    getPlatformSetting,
    requirePlatformAdmin,
    setPlatformSetting,
} from "@/lib/platformAdmin";
import { escapeHtmlText, isValidEmail } from "@/lib/platformHtml";
import {
    DEFAULT_NOTIFICATION_SETTINGS,
    getResolvedMailerConfig,
    NotificationSettings,
    saveMailerConfig,
    sendPlatformEmail,
} from "@/lib/platformMailer";
import { getPushSettingsState, savePushSettings } from "@/lib/push";

export async function GET() {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const [notifications, mailer, push, eventLog] = await Promise.all([
            getPlatformSetting<NotificationSettings>("notifications", DEFAULT_NOTIFICATION_SETTINGS),
            getResolvedMailerConfig(),
            getPushSettingsState(),
            sql`
                SELECT id, event_type, title, details, email_sent, email_error, created_at
                FROM platform_event_log
                ORDER BY created_at DESC
                LIMIT 30;
            `,
        ]);

        return NextResponse.json(
            {
                notifications,
                mailer: {
                    provider: mailer.provider,
                    fromName: mailer.fromName,
                    fromEmail: mailer.fromEmail,
                    replyTo: mailer.replyTo,
                    maskedResendKey: mailer.maskedResendKey,
                    hasResendKey: Boolean(mailer.resendApiKey),
                    smtpHost: mailer.smtpHost,
                    smtpPort: mailer.smtpPort,
                    smtpSecure: mailer.smtpSecure,
                    smtpUser: mailer.smtpUser,
                    hasSmtpPass: mailer.hasSmtpPass,
                    configured: mailer.configured,
                    source: mailer.source,
                },
                push: {
                    enabled: push.enabled,
                    configured: push.hasKeys,
                    subject: push.subject,
                    source: push.source,
                },
                eventLog,
            },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        console.error("Admin notifications GET error:", error);
        return NextResponse.json({ error: "Failed to load notification settings" }, { status: 500 });
    }
}

export async function PUT(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const body = await request.json();

        if (body.notifications) {
            const rawRecipients: string[] = Array.isArray(body.notifications.recipients)
                ? body.notifications.recipients
                : String(body.notifications.recipients || "")
                      .split(/[\s,;]+/)
                      .filter(Boolean);

            const normalizedRecipients = Array.from(
                new Set(
                    rawRecipients
                        .map((r) => String(r).trim().toLowerCase())
                        .filter((r) => isValidEmail(r))
                )
            );

            const eventsInput = body.notifications.events || {};
            const nextNotifications: NotificationSettings = {
                recipients: normalizedRecipients,
                events: {
                    company_created: Boolean(eventsInput.company_created),
                    subscription_paid: Boolean(eventsInput.subscription_paid),
                    invoice_paid: Boolean(eventsInput.invoice_paid),
                    payment_failed: Boolean(eventsInput.payment_failed),
                    subscription_canceled: Boolean(eventsInput.subscription_canceled),
                },
            };

            await setPlatformSetting("notifications", nextNotifications, authCheck.admin.email);
        }

        if (body.mailer) {
            await saveMailerConfig(
                {
                    provider: body.mailer.provider === "smtp" ? "smtp" : "resend",
                    fromName: body.mailer.fromName,
                    fromEmail: body.mailer.fromEmail,
                    replyTo: body.mailer.replyTo,
                    resendApiKey: body.mailer.resendApiKey,
                    smtpHost: body.mailer.smtpHost,
                    smtpPort: body.mailer.smtpPort,
                    smtpSecure: body.mailer.smtpSecure,
                    smtpUser: body.mailer.smtpUser,
                    smtpPass: body.mailer.smtpPass,
                    clearSmtpPass: Boolean(body.mailer.clearSmtpPass),
                },
                authCheck.admin.email
            );
        }

        if (body.push && typeof body.push.enabled === "boolean") {
            await savePushSettings(
                {
                    enabled: Boolean(body.push.enabled),
                    subject: body.push.subject,
                },
                authCheck.admin.email
            );
        }

        const [notifications, mailer, push] = await Promise.all([
            getPlatformSetting<NotificationSettings>("notifications", DEFAULT_NOTIFICATION_SETTINGS),
            getResolvedMailerConfig(),
            getPushSettingsState(),
        ]);

        return NextResponse.json(
            {
                success: true,
                notifications,
                mailer: {
                    provider: mailer.provider,
                    fromName: mailer.fromName,
                    fromEmail: mailer.fromEmail,
                    replyTo: mailer.replyTo,
                    maskedResendKey: mailer.maskedResendKey,
                    hasResendKey: Boolean(mailer.resendApiKey),
                    smtpHost: mailer.smtpHost,
                    smtpPort: mailer.smtpPort,
                    smtpSecure: mailer.smtpSecure,
                    smtpUser: mailer.smtpUser,
                    hasSmtpPass: mailer.hasSmtpPass,
                    configured: mailer.configured,
                    source: mailer.source,
                },
                push: {
                    enabled: push.enabled,
                    configured: push.hasKeys,
                    subject: push.subject,
                    source: push.source,
                },
            },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        const msg = error instanceof Error ? error.message : "Failed to save notification settings";
        if (msg.includes("Invalid ") || msg.includes("SMTP ") || msg.includes("VAPID ")) {
            return NextResponse.json({ error: msg }, { status: 400 });
        }
        console.error("Admin notifications PUT error:", error);
        return NextResponse.json({ error: "Failed to save notification settings" }, { status: 500 });
    }
}

export async function POST(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const body = await request.json().catch(() => ({}));
        const settings = await getPlatformSetting<NotificationSettings>(
            "notifications",
            DEFAULT_NOTIFICATION_SETTINGS
        );
        let testTo: string[];
        if (typeof body.to === "string" && body.to.trim()) {
            const candidate = body.to.trim().toLowerCase();
            if (!isValidEmail(candidate)) {
                return NextResponse.json({ error: "Invalid recipient email address" }, { status: 400 });
            }
            testTo = [candidate];
        } else {
            testTo = settings.recipients.length > 0 ? settings.recipients : [authCheck.admin.email];
        }

        const result = await sendPlatformEmail({
            to: testTo,
            subject: "[Daily Brief Admin] Test Platform Notification",
            html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;padding:24px;border:1px solid #EAECF0;border-radius:12px;">
              <p style="margin:0 0 6px;font-size:11px;font-weight:700;text-transform:uppercase;color:#4361EE;">Daily Brief Platform Admin</p>
              <h2 style="margin:0 0 12px;font-size:18px;color:#101828;">Notification test succeeded</h2>
              <p style="margin:0;font-size:13px;color:#475467;">Triggered by <strong>${escapeHtmlText(authCheck.admin.email)}</strong> at ${new Date().toISOString()}.</p>
            </div>`,
        });

        await sql`
            INSERT INTO platform_event_log (event_type, title, details, email_sent, email_error)
            VALUES (
                'test_notification',
                'Manual test notification',
                ${JSON.stringify({ Recipients: testTo.join(", "), Actor: authCheck.admin.email })}::jsonb,
                ${result.ok},
                ${result.error ?? null}
            );
        `;

        if (!result.ok) {
            return NextResponse.json({ error: result.error || "Failed to send test email" }, { status: 400 });
        }

        return NextResponse.json({ success: true, to: testTo, from: result.from });
    } catch (error) {
        console.error("Admin test notification error:", error);
        return NextResponse.json({ error: "Failed to send test notification" }, { status: 500 });
    }
}
