"use client";

import type { CSSProperties } from "react";
import { interfaceFetch as fetch } from "@/lib/interfaceRequests";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  Badge,
  Button,
  Card,
  Field,
  Input,
  Modal,
  SegmentedTabs,
  Select,
  StatusLabel,
  Switch,
} from "@/app/src/ui";
import VideoGuide from "@/app/src/components/VideoGuide";
import type { Department } from "@/lib/types";

export type BotPreset = "read_only" | "analyst_alerts" | "ops_copilot" | "full_assistant";

export interface BotPermissions {
  preset: BotPreset;
  send_email: boolean;
  send_chat: boolean;
}

export const MAX_BOT_TOKENS = 5;

export const PRESET_LIST: BotPreset[] = [
  "read_only",
  "analyst_alerts",
  "ops_copilot",
  "full_assistant",
];

export const PRESET_PERMISSIONS: Record<BotPreset, BotPermissions> = {
  read_only: { preset: "read_only", send_email: false, send_chat: false },
  analyst_alerts: { preset: "analyst_alerts", send_email: true, send_chat: true },
  ops_copilot: { preset: "ops_copilot", send_email: true, send_chat: true },
  full_assistant: { preset: "full_assistant", send_email: true, send_chat: true },
};

const VALID_PRESETS = new Set<string>(PRESET_LIST);

function normalizePerms(raw: unknown, fallback?: unknown): BotPermissions {
  const root = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const legacy =
    root.communications && typeof root.communications === "object" && !Array.isArray(root.communications)
      ? (root.communications as Record<string, unknown>)
      : {};
  const preset =
    typeof root.preset === "string" && VALID_PRESETS.has(root.preset)
      ? (root.preset as BotPreset)
      : typeof fallback === "string" && VALID_PRESETS.has(fallback)
        ? (fallback as BotPreset)
        : "read_only";
  if (preset === "read_only") {
    return { preset, send_email: false, send_chat: false };
  }
  return {
    preset,
    send_email: typeof root.send_email === "boolean" ? root.send_email : legacy.send_email === true,
    send_chat: typeof root.send_chat === "boolean" ? root.send_chat : legacy.send_chat === true,
  };
}

export interface BotAccessLabels {
  accessLevel: string;
  presets: Record<BotPreset, string>;
  presetDesc: Record<BotPreset, string>;
  sendEmail: string;
  sendChat: string;
  allDepartments: string;
}

const DEFAULT_LABELS: BotAccessLabels = {
  accessLevel: "Access level",
  presets: {
    read_only: "View Only",
    analyst_alerts: "View & Alert",
    ops_copilot: "Assistant",
    full_assistant: "Full Access",
  },
  presetDesc: {
    read_only: "Read data, no changes",
    analyst_alerts: "Read data + email & chat",
    ops_copilot: "Edit briefs, reports & shifts",
    full_assistant: "All edits except users",
  },
  sendEmail: "Send Email",
  sendChat: "Send Chat",
  allDepartments: "All Departments",
};

