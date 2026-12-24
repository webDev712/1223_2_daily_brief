"use client";

import { useTranslations } from "next-intl";
import "./css/LoginButton.css";

export function LoginButton({ onClick }: { onClick: () => void }) {
  const t = useTranslations("Common");
  return (
    <div className="loginGoogle" onClick={onClick}>
      <div>{t("signIn")}</div>
    </div>
  );
}
