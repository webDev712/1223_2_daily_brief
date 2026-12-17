import nodemailer from "nodemailer";

type SendEmailOptions = {
  to: string;
  subject: string;
  html: string;
};

let cachedTransporter: nodemailer.Transporter | null = null;
let cachedConfigKey = "";

function readMailConfig() {
  const host = (process.env.SMTP_HOST || "").trim();
  const portRaw = Number(process.env.SMTP_PORT || "465");
  const port = Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 465;
  const secure = process.env.SMTP_SECURE
    ? process.env.SMTP_SECURE.trim().toLowerCase() === "true"
    : port === 465;
  const user = (process.env.SMTP_USER || "").trim();
  const pass = process.env.SMTP_PASS || "";
  const fromEmail = (process.env.MAIL_FROM || user).trim();
  const fromName = (process.env.MAIL_FROM_NAME || "Daily Brief").trim();

  return { host, port, secure, user, pass, fromEmail, fromName };
}

function getTransporter() {
  const cfg = readMailConfig();
  if (!cfg.host) {
    throw new Error("SMTP_HOST is not configured");
  }
  if (!cfg.fromEmail) {
    throw new Error("MAIL_FROM or SMTP_USER is not configured");
  }
  if ((cfg.user && !cfg.pass) || (!cfg.user && cfg.pass)) {
    throw new Error("Both SMTP_USER and SMTP_PASS are required when using SMTP auth");
  }

  const key = JSON.stringify([cfg.host, cfg.port, cfg.secure, cfg.user, cfg.pass]);
  if (!cachedTransporter || cachedConfigKey !== key) {
    cachedTransporter = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      ...(cfg.user ? { auth: { user: cfg.user, pass: cfg.pass } } : {}),
    });
    cachedConfigKey = key;
  }

  return {
    transporter: cachedTransporter,
    from: cfg.fromName ? `"${cfg.fromName.replace(/"/g, "")}" <${cfg.fromEmail}>` : cfg.fromEmail,
  };
}

export function getAppBaseUrl(): string {
  return (process.env.AUTH_URL || process.env.NEXTAUTH_URL || "https://dytabrief.com").replace(/\/+$/, "");
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function sendEmail({ to, subject, html }: SendEmailOptions): Promise<void> {
  const recipient = to.trim();
  if (!recipient) {
    throw new Error("Recipient email is empty");
  }
  const { transporter, from } = getTransporter();
  await transporter.sendMail({
    from,
    to: recipient,
    subject: subject.replace(/[\r\n]+/g, " ").trim(),
    html,
  });
}
