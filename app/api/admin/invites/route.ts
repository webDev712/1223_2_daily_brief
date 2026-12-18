import { NextRequest, NextResponse } from "next/server";
import sql from "@/lib/db";
import {
    getPlatformSetting,
    isSafeHttpUrl,
    requirePlatformAdmin,
    setPlatformSetting,
} from "@/lib/platformAdmin";
import { isValidEmail, sanitizeRichHtml } from "@/lib/platformHtml";
import {
    DEFAULT_INVITE_TEMPLATE,
    getResolvedMailerConfig,
    InviteTemplateSettings,
    renderInviteTemplate,
    sendPlatformEmail,
} from "@/lib/platformMailer";

export async function GET() {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const [template, mailer, history] = await Promise.all([
            getPlatformSetting<InviteTemplateSettings>("invite_template", DEFAULT_INVITE_TEMPLATE),
            getResolvedMailerConfig(),
            sql`
                SELECT id, recipient_email, company_name, subject, from_email, status, error_message, sent_by, created_at
                FROM platform_invite_log
                ORDER BY created_at DESC
                LIMIT 50;
            `,
        ]);

        return NextResponse.json({
            template,
            mailer: {
                configured: mailer.configured,
                provider: mailer.provider,
                fromName: mailer.fromName,
                fromEmail: mailer.fromEmail,
            },
            history,
        });
    } catch (error) {
        console.error("Admin invites GET error:", error);
        return NextResponse.json({ error: "Failed to load invites settings" }, { status: 500 });
    }
}

export async function PUT(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const body = await request.json();
        const subject = String(body.subject || "").trim() || DEFAULT_INVITE_TEMPLATE.subject;
        const target_url = String(body.target_url || "").trim() || DEFAULT_INVITE_TEMPLATE.target_url;
        if (!isSafeHttpUrl(target_url, process.env.NODE_ENV !== "production")) {
            return NextResponse.json(
                { error: "Target URL must be a valid http(s) URL" },
                { status: 400 }
            );
        }
        const rawBodyHtml = String(body.body_html || "").trim() || DEFAULT_INVITE_TEMPLATE.body_html;
        const body_html = sanitizeRichHtml(rawBodyHtml);

        const nextTemplate: InviteTemplateSettings = {
            subject,
            target_url,
            body_html,
        };
        await setPlatformSetting("invite_template", nextTemplate, authCheck.admin.email);
        return NextResponse.json({ success: true, template: nextTemplate });
    } catch (error) {
        console.error("Admin invites PUT error:", error);
        return NextResponse.json({ error: "Failed to save invite template" }, { status: 500 });
    }
}

export async function POST(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const body = await request.json();
        const rawInput = Array.isArray(body.emails)
            ? body.emails.map((v: unknown) => String(v)).join("\n")
            : String(body.emails || "");

        const parsedTokens: string[] = rawInput
            .split(/[\s,;]+/)
            .map((t: string) => t.trim().toLowerCase())
            .filter(Boolean);

        const uniqueEmails = Array.from(new Set<string>(parsedTokens));
        const validEmails = uniqueEmails.filter((e) => isValidEmail(e));
        const invalidEmails = uniqueEmails.filter((e) => !isValidEmail(e));

        if (!validEmails.length) {
            return NextResponse.json(
                { error: "Provide at least one valid recipient email", invalidEmails },
                { status: 400 }
            );
        }
        if (validEmails.length > 100) {
            return NextResponse.json(
                { error: "Maximum 100 recipients allowed per batch" },
                { status: 400 }
            );
        }

        const storedTemplate = await getPlatformSetting<InviteTemplateSettings>(
            "invite_template",
            DEFAULT_INVITE_TEMPLATE
        );

        const subjectTpl = String(body.subject || "").trim() || storedTemplate.subject;
        const targetUrl =
            String(body.target_url || "").trim() ||
            storedTemplate.target_url ||
            `${request.nextUrl.origin}/landing`;
        if (!isSafeHttpUrl(targetUrl, process.env.NODE_ENV !== "production")) {
            return NextResponse.json(
                { error: "Target URL must be a valid http(s) URL" },
                { status: 400 }
            );
        }
        const bodyTpl = String(body.body_html || "").trim() || storedTemplate.body_html;
        const defaultCompanyName = String(body.company_name || "").trim() || "your company";

        const results: Array<{ email: string; ok: boolean; error?: string }> = [];

        for (const email of validEmails) {
            const vars = {
                invite_link: targetUrl,
                recipient_email: email,
                company_name: defaultCompanyName,
            };
            const renderedSubject = renderInviteTemplate(subjectTpl, vars, false);
            const renderedHtml = renderInviteTemplate(bodyTpl, vars, true);

            const sendRes = await sendPlatformEmail({
                to: email,
                subject: renderedSubject,
                html: renderedHtml,
            });

            await sql`
                INSERT INTO platform_invite_log (
                    recipient_email,
                    company_name,
                    subject,
                    from_email,
                    status,
                    error_message,
                    sent_by
                )
                VALUES (
                    ${email},
                    ${defaultCompanyName},
                    ${renderedSubject},
                    ${sendRes.from},
                    ${sendRes.ok ? "sent" : "failed"},
                    ${sendRes.error ?? null},
                    ${authCheck.admin.email}
                );
            `;

            results.push({
                email,
                ok: sendRes.ok,
                error: sendRes.error,
            });
        }

        return NextResponse.json({
            sentCount: results.filter((r) => r.ok).length,
            failedCount: results.filter((r) => !r.ok).length,
            invalidEmails,
            results,
        });
    } catch (error) {
        console.error("Admin invites POST error:", error);
        return NextResponse.json({ error: "Failed to send invitations" }, { status: 500 });
    }
}
