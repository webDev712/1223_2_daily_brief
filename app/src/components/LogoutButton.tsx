"use client";

import { signOut } from "next-auth/react";
import { useTranslations } from "next-intl";

export function LogoutButton() {
  const t = useTranslations("Common");
  return (
    <button onClick={() => signOut()}>
      {t("logOut")}
    </button>
  );
}