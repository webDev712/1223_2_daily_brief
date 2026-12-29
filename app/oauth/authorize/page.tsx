"use client";

import Image from "next/image";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { signIn } from "next-auth/react";
import { Button, Card, Field, Input } from "@/app/src/ui";
import { LoginButton } from "@/app/src/components/LoginButton";
import {
  BotAccessFields,
  BotPermissions,
  PRESET_PERMISSIONS,
} from "@/app/(dashboard)/teams-and-roles/BotConnectTab";

function BrandLoader({ label }: { label: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 16, padding: "28px 0", textAlign: "center" }}>
      <style>{`@keyframes dbOauthSpin { to { transform: rotate(360deg); } }`}</style>
      <div style={{ position: "relative", width: 64, height: 64, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div
          style={{
            position: "absolute",
            inset: 0,
            borderRadius: "9999px",
            border: "2.5px solid var(--db-border-subtle)",
            borderTopColor: "var(--db-brand)",
            animation: "dbOauthSpin 0.85s linear infinite",
          }}
        />
        <Image src="/landing_logo.svg" alt="DaytaBrief" width={36} height={36} style={{ borderRadius: 8 }} />
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <span style={{ fontSize: 15, fontWeight: 700, color: "var(--db-text-primary)" }}>DaytaBrief</span>
        <span style={{ fontSize: 13, color: "var(--db-text-secondary)" }}>{label}</span>
      </div>
    </div>
  );
}

