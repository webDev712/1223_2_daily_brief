import { ReactNode } from "react";
import styles from "./Badge.module.css";

export type BadgeTone = "neutral" | "brand" | "success" | "warning" | "danger" | "purple";

export function Badge({
  tone = "neutral",
  children,
  className = "",
}: {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}) {
  return <span className={`${styles.badge} ${styles[tone]} ${className}`}>{children}</span>;
}

export type StatusDotTone = "success" | "warning" | "danger" | "brand" | "neutral";

const DOT_CLASS: Record<StatusDotTone, string> = {
  success: styles.dotSuccess,
  warning: styles.dotWarning,
  danger: styles.dotDanger,
  brand: styles.dotBrand,
  neutral: styles.dotNeutral,
};

export function StatusLabel({
  tone = "neutral",
  children,
  className = "",
}: {
  tone?: StatusDotTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span className={`${styles.statusLabel} ${className}`}>
      <span className={`${styles.dot} ${DOT_CLASS[tone]}`} aria-hidden="true" />
      <span>{children}</span>
    </span>
  );
}
