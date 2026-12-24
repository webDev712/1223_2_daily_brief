'use client';

import { useTranslations } from "next-intl";
import { useGoogleStart } from "../../landing/Purchase";
import { LoginButton } from "../../src/components/LoginButton";
import './page.css'

export default function Login() {
  const t = useTranslations("Auth");
  const { startGoogle, loginGoogle, progress } = useGoogleStart();
  return (
    <div className="login">
      <div>
        <div>
          <span></span>
          <div>Helen&apos;s Cleaners</div>
        </div>
        <div></div>
        <div>
          <h1>{t("heroTitle")}</h1>
          <p>{t("heroSubtitle")}</p>
        </div>
      </div>
      <div>
        <div>{t("welcome")}</div>
        <p>{t("signInGoogle")}</p>
        <LoginButton onClick={loginGoogle} />
        <span>{t("cantLogIn")}</span>
        <div onClick={() => startGoogle()}>{t("signUp")}</div>
      </div>
      {progress}
    </div>
  );
}
