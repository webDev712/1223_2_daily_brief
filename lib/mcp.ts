import crypto from "crypto";
import { NextRequest } from "next/server";
import sql, { pool } from "@/lib/db";
import { getCurrentUser, runAsBot } from "@/lib/auth";
import { escapeHtml, getAppBaseUrl, sendEmail } from "@/lib/mailer";
import type { DBPermissions, User } from "@/lib/types";
import { GET as companyGet, PATCH as companyPatch } from "@/app/api/company/route";
import { GET as departmentsGet, POST as departmentsPost, PATCH as departmentsPatch } from "@/app/api/departments/route";
import { GET as shiftsGet } from "@/app/api/shifts/route";
import { POST as shiftPost, PATCH as shiftPatch } from "@/app/api/shift/route";
import { GET as daysOffGet, POST as daysOffPost, PATCH as daysOffPatch, DELETE as daysOffDelete } from "@/app/api/days-off/route";
import { GET as usersGet } from "@/app/api/users/route";
import { GET as rolesGet } from "@/app/api/roles/route";
import { GET as timeOffGet, POST as timeOffPost } from "@/app/api/time_off/route";
import { GET as reportsGet } from "@/app/api/reports/route";
import { POST as reportPost, PATCH as reportPatch } from "@/app/api/report/route";
import { GET as briefGet, POST as briefPost } from "@/app/api/brief/route";
import { GET as briefHistoryGet } from "@/app/api/brief_history/route";
import { POST as updateBriefPost } from "@/app/api/update_todays_brief/route";
import { PATCH as handoffBriefPatch } from "@/app/api/handoffBrief/route";
import { GET as dailyLogGet, POST as dailyLogPost, DELETE as dailyLogDelete } from "@/app/api/daily_log/route";
import { GET as ppohGet, POST as ppohPost } from "@/app/api/ppohMaster/route";
import { GET as ppohEmployeeGet, PATCH as ppohEmployeePatch } from "@/app/api/ppohMaster/employee/route";
import { GET as ppohBelow90Get, PATCH as ppohBelow90Patch } from "@/app/api/ppohMaster/below90/route";

export type BotPreset = "read_only" | "analyst_alerts" | "ops_copilot" | "full_assistant";

export interface BotPermissions {
  preset: BotPreset;
  send_email: boolean;
  send_chat: boolean;
}

export type ToolCategory = "read" | "write" | "communication" | "system";

export interface BotAuthContext {
  tokenId: string;
  botName: string;
  companyId: string;
  companyName: string;
  timezone: string;
  ownerId: string;
  ownerName: string;
  ownerEmail: string;
  permissions: BotPermissions;
  departmentIds: string[] | null;
}

export interface CompanyOwnerContext {
  id: string;
  name: string;
  email: string;
  company_id: string;
  company_name: string;
  timezone: string;
}

export const MAX_BOT_TOKENS_PER_COMPANY = 5;
export const EMAIL_HOURLY_LIMIT = 50;
export const CHAT_HOURLY_LIMIT = 60;
export const OAUTH_ACCESS_TOKEN_TTL_SECONDS = 3600;
export const OAUTH_AUTH_CODE_TTL_SECONDS = 600;
export const MAX_OAUTH_BODY_BYTES = 16 * 1024;
export const MAX_MCP_BODY_BYTES = 512 * 1024;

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

export const OAUTH_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept",
  "Cache-Control": "no-store",
  Pragma: "no-cache",
};

export const MCP_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS, DELETE",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id",
  "Cache-Control": "no-store",
};

const VALID_PRESETS = new Set<string>(PRESET_LIST);
const TOKEN_PREFIX = "db_mcp_";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PKCE_RE = /^[A-Za-z0-9\-_]{43,128}$/;
const MCP_PROTOCOL_VERSION = "2025-03-26";
const MAX_BATCH_SIZE = 20;

const requestWindows = new Map<string, number[]>();
const authFailWindows = new Map<string, number[]>();
const registerWindows = new Map<string, number[]>();
const tokenWindows = new Map<string, number[]>();
let schemaPromise: Promise<void> | null = null;

function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function parsePreset(v: unknown): BotPreset | null {
  return typeof v === "string" && VALID_PRESETS.has(v) ? (v as BotPreset) : null;
}

export function normalizeBotPermissions(raw: unknown, fallbackPreset?: unknown): BotPermissions {
  const root = asObj(raw);
  const legacyComm = asObj(root.communications);
  const preset = parsePreset(root.preset) ?? parsePreset(fallbackPreset) ?? "read_only";
  return {
    preset,
    send_email: typeof root.send_email === "boolean" ? root.send_email : legacyComm.send_email === true,
    send_chat: typeof root.send_chat === "boolean" ? root.send_chat : legacyComm.send_chat === true,
  };
}

export function checkSlidingWindow(
  store: Map<string, number[]>,
  key: string,
  max: number,
  windowMs = 60_000
): boolean {
  const now = Date.now();
  const cutoff = now - windowMs;
  const active = (store.get(key) ?? []).filter((ts) => ts > cutoff);
  if (active.length >= max) {
    store.set(key, active);
    return false;
  }
  active.push(now);
  store.set(key, active);
  if (store.size > 500) {
    for (const [k, list] of store.entries()) {
      const pruned = list.filter((ts) => ts > cutoff);
      if (!pruned.length) store.delete(k);
      else store.set(k, pruned);
    }
  }
  return true;
}

