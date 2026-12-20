"use client";

import { useEffect, useId, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { createPortal } from "react-dom";
import GuidePlayer from "./GuidePlayer";
import { guides, sectionGuides } from "@/lib/videoGuides";
import { Button } from "../ui/Button";
import { useInterface } from "./InterfaceProvider";
import styles from "./css/VideoGuide.module.css";

function PlayIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="6.75" stroke="currentColor" strokeWidth="1.5" />
      <path d="M6.5 5.3L11.1 8L6.5 10.7V5.3Z" fill="currentColor" />
    </svg>
  );
}

export function DashboardGuide() {
  const { mode } = useInterface();
  const active = usePathname() === "/dashboard" && mode !== "legacy";
  return active ? <DashboardGuideSlot /> : null;
}

function DashboardGuideSlot() {
  const [header, setHeader] = useState<Element | null>(null);

  useEffect(() => {
    const locate = () => setHeader(document.querySelector(".dashboard.new .select-dep-cont"));
    const observer = new MutationObserver(locate);
    observer.observe(document.body, { childList: true, subtree: true });
    locate();
    return () => observer.disconnect();
  }, []);

  return header && createPortal(<VideoGuide />, header);
}

export default function VideoGuide({ welcome }: { welcome?: string }) {
  const path = usePathname();
  const label = useTranslations("DailyBrief")("video_guide");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!welcome) return;
    const key = "guide:get-started:" + welcome;
    const frame = requestAnimationFrame(() => {
      try {
        if (localStorage.getItem(key)) return;
        localStorage.setItem(key, "1");
      } catch {
        return setOpen(true);
      }
      setOpen(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [welcome]);

  return (
    <>
      <Button size="sm" className={styles.trigger} title={label} aria-label={label}
        aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <PlayIcon /><b>{label}</b>
      </Button>
      {open && createPortal(
        <GuideDialog label={label} section={path.split("/")[1]} close={() => setOpen(false)} />,
        document.body,
      )}
    </>
  );
}

function GuideDialog({ label, section, close }: { label: string; section: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const listId = useId();
  const lang = useLocale().startsWith("es") ? 1 : 0;
  const topics = sectionGuides(section);
  const [index, setIndex] = useState(0);
  const [expanded, setExpanded] = useState(() => !window.matchMedia("(max-width: 850px)").matches);
  const [failed, setFailed] = useState(false);
  const current = topics[index];

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog ref={dialog} aria-label={label} className={current ? styles.player : styles.empty}
      onCancel={close} onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div>
        <div className={styles.top}>
          <strong>{current ? guides[current][lang] : label}</strong>
          {topics.length > 1 && (
            <Button size="sm" variant={expanded ? "secondary" : "ghost"} aria-controls={listId}
              aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
              <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                <rect x="2" y="3" width="16" height="14" rx="2" />
                <path d="M12 3v14M14 7h2m-2 3h2m-2 3h2" />
              </svg>
              {lang ? "Temas" : "Topics"}
            </Button>
          )}
          <Button size="iconSm" variant="ghost" aria-label={lang ? "Cerrar" : "Close"} onClick={close}>
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
              <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          </Button>
        </div>
        <div className={styles.body}>
          {current && !failed ? (
            <GuidePlayer topic={current} lang={lang} onError={() => setFailed(true)} />
          ) : (
            <div className={styles.message}>
              <div><PlayIcon /></div>
              <strong>{failed ? (lang ? "No se pudo cargar el vídeo" : "Couldn’t load the video")
                : (lang ? "Guía en preparación" : "Video guide coming soon")}</strong>
              {failed ? <Button onClick={() => setFailed(false)}>{lang ? "Reintentar" : "Try again"}</Button>
                : <p>{lang ? "Estamos preparando una guía para esta sección." : "We’re recording a walkthrough for this section."}</p>}
            </div>
          )}
          {topics.length > 1 && (
            <aside id={listId} className={styles.topics} hidden={!expanded} aria-label={lang ? "Temas" : "Topics"}>
              {topics.map((topic, i) => (
                <button key={topic} type="button" aria-pressed={index === i} onClick={() => {
                  setFailed(false);
                  setIndex(i);
                  if (window.matchMedia("(max-width: 850px)").matches) setExpanded(false);
                }}>
                  <span>{String(i + 1).padStart(2, "0")}</span>
                  {guides[topic][lang]} <span>{guides[topic][2]}</span>
                </button>
              ))}
            </aside>
          )}
        </div>
      </div>
    </dialog>
  );
}
