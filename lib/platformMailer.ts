import nodemailer from "nodemailer";
import { Resend } from "resend";
import sql from "@/lib/db";
import {
    decryptPlatformSecret,
    encryptPlatformSecret,
    getPlatformSetting,
    isSafeHttpUrl,
    maskSecret,
    setPlatformSetting,
} from "@/lib/platformAdmin";
import { escapeHtmlText, getAppBaseUrl, isValidEmail, sanitizeRichHtml } from "@/lib/platformHtml";
import { isOutboundEmailBlocked } from "@/lib/outboundGuard";

function stripHeaderCrLf(value: string): string {
    return value.replace(/[\r\n]+/g, " ").trim();
}

export interface StoredMailerSettings {
    provider?: "resend" | "smtp";
    from_name?: string;
    from_email?: string;
    reply_to?: string;
    resend_api_key_enc?: string;
    smtp_host?: string;
    smtp_port?: number;
    smtp_secure?: boolean;
    smtp_user?: string;
    smtp_pass_enc?: string;
}

export interface NotificationSettings {
    recipients: string[];
    events: {
        company_created: boolean;
        subscription_paid: boolean;
        invoice_paid: boolean;
        payment_failed: boolean;
        subscription_canceled: boolean;
    };
}

export interface InviteTemplateSettings {
    subject: string;
    target_url: string;
    body_html: string;
}

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
    recipients: [],
    events: {
        company_created: true,
        subscription_paid: true,
        invoice_paid: false,
        payment_failed: true,
        subscription_canceled: true,
    },
};

export const DEFAULT_INVITE_TEMPLATE: InviteTemplateSettings = {
    subject: "You're invited to set up {{company_name}} on Daily Brief",
    target_url: `${getAppBaseUrl()}/landing`,
    body_html: `<div style="font-family: Arial, Helvetica, sans-serif; color: #101828; max-width: 560px; margin: 0 auto; padding: 24px; background: #ffffff; border: 1px solid #EAECF0; border-radius: 12px;">
  <h2 style="margin: 0 0 12px; font-size: 20px; color: #101828;">Welcome to Daily Brief</h2>
  <p style="margin: 0 0 14px; font-size: 14px; line-height: 1.6; color: #475467;">
    You have been invited to create a Daily Brief workspace for <strong>{{company_name}}</strong>.
  </p>
  <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.6; color: #475467;">
    Click the button below to choose a plan and activate your organization account with <strong>{{recipient_email}}</strong>.
  </p>
  <a href="{{invite_link}}" style="display: inline-block; background: #4361EE; color: #FFFFFF; text-decoration: none; font-weight: 600; font-size: 14px; padding: 10px 20px; border-radius: 8px;">
    Activate Daily Brief
  </a>
  <p style="margin: 20px 0 0; font-size: 12px; color: #98A2B3;">
    If the button doesn't work, open: {{invite_link}}
  </p>
</div>`,
};

function readEnvMailerDefaults() {
    const resendKey = (process.env.RESEND_API_KEY || "").trim();
    const smtpUser = (process.env.SMTP_USER || process.env.GMAIL_USER || "").trim();
    const smtpPass = process.env.SMTP_PASS || process.env.GMAIL_APP_PASSWORD || "";
    const smtpHost = (process.env.SMTP_HOST || "").trim() || (smtpUser ? "smtp.gmail.com" : "");
    const rawPort = Number(process.env.SMTP_PORT || "465");
    const smtpPort = Number.isFinite(rawPort) && rawPort >= 1 && rawPort <= 65535 ? Math.round(rawPort) : 465;
    const smtpSecure = process.env.SMTP_SECURE
        ? process.env.SMTP_SECURE.trim().toLowerCase() === "true"
        : smtpPort === 465;
    const fromEmail = (process.env.MAIL_FROM || process.env.COMPANY_FROM_EMAIL || smtpUser).trim().toLowerCase();
    const fromName = (process.env.MAIL_FROM_NAME || "Daily Brief").trim() || "Daily Brief";

    return {
        resendKey,
        smtpHost,
        smtpPort,
        smtpSecure,
        smtpUser,
        smtpPass,
        fromEmail,
        fromName,
    };
}

let cachedTransporter: nodemailer.Transporter | null = null;
let cachedTransporterKey = "";