export function getClientIp(request: Request): string {
  return (
    request.headers.get("x-real-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0] ||
    "unknown"
  ).trim();
}

export function isAuthFailureRateLimited(ip: string): boolean {
  const cutoff = Date.now() - 60_000;
  const active = (authFailWindows.get(ip) ?? []).filter((ts) => ts > cutoff);
  if (active.length) authFailWindows.set(ip, active);
  else authFailWindows.delete(ip);
  return active.length >= 30;
}

export function recordAuthFailure(ip: string): void {
  checkSlidingWindow(authFailWindows, ip, 31, 60_000);
}

export function checkBotRequestRateLimit(tokenId: string): boolean {
  return checkSlidingWindow(requestWindows, tokenId, 120, 60_000);
}

export function checkRegisterRateLimit(ip: string): boolean {
  return checkSlidingWindow(registerWindows, ip, 20, 60_000);
}

export function checkTokenRateLimit(ip: string): boolean {
  return checkSlidingWindow(tokenWindows, ip, 60, 60_000);
}

export function getOAuthIssuer(): string {
  return getAppBaseUrl().replace(/\/+$/, "");
}

export function getMcpResourceUrl(): string {
  return `${getOAuthIssuer()}/mcp`;
}

export function getProtectedResourceMetadata() {
  const issuer = getOAuthIssuer();
  return {
    resource: `${issuer}/mcp`,
    resource_name: "DaytaBrief",
    logo_uri: `${issuer}/landing_logo.svg`,
    authorization_servers: [issuer],
    bearer_methods_supported: ["header"],
    scopes_supported: ["mcp"],
  };
}

export function getAuthorizationServerMetadata() {
  const issuer = getOAuthIssuer();
  return {
    issuer,
    logo_uri: `${issuer}/landing_logo.svg`,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/api/oauth/token`,
    registration_endpoint: `${issuer}/api/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: ["mcp"],
  };
}

export async function ensureMcpSchema(): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS public.mcp_bot_token (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          company_id uuid NOT NULL REFERENCES public.company(id) ON DELETE CASCADE,
          created_by_user_id uuid NOT NULL REFERENCES public.website_user(id) ON DELETE RESTRICT,
          name text NOT NULL,
          preset text NOT NULL DEFAULT 'read_only',
          permissions jsonb NOT NULL DEFAULT '{}'::jsonb,
          department_ids uuid[] NULL,
          token_prefix text NOT NULL,
          token_hash text NOT NULL UNIQUE,
          oauth_client_id text NULL,
          refresh_token_hash text NULL,
          is_active boolean NOT NULL DEFAULT true,
          expires_at timestamptz NULL,
          last_used_at timestamptz NULL,
          request_count integer NOT NULL DEFAULT 0,
          created_at timestamptz NOT NULL DEFAULT NOW(),
          updated_at timestamptz NOT NULL DEFAULT NOW()
        );
      `);
      await pool.query(`ALTER TABLE public.mcp_bot_token ADD COLUMN IF NOT EXISTS oauth_client_id text NULL;`);
      await pool.query(`ALTER TABLE public.mcp_bot_token ADD COLUMN IF NOT EXISTS refresh_token_hash text NULL;`);
      await pool.query(`CREATE INDEX IF NOT EXISTS mcp_bot_token_company_idx ON public.mcp_bot_token (company_id, created_at DESC);`);
      await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS mcp_bot_token_refresh_hash_idx ON public.mcp_bot_token (refresh_token_hash) WHERE refresh_token_hash IS NOT NULL;`);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS public.mcp_bot_audit_log (
          id bigserial PRIMARY KEY,
          company_id uuid NOT NULL REFERENCES public.company(id) ON DELETE CASCADE,
          token_id uuid NULL REFERENCES public.mcp_bot_token(id) ON DELETE SET NULL,
          bot_name text NOT NULL,
          tool_name text NOT NULL,
          category text NOT NULL,
          status text NOT NULL,
          summary text NOT NULL,
          details jsonb NULL,
          created_at timestamptz NOT NULL DEFAULT NOW()
        );
      `);
      await pool.query(`CREATE INDEX IF NOT EXISTS mcp_bot_audit_log_company_created_idx ON public.mcp_bot_audit_log (company_id, created_at DESC);`);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS public.mcp_oauth_client (
          client_id text PRIMARY KEY,
          client_name text NOT NULL,
          redirect_uris jsonb NOT NULL,
          token_endpoint_auth_method text NOT NULL DEFAULT 'none',
          created_at timestamptz NOT NULL DEFAULT NOW()
        );
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS public.mcp_oauth_code (
          code_hash text PRIMARY KEY,
          client_id text NOT NULL REFERENCES public.mcp_oauth_client(client_id) ON DELETE CASCADE,
          company_id uuid NOT NULL REFERENCES public.company(id) ON DELETE CASCADE,
          owner_id uuid NOT NULL REFERENCES public.website_user(id) ON DELETE CASCADE,
          bot_name text NOT NULL,
          preset text NOT NULL,
          permissions jsonb NOT NULL,
          department_ids uuid[] NULL,
          redirect_uri text NOT NULL,
          code_challenge text NOT NULL,
          expires_at timestamptz NOT NULL,
          created_at timestamptz NOT NULL DEFAULT NOW()
        );
      `);
    })().catch((err) => {
      schemaPromise = null;
      throw err;
    });
  }
  return schemaPromise;
}

export function hashSecret(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function generateBotToken() {
  const plaintext = `${TOKEN_PREFIX}${crypto.randomBytes(32).toString("base64url")}`;
  return { plaintext, prefix: plaintext.slice(0, 14), hash: hashSecret(plaintext) };
}

export function generateOAuthClientId(): string {
  return `db_cli_${crypto.randomBytes(16).toString("base64url")}`;
}

export function generateAuthCode() {
  const plaintext = `db_code_${crypto.randomBytes(32).toString("base64url")}`;
  return { plaintext, hash: hashSecret(plaintext) };
}

export function generateRefreshToken() {
  const plaintext = `db_ref_${crypto.randomBytes(32).toString("base64url")}`;
  return { plaintext, hash: hashSecret(plaintext) };
}

export function validateRedirectUri(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.hash || parsed.username || parsed.password) return null;
  if (parsed.protocol === "https:") return trimmed;
  if (
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "[::1]")
  ) {
    return trimmed;
  }
  return null;
}

