"use client";

import "./css/LoginButton.css";

export function LoginButton({ onClick }: { onClick: () => void }) {
  return (
    <div className="loginGoogle" onClick={onClick}>
      <div>Sign In!</div>
    </div>
  );
}
