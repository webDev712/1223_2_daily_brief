'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import styles from './css/LanguageSwitch.module.css';

type LanguageSwitcherProps = {
  variant?: 'sidebar' | 'drawer';
  expanded?: boolean;
};

function GlobeIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M3.6 9h16.8" />
      <path d="M3.6 15h16.8" />
      <path d="M12 3a14.5 14.5 0 0 1 0 18" />
      <path d="M12 3a14.5 14.5 0 0 0 0 18" />
    </svg>
  );
}

export default function LanguageSwitcher({
  variant,
  expanded = false,
}: LanguageSwitcherProps = {}) {
  const locale = useLocale();
  const router = useRouter();
  const translation = useTranslations('Sidebar');

  const currentCode = locale.startsWith('es') ? 'es' : 'en';
  const nextCode = currentCode === 'en' ? 'es' : 'en';

  function changeLanguage(newLocale: string) {
    if (newLocale === currentCode) return;
    document.cookie =
      `NEXT_LOCALE=${newLocale}; path=/; max-age=31536000; SameSite=Lax`;
    router.refresh();
  }

  if (variant === 'sidebar' && !expanded) {
    return (
      <button
        type="button"
        onClick={() => changeLanguage(nextCode)}
        className={styles.collapsedBtn}
        aria-label={`${translation('language')}: ${currentCode.toUpperCase()}`}
      >
        <span>{currentCode.toUpperCase()}</span>
        <span className={styles.tooltip} role="tooltip">
          {translation('language')}: {currentCode.toUpperCase()} → {nextCode.toUpperCase()}
        </span>
      </button>
    );
  }

  if (variant === 'sidebar' || variant === 'drawer') {
    const rowClass = variant === 'drawer' ? styles.drawerRow : styles.expandedRow;
    return (
      <div className={rowClass} role="group" aria-label={translation('language')}>
        <div className={styles.rowLeft}>
          <GlobeIcon className={styles.rowIcon} />
          <span className={styles.rowLabel}>{translation('language')}</span>
        </div>
        <div className={styles.segmented}>
          <button
            type="button"
            onClick={() => changeLanguage('en')}
            className={`${styles.segmentBtn} ${currentCode === 'en' ? styles.segmentBtnActive : ''}`}
            aria-pressed={currentCode === 'en'}
          >
            EN
          </button>
          <button
            type="button"
            onClick={() => changeLanguage('es')}
            className={`${styles.segmentBtn} ${currentCode === 'es' ? styles.segmentBtnActive : ''}`}
            aria-pressed={currentCode === 'es'}
          >
            ES
          </button>
        </div>
      </div>
    );
  }

  return (
    <select
      value={currentCode}
      onChange={(e) => changeLanguage(e.target.value)}
      className={styles.legacySelect}
      aria-label={translation('language')}
    >
      <option value="en">EN</option>
      <option value="es">ES</option>
    </select>
  );
}
