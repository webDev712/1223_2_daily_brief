"use client";

import { signIn } from "next-auth/react";
import './css/LoginButton.css'
import { useState } from "react";
import Loader from "./Loader";

export function LoginButton({ loginHint }: { loginHint?: string }) {
  const [loading, setLoading] = useState(false);
  return (
    <div className="loginGoogle" onClick={() => 
      {
        setLoading(true);
        signIn(
          "google",
          {
            callbackUrl: "/daily-brief",
          },
          loginHint ? { login_hint: loginHint } : undefined
        );
        setLoading(false);
      }
    }>
        <div>Sign In!</div>
        {loading && (<Loader></Loader>)}
    </div>
  );
}