export function isValidCodeChallenge(value: unknown): value is string {
  return typeof value === "string" && PKCE_RE.test(value);
}

export function verifyPkceS256(verifier: unknown, challenge: string): boolean {
  if (typeof verifier !== "string" || !PKCE_RE.test(verifier) || !PKCE_RE.test(challenge)) return false;
  const computed = crypto.createHash("sha256").update(verifier, "ascii").digest("base64url");
  const a = Buffer.from(computed, "ascii");
  const b = Buffer.from(challenge, "ascii");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function isValidResourceParam(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return true;
  if (typeof value !== "string") return false;
  const normalized = value.trim().replace(/\/+$/, "");
  return normalized === getMcpResourceUrl() || normalized === getOAuthIssuer();
}

export async function readLimitedText(request: Request, maxBytes = MAX_OAUTH_BODY_BYTES): Promise<string | null> {
  const text = await request.text();
  return Buffer.byteLength(text, "utf8") > maxBytes ? null : text;
}

export async function parseOAuthRequestBody(request: Request): Promise<Record<string, string> | null> {
  const contentType = (request.headers.get("content-type") || "").toLowerCase();
  const text = await readLimitedText(request);
  if (text === null) return null;
  const out: Record<string, string> = {};
  if (contentType.includes("application/json")) {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "string") out[k] = v;
        else if (typeof v === "number" || typeof v === "boolean") out[k] = String(v);
      }
    }
    return out;
  }
  for (const [k, v] of new URLSearchParams(text).entries()) out[k] = v;
  return out;
}

export async function resolveDepartmentScope(
  companyId: string,
  rawDeptIds: unknown
): Promise<string[] | null | { error: string }> {
  if (rawDeptIds === null || rawDeptIds === undefined) return null;
  if (!Array.isArray(rawDeptIds)) return { error: "Invalid department_ids" };
  if (rawDeptIds.length === 0) return null;
  if (rawDeptIds.some((v) => !isUuid(v))) return { error: "Invalid department_ids" };
  const unique = [...new Set<string>(rawDeptIds as string[])];
  const rows = await sql(
    `SELECT id FROM department WHERE company_id = $1 AND id = ANY($2::uuid[])`,
    [companyId, unique]
  );
  return rows.length === unique.length ? unique : { error: "Invalid department selection" };
}

export async function requireCompanyOwner(): Promise<
  | { status: 200; owner: CompanyOwnerContext }
  | { status: 401 | 403; error: string }
> {
  const user = await getCurrentUser();
  if (!user) return { status: 401, error: "Unauthorized" };
  const rows = await sql(
    `
      SELECT c.id AS company_id, c.name AS company_name, c.timezone, w.id, w.name, w.email
      FROM company c
      JOIN website_user w ON w.id = c.main_admin_id AND w.company_id = c.id
      WHERE c.id = $1 AND w.id = $2::uuid AND w.archived IS NOT TRUE
      LIMIT 1;
    `,
    [user.company_id, user.id]
  );
  if (!rows.length) return { status: 403, error: "Forbidden" };
  return { status: 200, owner: rows[0] as CompanyOwnerContext };
}

export async function authenticateBotToken(authHeader: string | null): Promise<BotAuthContext | null> {
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const rawToken = match[1].trim();
  if (!rawToken.startsWith(TOKEN_PREFIX) || rawToken.length < 32 || rawToken.length > 256) return null;
  await ensureMcpSchema();
  const tokenHash = hashSecret(rawToken);
  const rows = await sql(
    `
      SELECT
        t.id AS token_id, t.name AS bot_name, t.company_id, t.preset, t.permissions, t.department_ids,
        c.name AS company_name, c.timezone, c.main_admin_id AS owner_id,
        owner.name AS owner_name, owner.email AS owner_email
      FROM mcp_bot_token t
      JOIN company c ON c.id = t.company_id
      JOIN website_user owner ON owner.id = c.main_admin_id AND owner.company_id = c.id
      WHERE t.token_hash = $1
        AND t.is_active IS TRUE
        AND (t.expires_at IS NULL OR t.expires_at > NOW())
        AND owner.archived IS NOT TRUE
      LIMIT 1;
    `,
    [tokenHash]
  );
  if (!rows.length) return null;
  const row = rows[0];
  void pool
    .query("UPDATE mcp_bot_token SET last_used_at = NOW(), request_count = request_count + 1 WHERE id = $1::uuid", [row.token_id])
    .catch(() => {});
  const departmentIds =
    Array.isArray(row.department_ids) && row.department_ids.length > 0
      ? row.department_ids.map((v: unknown) => String(v))
      : null;
  return {
    tokenId: String(row.token_id),
    botName: String(row.bot_name),
    companyId: String(row.company_id),
    companyName: String(row.company_name),
    timezone: String(row.timezone || "UTC"),
    ownerId: String(row.owner_id),
    ownerName: String(row.owner_name),
    ownerEmail: String(row.owner_email),
    permissions: normalizeBotPermissions(row.permissions, row.preset),
    departmentIds,
  };
}

