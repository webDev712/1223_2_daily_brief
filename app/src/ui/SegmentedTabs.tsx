"use client";

import styles from "./SegmentedTabs.module.css";

export interface TabOption<T extends string> {
  value: T;
  label: string;
}

export function SegmentedTabs<T extends string>({
  options,
  value,
  onChange,
  fullWidth = false,
  className = "",
}: {
  options: TabOption<T>[];
  value: T;
  onChange: (value: T) => void;
  fullWidth?: boolean;
  className?: string;
}) {
  return (
    <div
      className={`${styles.tabs} ${fullWidth ? styles.fullWidth : ""} ${className}`}
      role="tablist"
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={`${styles.tab} ${active ? styles.tabActive : ""}`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