async function seedMailerFromEnvIfMissing(): Promise<StoredMailerSettings | null> {
    try {
        const existing = await sql`
            SELECT value
            FROM platform_settings
            WHERE key = 'mailer'
            LIMIT 1;
        `;
        if (existing.length > 0 && existing[0].value) {
            return existing[0].value as StoredMailerSettings;
        }

        const env = readEnvMailerDefaults();
        const hasEnvSmtp = Boolean(env.smtpHost && env.fromEmail && (!env.smtpUser || env.smtpPass));
        const hasEnvResend = Boolean(env.resendKey && env.fromEmail);
        if (!hasEnvSmtp && !hasEnvResend) {
            return null;
        }

        const provider: "resend" | "smtp" = hasEnvSmtp ? "smtp" : "resend";
        const initial: StoredMailerSettings = {
            provider,
            from_name: stripHeaderCrLf(env.fromName) || "Daily Brief",
            from_email: stripHeaderCrLf(env.fromEmail).toLowerCase(),
            reply_to: stripHeaderCrLf(env.fromEmail).toLowerCase(),
            ...(env.resendKey ? { resend_api_key_enc: encryptPlatformSecret(env.resendKey) } : {}),
            ...(env.smtpHost ? { smtp_host: stripHeaderCrLf(env.smtpHost) } : {}),
            smtp_port: env.smtpPort,
            smtp_secure: env.smtpSecure,
            ...(env.smtpUser ? { smtp_user: stripHeaderCrLf(env.smtpUser) } : {}),
            ...(env.smtpPass ? { smtp_pass_enc: encryptPlatformSecret(env.smtpPass) } : {}),
        };

        await sql`
            INSERT INTO platform_settings (key, value, updated_at, updated_by)
            VALUES ('mailer', ${JSON.stringify(initial)}::jsonb, NOW(), 'env-migration')
            ON CONFLICT (key) DO NOTHING;
        `;

        const saved = await sql`
            SELECT value
            FROM platform_settings
            WHERE key = 'mailer'
            LIMIT 1;
        `;
        return saved[0]?.value ? (saved[0].value as StoredMailerSettings) : initial;
    } catch {
        return null;
    }
}

export async function getResolvedMailerConfig() {
    const seeded = await seedMailerFromEnvIfMissing();
    const stored = seeded ?? await getPlatformSetting<StoredMailerSettings>("mailer", {});
    const hasDbRecord = Boolean(
        seeded ||
        stored.provider ||
        stored.smtp_host ||
        stored.from_email ||
        stored.resend_api_key_enc ||
        stored.smtp_pass_enc
    );

    const env = readEnvMailerDefaults();
    const resendKey = decryptPlatformSecret(stored.resend_api_key_enc) || (hasDbRecord ? "" : env.resendKey);
    const smtpPass = decryptPlatformSecret(stored.smtp_pass_enc) || (hasDbRecord ? "" : env.smtpPass);
    const smtpUser = stored.smtp_user !== undefined ? stored.smtp_user : (hasDbRecord ? "" : env.smtpUser);
    const smtpHost = stored.smtp_host !== undefined ? stored.smtp_host : (hasDbRecord ? "" : env.smtpHost);
    const smtpPort = Number(stored.smtp_port || (hasDbRecord ? 465 : env.smtpPort));
    const smtpSecure = stored.smtp_secure !== undefined ? Boolean(stored.smtp_secure) : (hasDbRecord ? smtpPort === 465 : env.smtpSecure);

    const provider: "resend" | "smtp" =
        stored.provider || (smtpHost ? "smtp" : resendKey ? "resend" : "smtp");

    const fromEmail =
        (stored.from_email !== undefined
            ? stored.from_email
            : hasDbRecord
              ? smtpUser
              : env.fromEmail) || "";
    const fromName = (stored.from_name !== undefined ? stored.from_name : env.fromName) || "Daily Brief";
    const replyTo = (stored.reply_to !== undefined ? stored.reply_to : fromEmail) || fromEmail;

    const smtpAuthReady = (!smtpUser && !smtpPass) || Boolean(smtpUser && smtpPass);
    const configured =
        provider === "resend"
            ? Boolean(resendKey && fromEmail)
            : Boolean(smtpHost && fromEmail && smtpAuthReady);

    const source: "db" | "env" | "none" = hasDbRecord
        ? "db"
        : configured
          ? "env"
          : "none";

    return {
        provider,
        fromName,
        fromEmail,
        replyTo,
        resendApiKey: resendKey,
        maskedResendKey: maskSecret(resendKey),
        smtpHost,
        smtpPort,
        smtpSecure,
        smtpUser,
        smtpPass,
        hasSmtpPass: Boolean(smtpPass),
        configured,
        source,
    };
}