const S = {
  col: { display: "flex", flexDirection: "column", gap: 24 } as CSSProperties,
  block: { display: "flex", flexDirection: "column", gap: 12 } as CSSProperties,
  header: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" } as CSSProperties,
  row: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" } as CSSProperties,
  title: { margin: 0, fontSize: 16, fontWeight: 700, color: "var(--db-text-primary)" } as CSSProperties,
  pill: { display: "inline-flex", alignItems: "center", gap: 8, padding: "5px 10px", borderRadius: "var(--db-radius-sm)", backgroundColor: "var(--db-bg-surface)", border: "1px solid var(--db-border-subtle)", fontSize: 12, color: "var(--db-text-secondary)" } as CSSProperties,
  mono: { fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace", fontSize: 12, color: "var(--db-text-primary)" } as CSSProperties,
  grid: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))", gap: 16 } as CSSProperties,
  card: { padding: "18px 20px", display: "flex", flexDirection: "column", gap: 12 } as CSSProperties,
  meta: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 12, color: "var(--db-text-secondary)" } as CSSProperties,
  chip: { display: "inline-flex", alignItems: "center", padding: "3px 8px", borderRadius: "var(--db-radius-sm)", backgroundColor: "var(--db-purple-tint)", border: "1px solid var(--db-border-subtle)", fontSize: 11.5, fontWeight: 500, color: "var(--db-purple)" } as CSSProperties,
  footer: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, paddingTop: 10, borderTop: "1px solid var(--db-border-subtle)", flexWrap: "wrap" } as CSSProperties,
  empty: { padding: "28px 20px", textAlign: "center", fontSize: 13, color: "var(--db-text-secondary)" } as CSSProperties,
  logRow: { display: "grid", gridTemplateColumns: "125px 130px 150px minmax(180px, 1fr) 80px", gap: 12, alignItems: "center", padding: "11px 18px", borderBottom: "1px solid var(--db-border-subtle)" } as CSSProperties,
  overline: { fontSize: 10, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--db-text-muted)" } as CSSProperties,
  form: { display: "flex", flexDirection: "column", gap: 16 } as CSSProperties,
  rowTwo: { display: "grid", gridTemplateColumns: "1fr 140px", gap: 12 } as CSSProperties,
  label: { fontSize: 12, fontWeight: 600, color: "var(--db-text-secondary)" } as CSSProperties,
  presetGrid: { display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 } as CSSProperties,
  presetBtn: { display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 3, padding: "11px 12px", borderRadius: "var(--db-radius-md)", borderWidth: 1, borderStyle: "solid", borderColor: "var(--db-border-subtle)", backgroundColor: "var(--db-bg-surface)", textAlign: "left", cursor: "pointer" } as CSSProperties,
  presetBtnActive: { borderColor: "var(--db-brand)", backgroundColor: "var(--db-brand-tint)" } as CSSProperties,
  dot: { width: 14, height: 14, borderRadius: "var(--db-radius-pill)", borderStyle: "solid", borderWidth: 1.5, borderColor: "var(--db-border-strong)", backgroundColor: "var(--db-bg-surface)", flexShrink: 0, boxSizing: "border-box" } as CSSProperties,
  dotActive: { borderWidth: 4.5, borderColor: "var(--db-brand)" } as CSSProperties,
  quickBox: { display: "flex", flexDirection: "column", gap: 10, padding: "12px 14px", borderRadius: "var(--db-radius-md)", border: "1px solid var(--db-border-subtle)", backgroundColor: "var(--db-bg-page)" } as CSSProperties,
  quickRow: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 } as CSSProperties,
  deptGrid: { display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "6px 12px" } as CSSProperties,
  deptItem: { display: "inline-flex", alignItems: "center", gap: 7, fontSize: 12.5, color: "var(--db-text-primary)", cursor: "pointer" } as CSSProperties,
  codeBox: { flex: 1, minWidth: 0, padding: "9px 12px", borderRadius: "var(--db-radius-sm)", backgroundColor: "var(--db-bg-muted)", border: "1px solid var(--db-border-subtle)", fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace", fontSize: 12, color: "var(--db-text-primary)", overflowX: "auto", whiteSpace: "nowrap" } as CSSProperties,
  codePre: { margin: 0, padding: 12, borderRadius: "var(--db-radius-sm)", backgroundColor: "var(--db-bg-muted)", border: "1px solid var(--db-border-subtle)", fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace", fontSize: 11.5, lineHeight: "17px", color: "var(--db-text-primary)", overflowX: "auto" } as CSSProperties,
  danger: { padding: "10px 12px", borderRadius: "var(--db-radius-sm)", backgroundColor: "var(--db-danger-tint)", border: "1px solid var(--db-danger-border)", color: "var(--db-danger-text)", fontSize: 13 } as CSSProperties,
  warn: { padding: "8px 12px", borderRadius: "var(--db-radius-sm)", backgroundColor: "var(--db-warning-tint)", border: "1px solid var(--db-warning-border)", color: "var(--db-warning-text)", fontSize: 12, fontWeight: 500 } as CSSProperties,
};

export function BotAccessFields({
  permissions,
  onPermissionsChange,
  departments,
  allDepartments,
  onAllDepartmentsChange,
  selectedDeptIds,
  onToggleDept,
  readOnlyOnly = false,
  labels = DEFAULT_LABELS,
}: {
  permissions: BotPermissions;
  onPermissionsChange: (next: BotPermissions) => void;
  departments: { id: string; name: string }[];
  allDepartments: boolean;
  onAllDepartmentsChange: (checked: boolean) => void;
  selectedDeptIds: string[];
  onToggleDept: (deptId: string) => void;
  readOnlyOnly?: boolean;
  labels?: BotAccessLabels;
}) {
  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <span style={S.label}>{labels.accessLevel}</span>
        <div style={S.presetGrid}>
          {PRESET_LIST.map((preset) => {
            const locked = readOnlyOnly && preset !== "read_only";
            const active = readOnlyOnly ? preset === "read_only" : permissions.preset === preset;
            return (
              <button
                key={preset}
                type="button"
                disabled={locked}
                aria-pressed={active}
                style={{
                  ...S.presetBtn,
                  ...(active ? S.presetBtnActive : {}),
                  ...(locked ? { opacity: 0.45, cursor: "not-allowed" } : {}),
                }}
                onClick={() => {
                  if (locked) return;
                  onPermissionsChange({ ...PRESET_PERMISSIONS[preset] });
                }}
              >
                <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ ...S.dot, ...(active ? S.dotActive : {}) }} aria-hidden="true" />
                  <span style={{ fontSize: 13, fontWeight: 600, color: "var(--db-text-primary)" }}>
                    {labels.presets[preset]}
                  </span>
                </span>
                <span style={{ paddingLeft: 22, fontSize: 11.5, lineHeight: "16px", color: "var(--db-text-secondary)" }}>
                  {labels.presetDesc[preset]}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div style={S.quickBox}>
        <div style={{ ...S.quickRow, opacity: permissions.preset === "read_only" ? 0.5 : 1 }}>
          <span style={{ fontSize: 13, fontWeight: 500, color: "var(--db-text-primary)" }}>{labels.sendEmail}</span>
          <Switch
            checked={permissions.preset === "read_only" ? false : permissions.send_email}
            disabled={permissions.preset === "read_only"}
            ariaLabel={labels.sendEmail}
            onChange={(checked) => onPermissionsChange({ ...permissions, send_email: checked })}
          />
        </div>
        <div style={{ ...S.quickRow, opacity: permissions.preset === "read_only" ? 0.5 : 1 }}>
          <span style={{ fontSize: 13, fontWeight: 500, color: "var(--db-text-primary)" }}>{labels.sendChat}</span>
          <Switch
            checked={permissions.preset === "read_only" ? false : permissions.send_chat}
            disabled={permissions.preset === "read_only"}
            ariaLabel={labels.sendChat}
            onChange={(checked) => onPermissionsChange({ ...permissions, send_chat: checked })}
          />
        </div>
        <div style={S.quickRow}>
          <span style={{ fontSize: 13, fontWeight: 500, color: "var(--db-text-primary)" }}>{labels.allDepartments}</span>
          <Switch
            checked={allDepartments}
            ariaLabel={labels.allDepartments}
            onChange={onAllDepartmentsChange}
          />
        </div>
        {!allDepartments && (
          <div style={S.deptGrid}>
            {departments.map((dept) => (
              <label key={dept.id} style={S.deptItem}>
                <input
                  type="checkbox"
                  style={{ width: 15, height: 15, margin: 0, accentColor: "var(--db-brand)" }}
                  checked={selectedDeptIds.includes(dept.id)}
                  onChange={() => onToggleDept(dept.id)}
                />
                <span>{dept.name}</span>
              </label>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

interface BotTokenRow {
  id: string;
  name: string;
  preset: BotPreset;
  permissions: BotPermissions;
  department_ids: string[] | null;
  token_prefix: string;
  is_active: boolean;
  expires_at: string | null;
  is_oauth?: boolean;
  last_used_at: string | null;
  created_at: string;
}

interface BotAuditLogRow {
  id: number;
  token_id: string | null;
  bot_name: string;
  tool_name: string;
  status: "ok" | "denied" | "error";
  summary: string;
  created_at: string;
}

type OAuthClientKey = "grok" | "claude" | "chatgpt" | "cursor";

const OAUTH_STEPS: Record<OAuthClientKey, string[]> = {
  grok: [
    "Connect apps → Add a custom connector",
    "Remote HTTPS → paste URL → Add plugin",
    "Sign in → click Allow",
  ],
  claude: [
    "Settings → Connectors → Add custom connector",
    "Paste URL → Add",
    "Sign in → click Allow",
  ],
  chatgpt: [
    "Settings → Apps & Connectors → Create",
    "Paste URL → OAuth → Create",
    "Sign in → click Allow",
  ],
  cursor: [
    "Settings → MCP → Add new MCP server",
    "Paste URL → Connect",
    "Sign in → click Allow",
  ],
};

function getTokenState(token: BotTokenRow): "active" | "paused" | "expired" {
  if (!token.is_active) return "paused";
  if (!token.is_oauth && token.expires_at && new Date(token.expires_at).getTime() <= Date.now()) {
    return "expired";
  }
  return "active";
}

function formatDateTime(value: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "—" : format(d, "MMM d, HH:mm");
}

function cleanSummary(summary: string): string {
  return summary.replace(/\s*\((?:read_only|analyst_alerts|ops_copilot|full_assistant|custom)\)\s*$/i, "").trim();
}

export default function BotConnectTab({
  departments,
  openCreateSignal,
  readOnlyOnly = false,
  actorName,
}: {
  departments: Department[];
  openCreateSignal: number;
  readOnlyOnly?: boolean;
  actorName?: string;
}) {
  const t = useTranslations("TeamsAndRoles.botConnect");
  const [tokens, setTokens] = useState<BotTokenRow[]>([]);
  const [endpointUrl, setEndpointUrl] = useState("https://daytabrief.com/mcp");
  const [loading, setLoading] = useState(true);
  const [logs, setLogs] = useState<BotAuditLogRow[]>([]);
  const [logsTotal, setLogsTotal] = useState(0);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logBotFilter, setLogBotFilter] = useState("all");

  const [showFormModal, setShowFormModal] = useState(false);
  const [editingToken, setEditingToken] = useState<BotTokenRow | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const [botName, setBotName] = useState("");
  const [expiryDays, setExpiryDays] = useState("");
  const [permissions, setPermissions] = useState<BotPermissions>({ ...PRESET_PERMISSIONS.read_only });
  const [allDepartments, setAllDepartments] = useState(true);
  const [selectedDeptIds, setSelectedDeptIds] = useState<string[]>([]);

  const [connectToken, setConnectToken] = useState<BotTokenRow | null>(null);
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [guideClient, setGuideClient] = useState<OAuthClientKey>("grok");
  const [plaintextToken, setPlaintextToken] = useState<string | null>(null);
  const [tokenToDelete, setTokenToDelete] = useState<BotTokenRow | null>(null);
  const [tokenToRegenerate, setTokenToRegenerate] = useState<BotTokenRow | null>(null);
  const lastSignalRef = useRef(0);

  const loadTokens = useCallback(async () => {
    try {
      const res = await fetch("/api/oauth/bots");
      if (!res.ok) return;
      const data = await res.json();
      setTokens(Array.isArray(data.tokens) ? data.tokens : []);
      if (typeof data.endpoint_url === "string" && data.endpoint_url) setEndpointUrl(data.endpoint_url);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadLogs = useCallback(
    async (offset = 0, append = false) => {
      setLogsLoading(true);
      try {
        const params = new URLSearchParams({ limit: "30", offset: String(offset) });
        if (logBotFilter !== "all") params.set("token_id", logBotFilter);
        const res = await fetch(`/api/oauth/logs?${params.toString()}`);
        if (!res.ok) return;
        const data = await res.json();
        const rows: BotAuditLogRow[] = Array.isArray(data.logs) ? data.logs : [];
        setLogs((prev) => (append ? [...prev, ...rows] : rows));
        setLogsTotal(Number(data.total ?? 0));
      } finally {
        setLogsLoading(false);
      }
    },
    [logBotFilter]
  );

  useEffect(() => {
    void loadTokens();
  }, [loadTokens]);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ limit: "30", offset: "0" });
    if (logBotFilter !== "all") params.set("token_id", logBotFilter);
    fetch(`/api/oauth/logs?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setLogs(Array.isArray(data.logs) ? data.logs : []);
        setLogsTotal(Number(data.total ?? 0));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [logBotFilter]);

  const openCreateModal = useCallback(() => {
    if (tokens.length >= MAX_BOT_TOKENS) {
      toast.error(t("maxTokensError"));
      return;
    }
    setEditingToken(null);
    const trimmedActor = (actorName || "").trim();
    setBotName(readOnlyOnly && trimmedActor ? `${trimmedActor}'s Bot`.slice(0, 80) : "");
    setExpiryDays("90");
    setPermissions({ ...PRESET_PERMISSIONS.read_only });
    setAllDepartments(true);
    setSelectedDeptIds([]);
    setShowFormModal(true);
  }, [tokens.length, t, readOnlyOnly, actorName]);

  useEffect(() => {
    if (openCreateSignal > lastSignalRef.current) {
      lastSignalRef.current = openCreateSignal;
      openCreateModal();
    }
  }, [openCreateSignal, openCreateModal]);

  const openEditModal = (token: BotTokenRow) => {
    setEditingToken(token);
    setBotName(token.name);
    setExpiryDays("");
    setPermissions(normalizePerms(token.permissions, token.preset));
    const hasScope = Array.isArray(token.department_ids) && token.department_ids.length > 0;
    setAllDepartments(!hasScope);
    setSelectedDeptIds(hasScope ? token.department_ids ?? [] : []);
    setShowFormModal(true);
  };

  const toggleDept = (deptId: string) => {
    setSelectedDeptIds((prev) => (prev.includes(deptId) ? prev.filter((id) => id !== deptId) : [...prev, deptId]));
  };

  const submitForm = async () => {
    const trimmed = botName.trim();
    if (!trimmed || formBusy) return;
    if (!allDepartments && selectedDeptIds.length === 0) {
      toast.error(t("selectDepartmentError"));
      return;
    }
    setFormBusy(true);
    try {
      const payload: Record<string, unknown> = {
        name: trimmed,
        permissions,
        department_ids: allDepartments ? null : selectedDeptIds,
      };
      if (editingToken) payload.id = editingToken.id;
      if (!editingToken || (!editingToken.is_oauth && expiryDays !== "")) {
        payload.expires_in_days = expiryDays === "" || expiryDays === "never" ? null : Number(expiryDays);
      }
      const res = await fetch("/api/oauth/bots", {
        method: editingToken ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        toast.error(err?.error || t("saveError"));
        return;
      }
      const data = await res.json();
      setShowFormModal(false);
      await loadTokens();
      void loadLogs(0, false);
      if (!editingToken && data.plaintext_token) {
        setConnectToken(data.token);
        setPlaintextToken(data.plaintext_token);
        if (data.endpoint_url) setEndpointUrl(data.endpoint_url);
        toast.success(t("createdToast"));
      } else {
        toast.success(t("updatedToast"));
      }
    } finally {
      setFormBusy(false);
    }
  };

  const toggleActive = async (token: BotTokenRow) => {
    const res = await fetch("/api/oauth/bots", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: token.id, is_active: !token.is_active }),
    });
    if (!res.ok) {
      toast.error(t("saveError"));
      return;
    }
    toast.success(token.is_active ? t("pausedToast") : t("resumedToast"));
    setShowFormModal(false);
    await loadTokens();
    void loadLogs(0, false);
  };

  const confirmRegenerate = async () => {
    if (!tokenToRegenerate) return;
    const res = await fetch("/api/oauth/bots", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: tokenToRegenerate.id, action: "regenerate" }),
    });
    if (!res.ok) {
      toast.error(t("saveError"));
      return;
    }
    const data = await res.json();
    setTokenToRegenerate(null);
    await loadTokens();
    void loadLogs(0, false);
    setConnectToken(data.token);
    setPlaintextToken(data.plaintext_token);
    toast.success(t("regeneratedToast"));
  };

  const confirmDelete = async () => {
    if (!tokenToDelete) return;
    const res = await fetch(`/api/oauth/bots?id=${encodeURIComponent(tokenToDelete.id)}`, { method: "DELETE" });
    if (!res.ok) {
      toast.error(t("saveError"));
      return;
    }
    setTokenToDelete(null);
    toast.success(t("deletedToast"));
    await loadTokens();
    void loadLogs(0, false);
  };

  const copyText = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t("copied"));
    } catch {
      toast.error(t("copyError"));
    }
  };

  const formatAction = (toolName: string) => {
    const map: Record<string, string> = {
      "token.created": t("actions.created"),
      "token.updated": t("actions.updated"),
      "token.paused": t("actions.paused"),
      "token.resumed": t("actions.resumed"),
      "token.regenerated": t("actions.regenerated"),
      "token.deleted": t("actions.deleted"),
    };
    if (toolName in map) return map[toolName];
    const clean = toolName.replace(/[_.]+/g, " ").trim();
    return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : toolName;
  };

  const deptNameById = new Map(departments.map((d) => [d.id, d.name]));
  const mcpJsonSnippet = JSON.stringify(
    {
      mcpServers: {
        "daily-brief": {
          url: endpointUrl,
          headers: { Authorization: `Bearer ${plaintextToken || "<YOUR_BOT_TOKEN>"}` },
        },
      },
    },
    null,
    2
  );

  return (
    <div style={S.col}>
      <div style={S.block}>
        <div style={S.header}>
          <div style={S.row}>
            <h2 style={S.title}>{t("tokensTitle")}</h2>
            <Badge tone="neutral">{tokens.length} / {MAX_BOT_TOKENS}</Badge>
          </div>
          <div style={S.pill}>
            <span style={S.mono}>{endpointUrl}</span>
            <Button variant="ghost" size="sm" onClick={() => copyText(endpointUrl)}>{t("copy")}</Button>
            <Button variant="secondary" size="sm" onClick={() => setShowGuideModal(true)}>{t("howToConnect")}</Button>
            <VideoGuide initialTopic="bot-connect" />
          </div>
        </div>

        {loading ? (
          <Card style={S.empty}>{t("loading")}</Card>
        ) : tokens.length === 0 ? (
          <Card style={S.empty}>{t("emptyTokens")}</Card>
        ) : (
          <div style={S.grid}>
            {tokens.map((token) => {
              const state = getTokenState(token);
              const normalized = normalizePerms(token.permissions, token.preset);
              const scopeLabel =
                Array.isArray(token.department_ids) && token.department_ids.length > 0
                  ? token.department_ids.map((id) => deptNameById.get(id) ?? id.slice(0, 6)).join(", ")
                  : t("allDepartments");
              return (
                <Card key={token.id} style={S.card}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={S.row}>
                      <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "var(--db-text-primary)" }}>{token.name}</h3>
                      <Badge tone="brand">{t(`presets.${normalized.preset}`)}</Badge>
                      <StatusLabel tone={state === "active" ? "success" : state === "paused" ? "warning" : "danger"}>
                        {t(`status.${state}`)}
                      </StatusLabel>
                    </div>
                    <div style={S.meta}>
                      <span>{scopeLabel}</span>
                      {!token.is_oauth && token.expires_at && (
                        <>
                          <span>·</span>
                          <span>{t("expires")}: {format(new Date(token.expires_at), "MMM d, yyyy")}</span>
                        </>
                      )}
                    </div>
                  </div>
                  {(normalized.send_email || normalized.send_chat) && (
                    <div style={S.row}>
                      {normalized.send_email && <span style={S.chip}>Email</span>}
                      {normalized.send_chat && <span style={S.chip}>Chat</span>}
                    </div>
                  )}
                  <div style={S.footer}>
                    <span style={{ fontSize: 12, color: "var(--db-text-muted)" }}>
                      {token.last_used_at ? `${t("lastUsed")}: ${formatDateTime(token.last_used_at)}` : ""}
                    </span>
                    <div style={S.row}>
                      {!token.is_oauth && (
                        <Button variant="secondary" size="sm" onClick={() => { setConnectToken(token); setPlaintextToken(null); }}>
                          {t("connect")}
                        </Button>
                      )}
                      <Button variant="secondary" size="sm" onClick={() => openEditModal(token)}>{t("edit")}</Button>
                      <Button variant="danger" size="sm" onClick={() => setTokenToDelete(token)}>{t("delete")}</Button>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      <div style={S.block}>
        <div style={S.header}>
          <h2 style={S.title}>{t("activityTitle")}</h2>
          <div style={S.row}>
            {tokens.length > 1 && (
              <Select value={logBotFilter} onChange={(e) => setLogBotFilter(e.target.value)} style={{ width: 160, height: 34, fontSize: 12.5 }}>
                <option value="all">{t("allBots")}</option>
                {tokens.map((tok) => <option key={tok.id} value={tok.id}>{tok.name}</option>)}
              </Select>
            )}
            <Button variant="secondary" size="sm" onClick={() => void loadLogs(0, false)}>{t("refresh")}</Button>
          </div>
        </div>
        <Card style={{ padding: 0, overflow: "hidden" }}>
          <div style={{ ...S.logRow, backgroundColor: "var(--db-bg-page)" }}>
            <span style={S.overline}>{t("colTime")}</span>
            <span style={S.overline}>{t("colBot")}</span>
            <span style={S.overline}>{t("colAction")}</span>
            <span style={S.overline}>{t("colSummary")}</span>
            <span style={S.overline}>{t("colStatus")}</span>
          </div>
          {logs.length === 0 ? (
            <div style={S.empty}>{logsLoading ? t("loading") : t("emptyLogs")}</div>
          ) : (
            <>
              {logs.map((entry) => {
                const status: "ok" | "denied" | "error" =
                  entry.status === "ok" || entry.status === "denied" || entry.status === "error" ? entry.status : "error";
                return (
                  <div key={entry.id} style={S.logRow}>
                    <span style={{ fontSize: 12, color: "var(--db-text-secondary)" }}>{formatDateTime(entry.created_at)}</span>
                    <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--db-text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{entry.bot_name}</span>
                    <span style={{ fontSize: 12.5, color: "var(--db-text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{formatAction(entry.tool_name)}</span>
                    <span style={{ fontSize: 12.5, color: "var(--db-text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cleanSummary(entry.summary)}</span>
                    <div>
                      {status === "ok" ? (
                        <span style={{ fontSize: 12, color: "var(--db-text-muted)" }}>{t("logStatus.ok")}</span>
                      ) : (
                        <Badge tone={status === "denied" ? "warning" : "danger"}>{t(`logStatus.${status}`)}</Badge>
                      )}
                    </div>
                  </div>
                );
              })}
              {logs.length < logsTotal && (
                <div style={{ padding: "12px 18px", display: "flex", justifyContent: "center" }}>
                  <Button variant="secondary" size="sm" disabled={logsLoading} onClick={() => void loadLogs(logs.length, true)}>{t("loadMore")}</Button>
                </div>
              )}
            </>
          )}
        </Card>
      </div>

      <Modal
        open={showFormModal}
        onClose={() => !formBusy && setShowFormModal(false)}
        title={editingToken ? t("editTitle") : t("createTitle")}
        mobileSheet
        footer={
          <div style={{ display: "flex", alignItems: "center", justifyContent: editingToken ? "space-between" : "flex-end", gap: 8, width: "100%", flexWrap: "wrap" }}>
            {editingToken && (
              <div style={S.row}>
                <Button variant="ghost" size="sm" disabled={formBusy} onClick={() => void toggleActive(editingToken)}>
                  {editingToken.is_active ? t("pause") : t("resume")}
                </Button>
                {!editingToken.is_oauth && (
                  <Button variant="ghost" size="sm" disabled={formBusy} onClick={() => { const tgt = editingToken; setShowFormModal(false); setTokenToRegenerate(tgt); }}>
                    {t("regenerate")}
                  </Button>
                )}
              </div>
            )}
            <div style={S.row}>
              <Button variant="secondary" size="md" disabled={formBusy} onClick={() => setShowFormModal(false)}>{t("cancel")}</Button>
              <Button variant="primary" size="md" type="submit" form="bot-token-form" disabled={formBusy}>{editingToken ? t("save") : t("createSubmit")}</Button>
            </div>
          </div>
        }
      >
        <form id="bot-token-form" style={S.form} onSubmit={(e) => { e.preventDefault(); void submitForm(); }}>
          <div style={editingToken?.is_oauth ? S.block : S.rowTwo}>
            <Field label={t("botName")}>
              <Input type="text" required maxLength={80} value={botName} onChange={(e) => setBotName(e.target.value)} placeholder={t("botNamePlaceholder")} />
            </Field>
            {!editingToken?.is_oauth && (
              <Field label={t("expires")}>
                <Select value={expiryDays} onChange={(e) => setExpiryDays(e.target.value)}>
                  {editingToken && <option value="">{t("keepExpiry")}</option>}
                  <option value="never">{t("never")}</option>
                  <option value="30">30d</option>
                  <option value="90">90d</option>
                  <option value="365">365d</option>
                </Select>
              </Field>
            )}
          </div>
          <BotAccessFields
            permissions={readOnlyOnly ? { ...PRESET_PERMISSIONS.read_only } : permissions}
            onPermissionsChange={(next) =>
              setPermissions(readOnlyOnly ? { ...PRESET_PERMISSIONS.read_only } : next)
            }
            departments={departments}
            allDepartments={allDepartments}
            onAllDepartmentsChange={setAllDepartments}
            selectedDeptIds={selectedDeptIds}
            onToggleDept={toggleDept}
            readOnlyOnly={readOnlyOnly}
            labels={{
              accessLevel: t("accessLevelLabel"),
              presets: {
                read_only: t("presets.read_only"),
                analyst_alerts: t("presets.analyst_alerts"),
                ops_copilot: t("presets.ops_copilot"),
                full_assistant: t("presets.full_assistant"),
              },
              presetDesc: {
                read_only: t("presetDesc.read_only"),
                analyst_alerts: t("presetDesc.analyst_alerts"),
                ops_copilot: t("presetDesc.ops_copilot"),
                full_assistant: t("presetDesc.full_assistant"),
              },
              sendEmail: t("comm.sendEmail"),
              sendChat: t("comm.sendChat"),
              allDepartments: t("departmentScope"),
            }}
          />
        </form>
      </Modal>

      <Modal
        open={Boolean(connectToken) || showGuideModal}
        onClose={() => { setConnectToken(null); setShowGuideModal(false); setPlaintextToken(null); }}
        title={t("connectTitle")}
        subtitle={connectToken?.name}
        footer={
          <div style={{ display: "flex", justifyContent: "flex-end", width: "100%" }}>
            <Button variant="primary" size="md" onClick={() => { setConnectToken(null); setShowGuideModal(false); setPlaintextToken(null); }}>{t("done")}</Button>
          </div>
        }
      >
        <div style={S.form}>
          {plaintextToken && <div style={S.warn}>{t("tokenShownOnce")}</div>}
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span style={S.overline}>{t("endpointLabel")}</span>
            <div style={S.row}>
              <div style={S.codeBox}>{endpointUrl}</div>
              <Button variant="secondary" size="sm" onClick={() => copyText(endpointUrl)}>{t("copy")}</Button>
            </div>
          </div>
          <div style={S.quickBox}>
            <span style={S.label}>{t("oauthGuideTitle")}</span>
            <SegmentedTabs<OAuthClientKey>
              value={guideClient}
              onChange={setGuideClient}
              options={[
                { value: "grok", label: "Grok" },
                { value: "claude", label: "Claude" },
                { value: "chatgpt", label: "ChatGPT" },
                { value: "cursor", label: "Cursor" },
              ]}
            />
            <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingTop: 2 }}>
              {OAUTH_STEPS[guideClient].map((step, idx) => (
                <div key={idx} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ width: 20, height: 20, borderRadius: "var(--db-radius-pill)", backgroundColor: "var(--db-brand-tint)", color: "var(--db-brand)", fontSize: 11, fontWeight: 700, display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                    {idx + 1}
                  </span>
                  <span style={{ fontSize: 13, color: "var(--db-text-primary)" }}>{step}</span>
                </div>
              ))}
            </div>
          </div>
          {connectToken && (
            <details open={Boolean(plaintextToken)} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <summary style={{ cursor: "pointer", fontSize: 12.5, fontWeight: 600, color: "var(--db-text-secondary)" }}>
                {t("manualTokenToggle")}
              </summary>
              <div style={{ display: "flex", flexDirection: "column", gap: 12, paddingTop: 10 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <span style={S.overline}>{t("tokenLabel")}</span>
                  <div style={S.row}>
                    <div style={S.codeBox}>{plaintextToken ?? `${connectToken.token_prefix}••••••••••••`}</div>
                    {plaintextToken && <Button variant="secondary" size="sm" onClick={() => copyText(plaintextToken)}>{t("copy")}</Button>}
                  </div>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={S.header}>
                    <span style={S.overline}>MCP JSON</span>
                    <Button variant="secondary" size="sm" onClick={() => copyText(mcpJsonSnippet)}>{t("copy")}</Button>
                  </div>
                  <pre style={S.codePre}>{mcpJsonSnippet}</pre>
                </div>
              </div>
            </details>
          )}
        </div>
      </Modal>

      <Modal
        open={Boolean(tokenToRegenerate)}
        onClose={() => setTokenToRegenerate(null)}
        title={t("regenerateTitle")}
        subtitle={tokenToRegenerate?.name}
        footer={
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, width: "100%" }}>
            <Button variant="secondary" size="md" onClick={() => setTokenToRegenerate(null)}>{t("cancel")}</Button>
            <Button variant="danger" size="md" onClick={() => void confirmRegenerate()}>{t("regenerate")}</Button>
          </div>
        }
      >
        <div style={S.danger}>{t("regenerateConfirm")}</div>
      </Modal>

      <Modal
        open={Boolean(tokenToDelete)}
        onClose={() => setTokenToDelete(null)}
        title={t("deleteTitle")}
        subtitle={tokenToDelete?.name}
        footer={
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, width: "100%" }}>
            <Button variant="secondary" size="md" onClick={() => setTokenToDelete(null)}>{t("cancel")}</Button>
            <Button variant="danger" size="md" onClick={() => void confirmDelete()}>{t("delete")}</Button>
          </div>
        }
      >
        <div style={S.danger}>{t("deleteConfirm")}</div>
      </Modal>
    </div>
  );
}
