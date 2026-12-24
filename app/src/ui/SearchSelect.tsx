"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import styles from "./SearchSelect.module.css";

export interface SearchSelectOption {
  value: string;
  label: string;
  subLabel?: string;
}

export function SearchSelect({
  value,
  onChange,
  options,
  allLabel,
  searchPlaceholder,
  emptyLabel,
  ariaLabel,
  alignRight = false,
  className = "",
}: {
  value: string;
  onChange: (value: string) => void;
  options: SearchSelectOption[];
  allLabel: string;
  searchPlaceholder: string;
  emptyLabel?: string;
  ariaLabel?: string;
  alignRight?: boolean;
  className?: string;
}) {
  const t = useTranslations("Common");
  const resolvedEmptyLabel = emptyLabel ?? t("noMatches");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    const timer = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    const onPointerDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(timer);
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) || null,
    [options, value]
  );

  const normalizedQuery = query.trim().toLowerCase();

  const filteredOptions = useMemo(() => {
    if (!normalizedQuery) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(normalizedQuery) ||
        (opt.subLabel && opt.subLabel.toLowerCase().includes(normalizedQuery))
    );
  }, [options, normalizedQuery]);

  const showAllOption =
    !normalizedQuery || allLabel.toLowerCase().includes(normalizedQuery);

  return (
    <div ref={rootRef} className={`${styles.root} ${className}`}>
      <button
        type="button"
        className={`${styles.trigger} ${open ? styles.triggerOpen : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel || allLabel}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className={styles.triggerLabel}>
          {selectedOption ? selectedOption.label : allLabel}
        </span>
        <span className={`${styles.chevron} ${open ? styles.chevronOpen : ""}`}>
          <svg width="14" height="14" viewBox="0 0 18 18" fill="none" aria-hidden="true">
            <path
              d="M4.5 6.75L9 11.25L13.5 6.75"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      </button>

      {open && (
        <div
          className={`${styles.popover} ${alignRight ? styles.popoverAlignRight : ""}`}
          role="listbox"
        >
          <div className={styles.searchBar}>
            <span className={styles.searchIcon}>
              <svg width="13" height="13" viewBox="0 0 18 18" fill="none" aria-hidden="true">
                <path
                  d="M8.25 14.25C11.5637 14.25 14.25 11.5637 14.25 8.25C14.25 4.93629 11.5637 2.25 8.25 2.25C4.93629 2.25 2.25 4.93629 2.25 8.25C2.25 11.5637 4.93629 14.25 8.25 14.25Z"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M15.75 15.75L12.4875 12.4875"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <input
              ref={inputRef}
              type="text"
              className={styles.searchInput}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
            />
            {query && (
              <button
                type="button"
                className={styles.clearBtn}
                onClick={() => setQuery("")}
                aria-label={t("clearSearch")}
              >
                <svg width="11" height="11" viewBox="0 0 18 18" fill="none" aria-hidden="true">
                  <path
                    d="M4.5 4.5L13.5 13.5M13.5 4.5L4.5 13.5"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            )}
          </div>

          <div className={styles.optionsList}>
            {showAllOption && (
              <button
                type="button"
                role="option"
                aria-selected={value === ""}
                className={`${styles.optionBtn} ${
                  value === "" ? styles.optionBtnActive : ""
                }`}
                onClick={() => {
                  onChange("");
                  setOpen(false);
                }}
              >
                <span className={styles.optionText}>
                  <span className={styles.optionMain}>{allLabel}</span>
                </span>
                {value === "" && (
                  <span className={styles.checkIcon}>
                    <svg width="13" height="13" viewBox="0 0 18 18" fill="none" aria-hidden="true">
                      <path
                        d="M15 4.5L6.75 12.75L3 9"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                )}
              </button>
            )}

            {filteredOptions.map((opt) => {
              const active = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={`${styles.optionBtn} ${
                    active ? styles.optionBtnActive : ""
                  }`}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                >
                  <span className={styles.optionText}>
                    <span className={styles.optionMain}>{opt.label}</span>
                    {opt.subLabel && (
                      <span className={styles.optionSub}>{opt.subLabel}</span>
                    )}
                  </span>
                  {active && (
                    <span className={styles.checkIcon}>
                      <svg width="13" height="13" viewBox="0 0 18 18" fill="none" aria-hidden="true">
                        <path
                          d="M15 4.5L6.75 12.75L3 9"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </span>
                  )}
                </button>
              );
            })}

            {!showAllOption && filteredOptions.length === 0 && (
              <div className={styles.emptyState}>{resolvedEmptyLabel}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