export async function saveMailerConfig(
    input: {
        provider?: "resend" | "smtp";
        fromName?: string;
        fromEmail?: string;
        replyTo?: string;
        resendApiKey?: string;
        smtpHost?: string;
        smtpPort?: number;
        smtpSecure?: boolean;
        smtpUser?: string;
        smtpPass?: string;
        clearSmtpPass?: boolean;
    },
    updatedBy: string
) {
    const current = await getPlatformSetting<StoredMailerSettings>("mailer", {});
    const next: StoredMailerSettings = { ...current };

    if (input.provider) next.provider = input.provider;
    if (input.fromName !== undefined) next.from_name = stripHeaderCrLf(input.fromName) || "Daily Brief";
    if (input.fromEmail !== undefined) {
        const cleanFrom = stripHeaderCrLf(input.fromEmail).toLowerCase();
        if (cleanFrom && !isValidEmail(cleanFrom)) {
            throw new Error("Invalid From Email format");
        }
        next.from_email = cleanFrom;
    }
    if (input.replyTo !== undefined) {
        const cleanReply = stripHeaderCrLf(input.replyTo).toLowerCase();
        if (cleanReply && !isValidEmail(cleanReply)) {
            throw new Error("Invalid Reply-To email format");
        }
        next.reply_to = cleanReply;
    }
    if (input.resendApiKey && input.resendApiKey.trim()) {
        next.resend_api_key_enc = encryptPlatformSecret(input.resendApiKey.trim());
    }
    if (input.smtpHost !== undefined) {
        const cleanHost = stripHeaderCrLf(input.smtpHost);
        if (cleanHost && /\s/.test(cleanHost)) {
            throw new Error("SMTP host contains invalid whitespace");
        }
        next.smtp_host = cleanHost;
    }
    if (input.smtpPort !== undefined && Number.isFinite(Number(input.smtpPort))) {
        const port = Math.round(Number(input.smtpPort));
        if (port < 1 || port > 65535) {
            throw new Error("SMTP port must be between 1 and 65535");
        }
        next.smtp_port = port;
    }
    if (input.smtpSecure !== undefined) next.smtp_secure = Boolean(input.smtpSecure);
    if (input.smtpUser !== undefined) {
        const cleanUser = stripHeaderCrLf(input.smtpUser);
        next.smtp_user = cleanUser;
        if (!cleanUser && !input.smtpPass?.trim()) {
            delete next.smtp_pass_enc;
        }
    }
    if (input.clearSmtpPass) {
        delete next.smtp_pass_enc;
    } else if (input.smtpPass && input.smtpPass.trim()) {
        next.smtp_pass_enc = encryptPlatformSecret(input.smtpPass.trim());
    }

    if ((next.provider ?? "smtp") === "smtp") {
        const hasUser = Boolean(next.smtp_user);
        const hasPass = Boolean(decryptPlatformSecret(next.smtp_pass_enc));
        if (hasUser && !hasPass) {
            throw new Error("SMTP password is required when SMTP user is set");
        }
        if (!hasUser && hasPass) {
            throw new Error("SMTP user is required when SMTP password is set");
        }
    }

    await setPlatformSetting("mailer", next, updatedBy);
    cachedTransporter = null;
    cachedTransporterKey = "";
    return getResolvedMailerConfig();
}

const EMAIL_TIMEOUT_MS = 15000;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
        promise.then(
            (val) => {
                clearTimeout(timer);
                resolve(val);
            },
            (err) => {
                clearTimeout(timer);
                reject(err);
            }
        );
    });
}