function AuthorizeContent() {
  const sp = useSearchParams();
  const qs = sp.toString();
  const [view, setView] = useState<"loading" | "connecting" | "error" | "unauthenticated" | "forbidden" | "limit" | "ready">("loading");
  const [errorMsg, setErrorMsg] = useState("");
  const [clientName, setClientName] = useState("AI Assistant");
  const [companyName, setCompanyName] = useState("");
  const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);
  const [botName, setBotName] = useState("");
  const [permissions, setPermissions] = useState<BotPermissions>({ ...PRESET_PERMISSIONS.read_only });
  const [allDepartments, setAllDepartments] = useState(true);
  const [selectedDeptIds, setSelectedDeptIds] = useState<string[]>([]);
  const [readOnlyOnly, setReadOnlyOnly] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(`/api/oauth/authorize?${qs}`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!active) return;
        if (!res.ok) {
          setErrorMsg(data.error || "Invalid authorization request");
          setView("error");
          return;
        }
        const name = typeof data.client_name === "string" ? data.client_name : "AI Assistant";
        const actorName = typeof data.actor_name === "string" ? data.actor_name.trim() : "";
        setClientName(name);
        if (data.status === "unauthenticated") {
          setBotName(name);
          return setView("unauthenticated");
        }
        if (data.status === "forbidden") {
          setBotName(name);
          return setView("forbidden");
        }
        setCompanyName(String(data.company_name ?? ""));
        setDepartments(Array.isArray(data.departments) ? data.departments : []);
        const restrictedToReadOnly = data.read_only_only === true;
        setReadOnlyOnly(restrictedToReadOnly);
        setBotName(restrictedToReadOnly && actorName ? `${actorName}'s ${name}`.slice(0, 80) : name);
        if (restrictedToReadOnly) {
          setPermissions({ ...PRESET_PERMISSIONS.read_only });
        }
        if (Number(data.bot_count ?? 0) >= Number(data.max_tokens ?? 5)) {
          setErrorMsg(`Maximum ${data.max_tokens ?? 5} bots connected. Delete one in Teams & Roles → Bot Connect first.`);
          return setView("limit");
        }
        setView("ready");
      })
      .catch(() => {
        if (!active) return;
        setErrorMsg("Failed to load authorization request");
        setView("error");
      });
    return () => {
      active = false;
    };
  }, [qs]);

  const handleGoogleSignIn = async () => {
    setBusy(true);
    try {
      const result = await signIn("google", { redirectTo: `/oauth/authorize${qs ? `?${qs}` : ""}`, redirect: false });
      if (result?.url) window.location.assign(result.url);
      else setBusy(false);
    } catch {
      setBusy(false);
    }
  };

  const handleCancel = () => {
    const redirectUri = sp.get("redirect_uri") ?? "";
    const state = sp.get("state") ?? "";
    if (!redirectUri) return window.location.assign("/teams-and-roles");
    try {
      const url = new URL(redirectUri);
      url.searchParams.set("error", "access_denied");
      if (state) url.searchParams.set("state", state);
      window.location.assign(url.toString());
    } catch {
      window.location.assign("/teams-and-roles");
    }
  };

  const handleAllow = async () => {
    if (busy) return;
    if (!allDepartments && selectedDeptIds.length === 0) {
      setErrorMsg("Select at least one department");
      return;
    }
    setBusy(true);
    setErrorMsg("");
    setView("connecting");
    try {
      const res = await fetch("/api/oauth/authorize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: sp.get("client_id") ?? "",
          redirect_uri: sp.get("redirect_uri") ?? "",
          response_type: sp.get("response_type") ?? "",
          code_challenge: sp.get("code_challenge") ?? "",
          code_challenge_method: sp.get("code_challenge_method") ?? "",
          state: sp.get("state") ?? "",
          resource: sp.get("resource") ?? "",
          bot_name: botName.trim() || clientName,
          permissions: readOnlyOnly ? { ...PRESET_PERMISSIONS.read_only } : permissions,
          department_ids: allDepartments ? null : selectedDeptIds,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.redirect_url) {
        setErrorMsg(data.error || "Could not authorize connection");
        setBusy(false);
        setView("ready");
        return;
      }
      window.location.assign(String(data.redirect_url));
    } catch {
      setErrorMsg("Network error");
      setBusy(false);
      setView("ready");
    }
  };

  return (
    <div style={{ width: "100%", flex: 1, minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: "24px 16px", backgroundColor: "var(--db-bg-page)", boxSizing: "border-box" }}>
      <Card style={{ width: "100%", maxWidth: 460, padding: 28, display: "flex", flexDirection: "column", gap: 20 }}>
        {view === "loading" && <BrandLoader label="Connecting…" />}
        {view === "connecting" && <BrandLoader label={`Connected to ${clientName}. Redirecting…`} />}

        {view !== "loading" && view !== "connecting" && (
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Image src="/landing_logo.svg" alt="DaytaBrief" width={28} height={28} style={{ borderRadius: 7 }} />
            <span style={{ fontSize: 15, fontWeight: 700, color: "var(--db-text-primary)" }}>
              DaytaBrief
            </span>
          </div>
        )}

        {view === "error" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>Cannot connect</h1>
            <div style={{ padding: "10px 12px", borderRadius: "var(--db-radius-sm)", backgroundColor: "var(--db-danger-tint)", border: "1px solid var(--db-danger-border)", color: "var(--db-danger-text)", fontSize: 13 }}>{errorMsg}</div>
          </div>
        )}
        {view === "unauthenticated" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>Connect {clientName}</h1>
            <p style={{ margin: 0, fontSize: 13.5, color: "var(--db-text-secondary)" }}>Sign in as a Company Owner or Manager to approve access.</p>
            <LoginButton onClick={() => void handleGoogleSignIn()} />
          </div>
        )}
        {view === "forbidden" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>Owner or Manager access required</h1>
            <p style={{ margin: 0, fontSize: 13.5, color: "var(--db-text-secondary)" }}>Only a Company Owner or Manager can connect AI bots.</p>
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <Button variant="secondary" size="md" onClick={handleCancel}>Cancel</Button>
            </div>
          </div>
        )}
        {view === "limit" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>Bot limit reached</h1>
            <div style={{ padding: "10px 12px", borderRadius: "var(--db-radius-sm)", backgroundColor: "var(--db-danger-tint)", border: "1px solid var(--db-danger-border)", color: "var(--db-danger-text)", fontSize: 13 }}>{errorMsg}</div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <Button variant="secondary" size="md" onClick={handleCancel}>Cancel</Button>
              <Button variant="primary" size="md" onClick={() => window.location.assign("/teams-and-roles")}>Manage Bots</Button>
            </div>
          </div>
        )}
        {view === "ready" && (
          <form style={{ display: "flex", flexDirection: "column", gap: 16 }} onSubmit={(e) => { e.preventDefault(); void handleAllow(); }}>
            <div>
              <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>Connect {clientName}</h1>
              <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "var(--db-text-secondary)" }}>Allow access to <strong>{companyName}</strong></p>
            </div>
            {errorMsg && (
              <div style={{ padding: "10px 12px", borderRadius: "var(--db-radius-sm)", backgroundColor: "var(--db-danger-tint)", border: "1px solid var(--db-danger-border)", color: "var(--db-danger-text)", fontSize: 13 }}>{errorMsg}</div>
            )}
            <Field label="Bot Name">
              <Input type="text" required maxLength={80} value={botName} onChange={(e) => setBotName(e.target.value)} />
            </Field>
            <BotAccessFields
              permissions={readOnlyOnly ? { ...PRESET_PERMISSIONS.read_only } : permissions}
              onPermissionsChange={(next) =>
                setPermissions(readOnlyOnly ? { ...PRESET_PERMISSIONS.read_only } : next)
              }
              departments={departments}
              allDepartments={allDepartments}
              onAllDepartmentsChange={setAllDepartments}
              selectedDeptIds={selectedDeptIds}
              onToggleDept={(id) => setSelectedDeptIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))}
              readOnlyOnly={readOnlyOnly}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <Button variant="secondary" size="md" disabled={busy} onClick={handleCancel}>Cancel</Button>
              <Button variant="primary" size="md" type="submit" disabled={busy}>Allow</Button>
            </div>
          </form>
        )}
      </Card>
    </div>
  );
}

export default function OAuthAuthorizePage() {
  return (
    <Suspense
      fallback={
        <div style={{ width: "100%", flex: 1, minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: "24px 16px", backgroundColor: "var(--db-bg-page)", boxSizing: "border-box" }}>
          <Card style={{ width: "100%", maxWidth: 460, padding: 28 }}>
            <BrandLoader label="Connecting…" />
          </Card>
        </div>
      }
    >
      <AuthorizeContent />
    </Suspense>
  );
}
