"use client";

import { useEffect, useRef, useState } from "react";
import { BriefIcon } from "./BriefIcon";
import styles from "./reportGroupBy.module.css";

export interface GroupByOption<T extends string> {
  value: T;
  label: string;
}

export default function GroupBySelect<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: T;
  options: GroupByOption<T>[];
  onChange: (value: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const current = options.find((opt) => opt.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className={styles.groupBy} ref={rootRef}>
      <span className={styles.groupByLabel} id={`${id}-label`}>
        {label}
      </span>
      <div className={styles.dropdownWrap}>
        <button
          id={id}
          type="button"
          className={styles.groupByTrigger}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-labelledby={`${id}-label ${id}`}
          onClick={() => setOpen((prev) => !prev)}
        >
          <span>{current?.label}</span>
          <span className={`${styles.chevron} ${open ? styles.chevronOpen : ""}`}>
            <BriefIcon name="chevron" size={14} />
          </span>
        </button>
        {open && (
          <div className={styles.menu} role="listbox" aria-labelledby={`${id}-label`}>
            {options.map((opt) => {
              const selected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={`${styles.option} ${selected ? styles.optionSelected : ""}`}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                >
                  <span>{opt.label}</span>
                  {selected && (
                    <svg className={styles.check} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="m3.5 8.5 3 3 6-6" />
                    </svg>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