export async function sendPlatformEmail(params: {
    to: string | string[];
    subject: string;
    html: string;
    text?: string;
}): Promise<{ ok: boolean; from: string; error?: string }> {
    const blockedReason = isOutboundEmailBlocked();
    if (blockedReason) {
        return { ok: false, from: "disabled", error: `Outbound email blocked (${blockedReason})` };
    }
    const cfg = await getResolvedMailerConfig();
    const recipients = (Array.isArray(params.to) ? params.to : [params.to]).map(stripHeaderCrLf).filter(Boolean);
    const cleanSubject = stripHeaderCrLf(params.subject);
    const cleanFromName = stripHeaderCrLf(cfg.fromName).replace(/"/g, "");
    const cleanFromEmail = stripHeaderCrLf(cfg.fromEmail);
    const cleanReplyTo = stripHeaderCrLf(cfg.replyTo || "");
    const fromHeader = cleanFromEmail ? `"${cleanFromName}" <${cleanFromEmail}>` : "";

    if (!recipients.length) {
        return {
            ok: false,
            from: cleanFromEmail || "not-configured",
            error: "Recipient email is empty",
        };
    }

    if (!cfg.configured || !fromHeader) {
        return {
            ok: false,
            from: cleanFromEmail || "not-configured",
            error: "Email sender is not configured. Configure SMTP or Resend in Platform Admin Notifications.",
        };
    }

    try {
        if (cfg.provider === "resend") {
            const resend = new Resend(cfg.resendApiKey);
            const result = await withTimeout(
                resend.emails.send({
                    from: fromHeader,
                    to: recipients,
                    subject: cleanSubject,
                    html: params.html,
                    text: params.text,
                    replyTo: cleanReplyTo || undefined,
                }),
                EMAIL_TIMEOUT_MS,
                "Resend email delivery"
            );
            if ((result as { error?: { message?: string } })?.error) {
                return {
                    ok: false,
                    from: cleanFromEmail,
                    error: (result as { error?: { message?: string } }).error?.message || "Resend error",
                };
            }
            return { ok: true, from: cleanFromEmail };
        }

        const key = JSON.stringify([cfg.smtpHost, cfg.smtpPort, cfg.smtpSecure, cfg.smtpUser, cfg.smtpPass]);
        if (!cachedTransporter || cachedTransporterKey !== key) {
            cachedTransporter = nodemailer.createTransport({
                host: cfg.smtpHost,
                port: cfg.smtpPort,
                secure: cfg.smtpSecure,
                connectionTimeout: 10000,
                greetingTimeout: 10000,
                socketTimeout: 15000,
                ...(cfg.smtpUser ? { auth: { user: cfg.smtpUser, pass: cfg.smtpPass } } : {}),
            });
            cachedTransporterKey = key;
        }
        await withTimeout(
            cachedTransporter.sendMail({
                from: fromHeader,
                to: recipients.join(", "),
                subject: cleanSubject,
                html: params.html,
                text: params.text,
                ...(cleanReplyTo && cleanReplyTo !== cleanFromEmail ? { replyTo: cleanReplyTo } : {}),
            }),
            EMAIL_TIMEOUT_MS,
            "SMTP email delivery"
        );
        return { ok: true, from: cleanFromEmail };
    } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Failed to send email";
        return { ok: false, from: cleanFromEmail, error: msg };
    }
}

export async function dispatchPlatformNotification(
    eventType: keyof NotificationSettings["events"],
    title: string,
    details: Record<string, unknown>
): Promise<void> {
    const settings = await getPlatformSetting<NotificationSettings>(
        "notifications",
        DEFAULT_NOTIFICATION_SETTINGS
    );
    const shouldSend =
        Boolean(settings.events?.[eventType]) &&
        Array.isArray(settings.recipients) &&
        settings.recipients.length > 0;

    let emailSent = false;
    let emailError: string | null = null;

    if (shouldSend) {
        const rowsHtml = Object.entries(details)
            .map(
                ([k, v]) =>
                    `<tr><td style="padding:6px 10px;color:#667085;font-size:13px;border-bottom:1px solid #EAECF0;">${escapeHtmlText(k)}</td><td style="padding:6px 10px;color:#101828;font-size:13px;font-weight:600;border-bottom:1px solid #EAECF0;">${escapeHtmlText(String(v ?? "—"))}</td></tr>`
            )
            .join("");

        const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#ffffff;border:1px solid #EAECF0;border-radius:12px;">
          <p style="margin:0 0 6px;font-size:11px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;color:#4361EE;">Daily Brief Platform Alert</p>
          <h2 style="margin:0 0 16px;font-size:18px;color:#101828;">${escapeHtmlText(title)}</h2>
          <table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">${rowsHtml}</table>
        </div>`;

        const res = await sendPlatformEmail({
            to: settings.recipients,
            subject: `[Daily Brief Admin] ${title}`,
            html,
        });
        emailSent = res.ok;
        emailError = res.error ?? null;
    }

    try {
        await sql`
            INSERT INTO platform_event_log (event_type, title, details, email_sent, email_error)
            VALUES (${eventType}, ${title}, ${JSON.stringify(details)}::jsonb, ${emailSent}, ${emailError});
        `;
    } catch (err) {
        console.error("Failed to record platform event log:", err);
    }
}

export function renderInviteTemplate(
    template: string,
    vars: {
        invite_link: string;
        recipient_email: string;
        company_name: string;
    },
    isHtml = true
): string {
    const safeLink = isSafeHttpUrl(vars.invite_link, process.env.NODE_ENV !== "production")
        ? vars.invite_link.trim()
        : `${getAppBaseUrl()}/landing`;
    const safeEmail = isHtml ? escapeHtmlText(vars.recipient_email) : vars.recipient_email;
    const safeCompany = isHtml ? escapeHtmlText(vars.company_name) : vars.company_name;
    const base = isHtml ? sanitizeRichHtml(template) : template;
    return base
        .replace(/\{\{\s*invite_link\s*\}\}/gi, isHtml ? escapeHtmlText(safeLink) : safeLink)
        .replace(/\{\{\s*recipient_email\s*\}\}/gi, safeEmail)
        .replace(/\{\{\s*company_name\s*\}\}/gi, safeCompany);
}