export async function logBotActivity(params: {
  companyId: string;
  tokenId: string | null;
  botName: string;
  toolName: string;
  category: ToolCategory;
  status: "ok" | "denied" | "error";
  summary: string;
  details?: Record<string, unknown> | null;
}): Promise<void> {
  try {
    await ensureMcpSchema();
    await pool.query(
      `
        INSERT INTO mcp_bot_audit_log (company_id, token_id, bot_name, tool_name, category, status, summary, details)
        VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8::jsonb);
      `,
      [
        params.companyId,
        params.tokenId,
        String(params.botName ?? "").slice(0, 100),
        String(params.toolName ?? "").slice(0, 100),
        params.category,
        params.status,
        String(params.summary ?? "").slice(0, 280),
        params.details ? JSON.stringify(params.details) : null,
      ]
    );
  } catch (err) {
    console.error("mcp_bot_audit_log write error", err);
  }
}

async function reserveQuota(
  ctx: BotAuthContext,
  kind: "email" | "chat",
  requestedCount: number,
  summary: string,
  extraDetails?: Record<string, unknown>
): Promise<number> {
  await ensureMcpSchema();
  const isEmail = kind === "email";
  const limit = isEmail ? EMAIL_HOURLY_LIMIT : CHAT_HOURLY_LIMIT;
  const toolName = isEmail ? "send_employee_email" : "send_chat_message";
  const lockKey = isEmail ? 846200 : 846201;
  const scopeCol = isEmail ? "company_id" : "token_id";
  const scopeVal = isEmail ? ctx.companyId : ctx.tokenId;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1::int, hashtext($2::text))", [lockKey, scopeVal]);
    const usedRes = await client.query(
      `
        SELECT COALESCE(SUM(COALESCE((details->>'recipient_count')::int, 1)), 0)::int AS cnt
        FROM mcp_bot_audit_log
        WHERE ${scopeCol} = $1::uuid
          AND tool_name = $2
          AND status IN ('ok', 'reserved')
          AND created_at > NOW() - INTERVAL '1 hour';
      `,
      [scopeVal, toolName]
    );
    const used = Number(usedRes.rows[0]?.cnt ?? 0);
    if (used + requestedCount > limit) {
      throw Object.assign(new Error(`Hourly ${kind} limit exceeded (${used}/${limit})`), { status: 429 });
    }
    const ins = await client.query(
      `
        INSERT INTO mcp_bot_audit_log (company_id, token_id, bot_name, tool_name, category, status, summary, details)
        VALUES ($1::uuid, $2::uuid, $3, $4, 'communication', 'reserved', $5, $6::jsonb)
        RETURNING id;
      `,
      [
        ctx.companyId,
        ctx.tokenId,
        ctx.botName.slice(0, 100),
        toolName,
        summary.slice(0, 280),
        JSON.stringify({ ...(extraDetails ?? {}), recipient_count: requestedCount }),
      ]
    );
    await client.query("COMMIT");
    return Number(ins.rows[0].id);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function finalizeQuota(id: number, status: "ok" | "error", summary: string, details: Record<string, unknown>) {
  await pool
    .query(
      "UPDATE mcp_bot_audit_log SET status = $1, summary = $2, details = $3::jsonb WHERE id = $4",
      [status, summary.slice(0, 280), JSON.stringify(details), id]
    )
    .catch(() => {});
}

function buildBotActor(ctx: BotAuthContext): User {
  const canOps = ctx.permissions.preset === "ops_copilot" || ctx.permissions.preset === "full_assistant";
  const canFull = ctx.permissions.preset === "full_assistant";
  const permissions: DBPermissions = {
    add_users: false,
    add_roles: false,
    archive_give_access_users: false,
    see_brief: true,
    edit_reports: canOps,
    update_brief: canOps,
    handoff_brief: canFull,
    see_dashboard: true,
    see_all_briefs: !ctx.departmentIds,
    see_team_roles: true,
    see_app_settings: true,
    see_reports_page: true,
    edit_app_settings: canFull,
    see_briefs_history: true,
    see_profile_settings: false,
    edit_profile_settings: false,
    see_production_dashboard: !ctx.departmentIds,
    send_messages_to_all: ctx.permissions.send_chat,
    see_other_employees_messages: false,
    see_action_tracker: true,
    edit_action_tracker: canOps,
    add_actions_to_io: canOps,
  };
  return {
    id: ctx.ownerId,
    email: ctx.ownerEmail,
    name: ctx.botName,
    role: "Owner",
    user_role: "Owner",
    lead_letter: "B",
    phone: "",
    archived: false,
    department: null,
    department_id: ctx.departmentIds?.length === 1 ? ctx.departmentIds[0] : null,
    permissions,
    selectedAnotherRole: false,
    selectedAnotherDepartment: false,
    newDepartment: undefined,
    role_id: "",
    company_id: ctx.companyId,
    main_admin_id: ctx.ownerId,
    timezone: ctx.timezone,
  };
}

