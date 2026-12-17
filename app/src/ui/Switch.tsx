"use client";

import styles from "./Switch.module.css";

export function Switch({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`${styles.switch} ${checked ? styles.switchOn : ""}`}
    >
      <span className={styles.thumb} />
    </button>
  );
}
