import VideoGuide from "@/app/src/components/VideoGuide";
import { ReactNode } from "react";
import { Badge, BadgeTone } from "./Badge";
import styles from "./PageHeader.module.css";

export function PageHeader({
  title,
  badge,
  badgeTone = "neutral",
  subtitle,
  controls,
}: {
  title: string;
  badge?: string;
  badgeTone?: BadgeTone;
  subtitle?: string;
  controls?: ReactNode;
}) {
  return (
    <div className={styles.header}>
      <div className={styles.titleBlock}>
        <div className={styles.titleRow}>
          <h1 className={styles.title}>{title}</h1>
          {badge && <Badge tone={badgeTone}>{badge}</Badge>}
        </div>
        {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
      </div>
      <div className={styles.controls}>
        <VideoGuide />
        {controls}
      </div>
    </div>
  );
}