function buildRequest(method: string, path: string, args: Record<string, unknown>, isQuery: boolean): NextRequest {
  const url = new URL(`${getOAuthIssuer()}${path}`);
  if (isQuery) {
    for (const [k, v] of Object.entries(args)) {
      if (v === undefined || v === null || v === "") continue;
      url.searchParams.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
    }
    return new NextRequest(url.toString(), { method });
  }
  return new NextRequest(url.toString(), {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
}

function sanitizeArgs(toolName: string, ctx: BotAuthContext, args: Record<string, unknown>): Record<string, unknown> {
  if (toolName === "update_company_settings") {
    const out: Record<string, unknown> = {};
    if (typeof args.leads_can_edit_schedule === "boolean") {
      out.leads_can_edit_schedule = args.leads_can_edit_schedule;
    }
    return out;
  }
  if (toolName === "create_report" || toolName === "update_report") {
    if (ctx.departmentIds && args.department_id && !ctx.departmentIds.includes(String(args.department_id))) {
      throw Object.assign(new Error("Department outside token scope"), { status: 403 });
    }
  }
  return args;
}

function sanitizeResponse(toolName: string, data: unknown): unknown {
  if (toolName === "get_company" && Array.isArray(data)) {
    return data.map((row) => {
      const copy = { ...asObj(row) };
      delete copy.stripe_customer_id;
      return copy;
    });
  }
  return data;
}

type ToolEntry = {
  description: string;
  category: ToolCategory;
  check: (p: BotPermissions) => boolean;
  requiresAllDepartments?: boolean;
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  path?: string;
  handler?: (req: NextRequest) => Promise<Response>;
  checkDeptParam?: boolean;
  inputSchema: Record<string, unknown>;
};

const allowAll = () => true;
const allowOps = (p: BotPermissions) => p.preset === "ops_copilot" || p.preset === "full_assistant";
const allowFull = (p: BotPermissions) => p.preset === "full_assistant";

const TOOLS: Record<string, ToolEntry> = {
  get_company: {
    description: "Get company profile and settings.",
    category: "read",
    check: allowAll,
    requiresAllDepartments: true,
    method: "GET",
    path: "/api/company",
    handler: () => companyGet(),
    inputSchema: { type: "object", properties: {} },
  },
  update_company_settings: {
    description: "Update allowed company settings (leads_can_edit_schedule).",
    category: "write",
    check: allowFull,
    requiresAllDepartments: true,
    method: "PATCH",
    path: "/api/company",
    handler: (req) => companyPatch(req),
    inputSchema: {
      type: "object",
      properties: { leads_can_edit_schedule: { type: "boolean" } },
    },
  },
  list_departments: {
    description: "List company departments.",
    category: "read",
    check: allowAll,
    requiresAllDepartments: true,
    method: "GET",
    path: "/api/departments",
    handler: (req) => departmentsGet(req),
    inputSchema: { type: "object", properties: {} },
  },
  create_department: {
    description: "Create a department.",
    category: "write",
    check: allowOps,
    requiresAllDepartments: true,
    method: "POST",
    path: "/api/departments",
    handler: (req) => departmentsPost(req),
    inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
  },
  update_department: {
    description: "Update a department.",
    category: "write",
    check: allowOps,
    requiresAllDepartments: true,
    method: "PATCH",
    path: "/api/departments",
    handler: (req) => departmentsPatch(req),
    inputSchema: { type: "object", properties: { id: { type: "string" }, name: { type: "string" } }, required: ["id"] },
  },
  list_shifts: {
    description: "List shifts.",
    category: "read",
    check: allowAll,
    requiresAllDepartments: true,
    method: "GET",
    path: "/api/shifts",
    handler: (req) => shiftsGet(req),
    inputSchema: { type: "object", properties: {} },
  },
  create_shift: {
    description: "Create a shift.",
    category: "write",
    check: allowOps,
    method: "POST",
    path: "/api/shift",
    handler: (req) => shiftPost(req),
    checkDeptParam: true,
    inputSchema: { type: "object", properties: { name: { type: "string" }, department_id: { type: "string" } }, required: ["name"] },
  },
  update_shift: {
    description: "Update a shift.",
    category: "write",
    check: allowOps,
    requiresAllDepartments: true,
    method: "PATCH",
    path: "/api/shift",
    handler: (req) => shiftPatch(req),
    inputSchema: { type: "object", properties: { id: { type: "integer" }, name: { type: "string" } }, required: ["id"] },
  },
  list_days_off: {
    description: "List company days off.",
    category: "read",
    check: allowAll,
    requiresAllDepartments: true,
    method: "GET",
    path: "/api/days-off",
    handler: () => daysOffGet(),
    inputSchema: { type: "object", properties: {} },
  },
  create_day_off: {
    description: "Create a day off.",
    category: "write",
    check: allowOps,
    requiresAllDepartments: true,
    method: "POST",
    path: "/api/days-off",
    handler: (req) => daysOffPost(req),
    inputSchema: { type: "object", properties: { title: { type: "string" }, date: { type: "string" } } },
  },
  update_day_off: {
    description: "Update a day off.",
    category: "write",
    check: allowOps,
    requiresAllDepartments: true,
    method: "PATCH",
    path: "/api/days-off",
    handler: (req) => daysOffPatch(req),
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  delete_day_off: {
    description: "Delete a day off.",
    category: "write",
    check: allowOps,
    requiresAllDepartments: true,
    method: "DELETE",
    path: "/api/days-off",
    handler: (req) => daysOffDelete(req),
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  list_employees: {
    description: "List company employees (read-only).",
    category: "read",
    check: allowAll,
    requiresAllDepartments: true,
    method: "GET",
    path: "/api/users",
    handler: () => usersGet(),
    inputSchema: { type: "object", properties: {} },
  },
  list_roles: {
    description: "List company roles (read-only).",
    category: "read",
    check: allowAll,
    requiresAllDepartments: true,
    method: "GET",
    path: "/api/roles",
    handler: () => rolesGet(),
    inputSchema: { type: "object", properties: {} },
  },
  list_time_off: {
    description: "List employee time off entries.",
    category: "read",
    check: allowAll,
    requiresAllDepartments: true,
    method: "GET",
    path: "/api/time_off",
    handler: (req) => timeOffGet(req),
    inputSchema: { type: "object", properties: {} },
  },
  manage_time_off: {
    description: "Create or update time off entries.",
    category: "write",
    check: allowFull,
    requiresAllDepartments: true,
    method: "POST",
    path: "/api/time_off",
    handler: (req) => timeOffPost(req),
    inputSchema: { type: "object", properties: {} },
  },
  list_reports: {
    description: "List company reports.",
    category: "read",
    check: allowAll,
    requiresAllDepartments: true,
    method: "GET",
    path: "/api/reports",
    handler: () => reportsGet(),
    inputSchema: { type: "object", properties: {} },
  },
  create_report: {
    description: "Create a report.",
    category: "write",
    check: allowOps,
    method: "POST",
    path: "/api/report",
    handler: (req) => reportPost(req),
    checkDeptParam: true,
    inputSchema: { type: "object", properties: { name: { type: "string" } } },
  },
  update_report: {
    description: "Update a report.",
    category: "write",
    check: allowOps,
    requiresAllDepartments: true,
    method: "PATCH",
    path: "/api/report",
    handler: (req) => reportPatch(req),
    inputSchema: { type: "object", properties: { id: { type: "string" } } },
  },
  list_briefs: {
    description: "Get today's daily briefs.",
    category: "read",
    check: allowAll,
    method: "GET",
    path: "/api/brief",
    handler: (req) => briefGet(req),
    checkDeptParam: true,
    inputSchema: { type: "object", properties: { department_id: { type: "string" } } },
  },
  create_brief: {
    description: "Create today's brief for a department.",
    category: "write",
    check: allowOps,
    method: "POST",
    path: "/api/brief",
    handler: (req) => briefPost(req),
    checkDeptParam: true,
    inputSchema: { type: "object", properties: { department_id: { type: "string" } } },
  },
  list_brief_history: {
    description: "Get daily brief history.",
    category: "read",
    check: allowAll,
    method: "GET",
    path: "/api/brief_history",
    handler: (req) => briefHistoryGet(req),
    checkDeptParam: true,
    inputSchema: { type: "object", properties: { department_id: { type: "string" }, date: { type: "string" } } },
  },
  update_brief: {
    description: "Update today's brief (tasks, findings, reassign, coverage, notes, etc.).",
    category: "write",
    check: allowOps,
    requiresAllDepartments: true,
    method: "POST",
    path: "/api/update_todays_brief",
    handler: (req) => updateBriefPost(req),
    inputSchema: { type: "object", properties: { id: { type: "integer" }, action: { type: "string" } } },
  },
  handoff_brief: {
    description: "Hand off a brief or transfer reports between employees.",
    category: "write",
    check: allowFull,
    requiresAllDepartments: true,
    method: "PATCH",
    path: "/api/handoffBrief",
    handler: (req) => handoffBriefPatch(req),
    inputSchema: { type: "object", properties: {} },
  },
  list_action_tracker: {
    description: "List action tracker items.",
    category: "read",
    check: allowAll,
    requiresAllDepartments: true,
    method: "GET",
    path: "/api/daily_log",
    handler: (req) => dailyLogGet(req),
    inputSchema: { type: "object", properties: {} },
  },
  create_action_tracker_item: {
    description: "Create or update an action tracker item.",
    category: "write",
    check: allowOps,
    requiresAllDepartments: true,
    method: "POST",
    path: "/api/daily_log",
    handler: (req) => dailyLogPost(req),
    inputSchema: { type: "object", properties: {} },
  },
  delete_action_tracker_item: {
    description: "Delete an action tracker item.",
    category: "write",
    check: allowFull,
    requiresAllDepartments: true,
    method: "DELETE",
    path: "/api/daily_log",
    handler: (req) => dailyLogDelete(req),
    inputSchema: { type: "object", properties: { id: { type: "string" } } },
  },
  list_production_ppoh: {
    description: "List production PPOH records.",
    category: "read",
    check: allowAll,
    requiresAllDepartments: true,
    method: "GET",
    path: "/api/ppohMaster",
    handler: (req) => ppohGet(req),
    inputSchema: { type: "object", properties: {} },
  },
  update_production_ppoh: {
    description: "Update production PPOH note/data.",
    category: "write",
    check: allowOps,
    requiresAllDepartments: true,
    method: "POST",
    path: "/api/ppohMaster",
    handler: (req) => ppohPost(req),
    inputSchema: { type: "object", properties: {} },
  },
  list_production_employees: {
    description: "List production employees.",
    category: "read",
    check: allowAll,
    requiresAllDepartments: true,
    method: "GET",
    path: "/api/ppohMaster/employee",
    handler: (req) => ppohEmployeeGet(req),
    inputSchema: { type: "object", properties: {} },
  },
  update_production_target: {
    description: "Update production employee PPOH target.",
    category: "write",
    check: allowFull,
    requiresAllDepartments: true,
    method: "PATCH",
    path: "/api/ppohMaster/employee",
    handler: (req) => ppohEmployeePatch(req),
    inputSchema: { type: "object", properties: {} },
  },
  list_production_below90: {
    description: "List production below 90% records.",
    category: "read",
    check: allowAll,
    requiresAllDepartments: true,
    method: "GET",
    path: "/api/ppohMaster/below90",
    handler: (req) => ppohBelow90Get(req),
    inputSchema: { type: "object", properties: {} },
  },
  review_production_below90: {
    description: "Review a production below 90% record.",
    category: "write",
    check: allowFull,
    requiresAllDepartments: true,
    method: "PATCH",
    path: "/api/ppohMaster/below90",
    handler: (req) => ppohBelow90Patch(req),
    inputSchema: { type: "object", properties: {} },
  },
  send_employee_email: {
    description: "Send email to active employees of this company only (max 50/hour per company).",
    category: "communication",
    check: (p) => p.send_email === true,
    inputSchema: {
      type: "object",
      properties: {
        user_ids: { type: "array", items: { type: "string" } },
        department_id: { type: "string" },
        subject: { type: "string" },
        message: { type: "string" },
      },
      required: ["subject", "message"],
    },
  },
  send_chat_message: {
    description: "Send internal Daily Brief chat message to active company employees.",
    category: "communication",
    check: (p) => p.send_chat === true,
    inputSchema: {
      type: "object",
      properties: {
        user_ids: { type: "array", items: { type: "string" } },
        department_id: { type: "string" },
        message: { type: "string" },
      },
      required: ["message"],
    },
  },
};

function isToolAllowed(ctx: BotAuthContext, name: string): { ok: true; entry: ToolEntry } | { ok: false; reason: string; category: ToolCategory } {
  const entry = TOOLS[name];
  if (!entry) return { ok: false, reason: "Unknown tool", category: "system" };
  if (!entry.check(ctx.permissions)) {
    return { ok: false, reason: `Permission denied for ${name}`, category: entry.category };
  }
  if (ctx.departmentIds && entry.requiresAllDepartments) {
    return { ok: false, reason: `${name} requires all-department access`, category: entry.category };
  }
  return { ok: true, entry };
}

async function resolveRecipients(ctx: BotAuthContext, args: Record<string, unknown>) {
  const userIds = Array.isArray(args.user_ids)
    ? [...new Set(args.user_ids.filter((v): v is string => isUuid(v)))]
    : [];
  let deptId: string | null = null;
  if (args.department_id !== undefined && args.department_id !== null && args.department_id !== "") {
    if (!isUuid(args.department_id)) throw Object.assign(new Error("Invalid department_id"), { status: 400 });
    if (ctx.departmentIds && !ctx.departmentIds.includes(args.department_id)) {
      throw Object.assign(new Error("Department outside token scope"), { status: 403 });
    }
    deptId = args.department_id;
  }
  if (!userIds.length && !deptId) {
    throw Object.assign(new Error("Specify user_ids and/or department_id"), { status: 400 });
  }
  const rows = await sql(
    `
      SELECT id, name, email
      FROM website_user
      WHERE company_id = $1
        AND archived IS NOT TRUE
        AND (($2::uuid[] IS NOT NULL AND id = ANY($2::uuid[])) OR ($3::uuid IS NOT NULL AND department_id = $3::uuid))
        AND ($4::uuid[] IS NULL OR department_id = ANY($4::uuid[]))
      ORDER BY name;
    `,
    [ctx.companyId, userIds.length ? userIds : null, deptId, ctx.departmentIds]
  );
  if (!rows.length) throw Object.assign(new Error("No matching active company employees"), { status: 400 });
  return rows as { id: string; name: string; email: string }[];
}

async function runCommunicationTool(
  ctx: BotAuthContext,
  name: "send_employee_email" | "send_chat_message",
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const message = typeof args.message === "string" ? args.message.trim().slice(0, 10000) : "";
  if (!message) throw Object.assign(new Error("message is required"), { status: 400 });

  if (name === "send_employee_email") {
    const subject = typeof args.subject === "string" ? args.subject.replace(/[\r\n]+/g, " ").trim().slice(0, 160) : "";
    if (!subject) throw Object.assign(new Error("subject is required"), { status: 400 });
    const recipients = (await resolveRecipients(ctx, args)).filter((u) => u.email?.trim());
    if (!recipients.length) throw Object.assign(new Error("No recipients with valid emails"), { status: 400 });
    const logId = await reserveQuota(ctx, "email", recipients.length, `Email "${subject.slice(0, 60)}" to ${recipients.length}`, { subject: subject.slice(0, 120) });
    let delivered = 0;
    const failed: string[] = [];
    const safeBot = escapeHtml(ctx.botName);
    const safeCompany = escapeHtml(ctx.companyName);
    const safeSubject = escapeHtml(subject);
    const safeMessage = escapeHtml(message);
    const safeUrl = escapeHtml(getOAuthIssuer());
    try {
      for (const user of recipients) {
        try {
          await sendEmail({
            to: user.email,
            subject: `Daily Brief | ${subject}`,
            html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px"><p style="color:#64748b;font-size:12px">${safeCompany} · ${safeBot}</p><h2 style="margin:8px 0">${safeSubject}</h2><p style="white-space:pre-wrap;line-height:1.5">${safeMessage}</p><p style="margin-top:20px"><a href="${safeUrl}">Open DaytaBrief</a></p></div>`,
          });
          delivered += 1;
        } catch {
          failed.push(user.name);
        }
      }
      await finalizeQuota(logId, delivered > 0 ? "ok" : "error", `Sent email "${subject.slice(0, 60)}" to ${delivered}`, { recipient_count: delivered, subject: subject.slice(0, 120) });
    } catch (err) {
      await finalizeQuota(logId, "error", "Email delivery failed", { recipient_count: delivered, subject: subject.slice(0, 120) });
      throw err;
    }
    return { sent_count: delivered, failed };
  }

  const recipients = (await resolveRecipients(ctx, args)).filter((r) => r.id !== ctx.ownerId);
  if (!recipients.length) throw Object.assign(new Error("No eligible chat recipients"), { status: 400 });
  const logId = await reserveQuota(ctx, "chat", recipients.length, `Chat to ${recipients.length} employee(s)`);
  try {
    await sql(
      `
        INSERT INTO chat (text, from_user, to_user, timestamp, read, company_id)
        SELECT $1, $2::uuid, id, clock_timestamp(), FALSE, $3
        FROM website_user
        WHERE company_id = $3 AND id = ANY($4::uuid[]) AND archived IS NOT TRUE AND id <> $2::uuid;
      `,
      [`[Bot: ${ctx.botName}] ${message}`, ctx.ownerId, ctx.companyId, recipients.map((r) => r.id)]
    );
    await finalizeQuota(logId, "ok", `Sent chat to ${recipients.length} employee(s)`, { recipient_count: recipients.length });
  } catch (err) {
    await finalizeQuota(logId, "error", "Chat delivery failed", { recipient_count: 0 });
    throw err;
  }
  return { sent_count: recipients.length };
}

async function callTool(ctx: BotAuthContext, name: string, rawArgs: unknown): Promise<{ isError: boolean; text: string }> {
  const check = isToolAllowed(ctx, name);
  if (!check.ok) {
    await logBotActivity({
      companyId: ctx.companyId,
      tokenId: ctx.tokenId,
      botName: ctx.botName,
      toolName: name,
      category: check.category,
      status: "denied",
      summary: check.reason,
    });
    return { isError: true, text: JSON.stringify({ error: check.reason }) };
  }

  const args = asObj(rawArgs);
  if (name === "send_employee_email" || name === "send_chat_message") {
    try {
      const data = await runCommunicationTool(ctx, name, args);
      return { isError: false, text: JSON.stringify(data) };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Tool failed";
      return { isError: true, text: JSON.stringify({ error: msg }) };
    }
  }

  const { entry } = check;
  if (!entry.handler || !entry.method || !entry.path) {
    return { isError: true, text: JSON.stringify({ error: "Tool not configured" }) };
  }

  try {
    if (entry.checkDeptParam && ctx.departmentIds && args.department_id) {
      if (!ctx.departmentIds.includes(String(args.department_id))) {
        throw Object.assign(new Error("Department outside token scope"), { status: 403 });
      }
    }
    const cleanArgs = sanitizeArgs(name, ctx, args);
    const isQuery = entry.method === "GET" || entry.method === "DELETE";
    const req = buildRequest(entry.method, entry.path, cleanArgs, isQuery);
    const botActor = buildBotActor(ctx);
    const res = await runAsBot(botActor, () => entry.handler!(req));
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text };
    }
    if (!res.ok) {
      await logBotActivity({
        companyId: ctx.companyId,
        tokenId: ctx.tokenId,
        botName: ctx.botName,
        toolName: name,
        category: entry.category,
        status: res.status === 403 ? "denied" : "error",
        summary: String(asObj(parsed).error || `HTTP ${res.status}`),
      });
      return { isError: true, text: JSON.stringify(parsed) };
    }
    const safeData = sanitizeResponse(name, parsed);
    await logBotActivity({
      companyId: ctx.companyId,
      tokenId: ctx.tokenId,
      botName: ctx.botName,
      toolName: name,
      category: entry.category,
      status: "ok",
      summary: `${name.replace(/_/g, " ")}`,
    });
    return { isError: false, text: JSON.stringify(safeData) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Tool execution failed";
    const status = (err as { status?: number })?.status;
    await logBotActivity({
      companyId: ctx.companyId,
      tokenId: ctx.tokenId,
      botName: ctx.botName,
      toolName: name,
      category: entry.category,
      status: status === 403 ? "denied" : "error",
      summary: msg,
    });
    return { isError: true, text: JSON.stringify({ error: msg }) };
  }
}

async function handleSingleRpc(ctx: BotAuthContext, raw: unknown): Promise<Record<string, unknown> | null> {
  const msg = asObj(raw);
  const id = msg.id !== undefined ? msg.id : null;
  const method = typeof msg.method === "string" ? msg.method : "";
  const params = asObj(msg.params);

  if (msg.jsonrpc !== "2.0" || !method) {
    return { jsonrpc: "2.0", error: { code: -32600, message: "Invalid JSON-RPC request" }, id };
  }
  if (method.startsWith("notifications/")) return null;
  if (method === "ping") return { jsonrpc: "2.0", result: {}, id };
  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      result: {
        protocolVersion: typeof params.protocolVersion === "string" ? params.protocolVersion : MCP_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: {
          name: "daily-brief-mcp",
          title: "DaytaBrief",
          version: "2.0.0",
          websiteUrl: getOAuthIssuer(),
          icons: [
            {
              src: `${getOAuthIssuer()}/landing_logo.svg`,
              mimeType: "image/svg+xml",
              sizes: ["any"],
            },
          ],
        },
      },
      id,
    };
  }
  if (method === "tools/list") {
    const tools = Object.entries(TOOLS)
      .filter(([toolName]) => isToolAllowed(ctx, toolName).ok)
      .map(([toolName, entry]) => ({
        name: toolName,
        description: entry.description,
        inputSchema: entry.inputSchema,
      }));
    return { jsonrpc: "2.0", result: { tools }, id };
  }
  if (method === "tools/call") {
    const toolName = typeof params.name === "string" ? params.name : "";
    const out = await callTool(ctx, toolName, params.arguments);
    return {
      jsonrpc: "2.0",
      result: {
        content: [{ type: "text", text: out.text }],
        isError: out.isError,
      },
      id,
    };
  }
  return { jsonrpc: "2.0", error: { code: -32601, message: `Method not found: ${method}` }, id };
}

export async function handleMcpRequest(
  ctx: BotAuthContext,
  body: unknown
): Promise<{ status: number; payload: unknown }> {
  if (Array.isArray(body)) {
    if (!body.length || body.length > MAX_BATCH_SIZE) {
      return { status: 400, payload: { jsonrpc: "2.0", error: { code: -32600, message: "Invalid batch" }, id: null } };
    }
    const results = (await Promise.all(body.map((item) => handleSingleRpc(ctx, item)))).filter(Boolean);
    return results.length ? { status: 200, payload: results } : { status: 202, payload: null };
  }
  const single = await handleSingleRpc(ctx, body);
  return single ? { status: 200, payload: single } : { status: 202, payload: null };
}
