'use client';

import { useGoogleStart } from "../../landing/Purchase";
import { LoginButton } from "../../src/components/LoginButton";
import './page.css'

export default function Login() {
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
          <h1>Keep Every Route on Track</h1>
          <p>Monitor driver activity, review reports and findings, manage shift handoffs, and complete daily briefs—all in one place.</p>
        </div>
      </div>
      <div>
        <div>Welcome!</div>
        <p>Sign in to your account with Google</p>
        <LoginButton onClick={loginGoogle} />
        <span>Can&apos;t log in? Contact your manager</span>
        <div onClick={() => startGoogle()}>Sign Up!</div>
      </div>
      {progress}
    </div>
  );
}
