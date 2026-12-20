"use client";

import { useEffect, useRef, useState } from "react";
import { guides, type Guide } from "@/lib/videoGuides";
import styles from "./css/VideoGuide.module.css";

function clock(seconds: number) {
  return Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
}

export default function GuidePlayer({ topic, lang, onError }: {
  topic: Guide;
  lang: number;
  onError: () => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [rate, setRate] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    const update = () => setFullscreen(document.fullscreenElement === frame.current);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);

  function toggle() {
    const media = video.current;
    if (!media) return;
    if (media.paused) void media.play().catch(() => setPlaying(false));
    else media.pause();
  }

  async function expand() {
    if (fullscreen) return document.exitFullscreen();
    const media = video.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (frame.current?.requestFullscreen) await frame.current.requestFullscreen();
    else media?.webkitEnterFullscreen?.();
  }

  const playLabel = playing ? (lang ? "Pausar" : "Pause") : (lang ? "Reproducir" : "Play");
  const muteLabel = volume ? (lang ? "Silenciar" : "Mute") : (lang ? "Activar sonido" : "Unmute");
  const fullLabel = fullscreen ? (lang ? "Salir de pantalla completa" : "Exit fullscreen") : (lang ? "Pantalla completa" : "Fullscreen");

  return (
    <div ref={frame} className={styles.frame}>
      <button className={styles.screen} type="button" aria-label={playLabel} onClick={toggle}>
        <video ref={video} className={styles.video} src={`/api/guides/${topic}`} playsInline autoPlay preload="metadata"
          aria-label={guides[topic][lang]} onError={onError}
          onLoadStart={() => { setTime(0); setDuration(0); setPlaying(false); }}
          onLoadedMetadata={({ currentTarget: media }) => {
            setDuration(media.duration);
            media.playbackRate = rate;
          }}
          onTimeUpdate={event => setTime(event.currentTarget.currentTime)}
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
          onVolumeChange={({ currentTarget: media }) => setVolume(media.muted ? 0 : media.volume)} />
        {!playing && <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4l12 8-12 8Z" /></svg>}
      </button>
      <div className={styles.controls}>
        <button type="button" onClick={toggle} aria-label={playLabel} title={playLabel}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={playing ? "M5 4h5v16H5zM14 4h5v16h-5z" : "M6 3l15 9-15 9Z"} /></svg>
        </button>
        <input className={styles.seek} type="range" min={0} max={duration} step="0.1" value={time}
          aria-label={lang ? "Posición" : "Seek"} aria-valuetext={clock(time)} disabled={!duration}
          onChange={event => {
            const seconds = event.target.valueAsNumber;
            if (video.current) video.current.currentTime = seconds;
            setTime(seconds);
          }} />
        <span>{clock(time)} / {duration ? clock(duration) : guides[topic][2]}</span>
        <button type="button" aria-label={muteLabel} title={muteLabel} onClick={() => {
          const media = video.current;
          if (!media) return;
          if (!media.volume) media.volume = 1;
          media.muted = Boolean(volume);
        }}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M2 9h4l6-5v16l-6-5H2Z" />
            <path d={volume ? "M15 8q4 4 0 8M18 5q7 7 0 14" : "M16 9l6 6m0-6-6 6"} fill="none" stroke="currentColor" strokeWidth="2" />
          </svg>
        </button>
        <input className={styles.volume} type="range" aria-label={lang ? "Volumen" : "Volume"}
          min="0" max="1" step="0.01" value={volume} onChange={event => {
            if (!video.current) return;
            video.current.muted = false;
            video.current.volume = event.target.valueAsNumber;
          }} />
        <select aria-label={lang ? "Velocidad" : "Playback speed"} value={rate} onChange={event => {
          const speed = Number(event.target.value);
          setRate(speed);
          if (video.current) video.current.playbackRate = speed;
        }}>
          {[0.75, 1, 1.25, 1.5, 1.75, 2].map(speed => <option key={speed} value={speed}>{speed}×</option>)}
        </select>
        <button type="button" aria-label={fullLabel} title={fullLabel} onClick={expand}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d={fullscreen ? "M9 3v6H3m12-6v6h6M9 21v-6H3m12 6v-6h6" : "M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6"} fill="none" stroke="currentColor" strokeWidth="2" />
          </svg>
        </button>
      </div>
    </div>
  );
}
