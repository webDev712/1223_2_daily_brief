import { getAppBaseUrl } from "@/lib/platformHtml";
import { sendPlatformEmail } from "@/lib/platformMailer";

type SendEmailOptions = {
  to: string;
  subject: string;
  html: string;
};

export { getAppBaseUrl };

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
  const result = await sendPlatformEmail({
    to: recipient,
    subject,
    html,
  });
  if (!result.ok) {
    throw new Error(result.error || "Failed to send email");
  }
}
