"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { createPortal } from "react-dom";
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

export function GuideFallback() {
  const { mode } = useInterface();
  const path = usePathname();
  if (path !== "/dashboard" && (mode !== "legacy" || path === "/daily-brief")) return null;
  return <VideoGuide key={path} floating />;
}

export default function VideoGuide({ welcome, floating }: { welcome?: string; floating?: boolean }) {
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
      <Button size="sm" className={floating ? styles.floating : styles.trigger} title={label} aria-label={label}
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
  const video = useRef<HTMLVideoElement>(null);
  const lang = useLocale().startsWith("es") ? 1 : 0;
  const topics = sectionGuides(section);
  const [index, setIndex] = useState(0);
  const [speed, setSpeed] = useState(1);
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
          {current && (
            <select aria-label={lang ? "Velocidad" : "Playback speed"} value={speed} onChange={event => {
              const rate = Number(event.target.value);
              setSpeed(rate);
              if (video.current) {
                video.current.defaultPlaybackRate = rate;
                video.current.playbackRate = rate;
              }
            }}>
              {[0.75, 1, 1.25, 1.5, 1.75, 2].map(rate => <option key={rate} value={rate}>{rate}×</option>)}
            </select>
          )}
          <Button size="iconSm" variant="ghost" aria-label={lang ? "Cerrar" : "Close"} onClick={close}>
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
              <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          </Button>
        </div>
        {current && !failed ? (
          <video ref={video} className={styles.video} src={`/api/guides/${current}`} controls playsInline
            autoPlay preload="metadata" aria-label={guides[current][lang]}
            onLoadedMetadata={event => { event.currentTarget.playbackRate = speed; }}
            onRateChange={event => {
              const player = event.currentTarget;
              if (player.readyState) {
                if (player.defaultPlaybackRate !== player.playbackRate) player.defaultPlaybackRate = player.playbackRate;
                setSpeed(player.playbackRate);
              }
            }}
            onError={() => setFailed(true)} />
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
          <div className={styles.topics}>
            {topics.map((topic, i) => (
              <button key={topic} type="button" aria-pressed={index === i} onClick={() => {
                setFailed(false);
                setIndex(i);
              }}>
                {guides[topic][lang]} <span>{guides[topic][2]}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </dialog>
  );
}
