"use client";

import styles from "./Checkbox.module.css";

export interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
  id?: string;
  name?: string;
  className?: string;
}

export function Checkbox({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
  id,
  name,
  className = "",
}: CheckboxProps) {
  return (
    <span className={`${styles.root} ${disabled ? styles.disabled : ""} ${className}`.trim()}>
      <input
        id={id}
        name={name}
        type="checkbox"
        className={styles.input}
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className={`${styles.box} ${checked ? styles.checked : ""}`} aria-hidden="true">
        {checked && (
          <svg className={styles.icon} viewBox="0 0 12 12" fill="none">
            <path
              d="M2 6L4.5 8.5L10 3"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </span>
    </span>
  );
}
