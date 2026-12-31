import crypto from "crypto";
import { NextRequest } from "next/server";
import sql, { pool } from "@/lib/db";
import { getCurrentUser, runAsBot } from "@/lib/auth";
import { companyDate, getDeadlineDelayMinutes, maskToWorkingDays } from "@/lib/date";
import {
  getBriefCalendarSummary,
  getBriefPerformanceSummary,
  getBriefs,
  timeOffOccurrences,
} from "@/lib/briefs";
import { escapeHtml, getAppBaseUrl, sendEmail } from "@/lib/mailer";
import {
  buildAttentionAlerts,
  type AttentionSeverity,
  type AttentionType,
} from "@/app/(dashboard)/dashboard/dashboardAttention";
import type {
  CompanyDayOff,
  DBPermissions,
  Department,
  SavedBrief,
  Shift,
  TimeOffPeriod,
  User,
} from "@/lib/types";
import { GET as companyGet, PATCH as companyPatch } from "@/app/api/company/route";
import { GET as departmentsGet, POST as departmentsPost, PATCH as departmentsPatch } from "@/app/api/departments/route";
import { POST as shiftPost, PATCH as shiftPatch } from "@/app/api/shift/route";
import { GET as daysOffGet, POST as daysOffPost, PATCH as daysOffPatch, DELETE as daysOffDelete } from "@/app/api/days-off/route";
import { GET as usersGet } from "@/app/api/users/route";
import { GET as rolesGet } from "@/app/api/roles/route";
import { POST as timeOffPost } from "@/app/api/time_off/route";
import { POST as reportPost, PATCH as reportPatch } from "@/app/api/report/route";
import { POST as briefPost } from "@/app/api/brief/route";
import { POST as updateBriefPost } from "@/app/api/update_todays_brief/route";
import { PATCH as handoffBriefPatch } from "@/app/api/handoffBrief/route";
import { POST as dailyLogPost, DELETE as dailyLogDelete } from "@/app/api/daily_log/route";
import { POST as ppohPost } from "@/app/api/ppohMaster/route";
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

export interface BotManagerContext extends CompanyOwnerContext {
  is_owner: boolean;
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
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
  "Cache-Control": "no-store",
};

export const MCP_SCHEMA_VERSION = "2.3.0";
export const MCP_SESSION_PREFIX = `db_mcp_s_${MCP_SCHEMA_VERSION}_`;

export function createMcpSessionId(): string {
  return `${MCP_SESSION_PREFIX}${crypto.randomBytes(12).toString("hex")}`;
}

export function isStaleMcpSessionId(sessionId: string | null): boolean {
  if (!sessionId) return false;
  return sessionId.startsWith("db_mcp_s_") && !sessionId.startsWith(MCP_SESSION_PREFIX);
}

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

function isIsoDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const parsed = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(parsed) && new Date(parsed).toISOString().slice(0, 10) === v;
}

function parseOptionalDate(v: unknown, field: string): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (!isIsoDate(v)) throw Object.assign(new Error(`Invalid ${field} (expected YYYY-MM-DD)`), { status: 400 });
  return v;
}

function parseOptionalUuid(v: unknown, field: string): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (!isUuid(v)) throw Object.assign(new Error(`Invalid ${field} (expected UUID)`), { status: 400 });
  return v;
}

function parseOptionalPositiveInt(v: unknown, field: string): number | null {
  if (v === undefined || v === null || v === "") return null;
  const num = Number(v);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw Object.assign(new Error(`Invalid ${field}`), { status: 400 });
  }
  return num;
}

function parseOptionalBool(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  if (v === "true") return true;
  if (v === "false") return false;
  return null;
}

function parsePagination(args: Record<string, unknown>, defaultLimit: number, maxLimit: number) {
  const rawLimit = args.limit !== undefined && args.limit !== null && args.limit !== "" ? Number(args.limit) : defaultLimit;
  const rawOffset = args.offset !== undefined && args.offset !== null && args.offset !== "" ? Number(args.offset) : 0;
  if (!Number.isFinite(rawLimit) || rawLimit < 1) {
    throw Object.assign(new Error("Invalid limit"), { status: 400 });
  }
  if (!Number.isFinite(rawOffset) || rawOffset < 0) {
    throw Object.assign(new Error("Invalid offset"), { status: 400 });
  }
  return {
    limit: Math.min(maxLimit, Math.floor(rawLimit)),
    offset: Math.floor(rawOffset),
  };
}

function paginateItems<T>(items: T[], limit: number, offset: number) {
  const slice = items.slice(offset, offset + limit);
  return {
    items: slice,
    total: items.length,
    limit,
    offset,
    has_more: offset + slice.length < items.length,
  };
}

function resolveOptionalDepartmentId(ctx: BotAuthContext, raw: unknown): string | null {
  const deptId = parseOptionalUuid(raw, "department_id");
  if (deptId && ctx.departmentIds && !ctx.departmentIds.includes(deptId)) {
    throw Object.assign(new Error("Department outside token scope"), { status: 403 });
  }
  return deptId;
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
  if (preset === "read_only") {
    return { preset, send_email: false, send_chat: false };
  }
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
  return checkSlidingWindow(requestWindows, tokenId, 240, 60_000);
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

export async function requireBotManager(): Promise<
  | { status: 200; actor: BotManagerContext }
  | { status: 401 | 403; error: string }
> {
  const user = await getCurrentUser();
  if (!user) return { status: 401, error: "Unauthorized" };
  const rows = await sql(
    `
      SELECT
        c.id AS company_id,
        c.name AS company_name,
        c.timezone,
        w.id,
        w.name,
        w.email,
        (c.main_admin_id = w.id) AS is_owner
      FROM company c
      JOIN website_user w ON w.company_id = c.id
      JOIN role r ON r.id = w.role_id AND r.company_id = w.company_id
      WHERE c.id = $1
        AND w.id = $2::uuid
        AND w.archived IS NOT TRUE
        AND (c.main_admin_id = w.id OR LOWER(r.name) = 'manager')
      LIMIT 1;
    `,
    [user.company_id, user.id]
  );
  if (!rows.length) return { status: 403, error: "Forbidden" };
  return {
    status: 200,
    actor: {
      ...(rows[0] as CompanyOwnerContext),
      is_owner: Boolean(rows[0].is_owner),
    },
  };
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
        t.created_by_user_id,
        c.name AS company_name, c.timezone, c.main_admin_id AS owner_id,
        owner.name AS owner_name, owner.email AS owner_email
      FROM mcp_bot_token t
      JOIN company c ON c.id = t.company_id
      JOIN website_user owner ON owner.id = c.main_admin_id AND owner.company_id = c.id
      JOIN website_user creator ON creator.id = t.created_by_user_id AND creator.company_id = c.id
      WHERE t.token_hash = $1
        AND t.is_active IS TRUE
        AND (t.expires_at IS NULL OR t.expires_at > NOW())
        AND owner.archived IS NOT TRUE
        AND creator.archived IS NOT TRUE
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
  const createdByOwner = String(row.created_by_user_id) === String(row.owner_id);
  const permissions = createdByOwner
    ? normalizeBotPermissions(row.permissions, row.preset)
    : { ...PRESET_PERMISSIONS.read_only };
  return {
    tokenId: String(row.token_id),
    botName: String(row.bot_name),
    companyId: String(row.company_id),
    companyName: String(row.company_name),
    timezone: String(row.timezone || "UTC"),
    ownerId: String(row.owner_id),
    ownerName: String(row.owner_name),
    ownerEmail: String(row.owner_email),
    permissions,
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
  customHandler?: (ctx: BotAuthContext, args: Record<string, unknown>) => Promise<unknown>;
  checkDeptParam?: boolean;
  inputSchema: Record<string, unknown>;
};

const ATTENTION_SEVERITIES = new Set<AttentionSeverity>(["critical", "warning", "info"]);
const ATTENTION_TYPES = new Set<AttentionType>([
  "uncovered",
  "not_started",
  "not_closed",
  "unassigned",
  "overdue",
  "handoff",
  "finding",
]);

const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

function formatWorkingDayLabels(mask: number | null | undefined): string[] {
  const flags = maskToWorkingDays(mask);
  return DAY_LABELS.filter((_, idx) => flags[idx]);
}

function formatBriefReportForMcp(
  r: Record<string, unknown>,
  briefDate: string,
  briefFreezed: boolean,
  today: string,
  timezone: string,
  now: Date,
  includeDescriptions: boolean,
  includeIds = false
) {
  const checked = r.checked === true;
  const checkBefore = typeof r.check_before === "string" && r.check_before ? r.check_before : null;
  const timestamp = r.timestamp ? String(r.timestamp) : null;
  const refTime = checked && timestamp ? new Date(timestamp) : now;
  const delayMinutes = checkBefore
    ? getDeadlineDelayMinutes(checkBefore, timezone, Number.isNaN(refTime.getTime()) ? now : refTime, briefDate)
    : 0;
  const isMissed = !checked && (briefFreezed || briefDate < today);
  const isOverdue = !checked && !briefFreezed && briefDate === today && Boolean(checkBefore) && delayMinutes > 0;
  const isLate = checked && Boolean(checkBefore) && Boolean(timestamp) && delayMinutes > 0;
  const status = isMissed
    ? "missed"
    : isOverdue
      ? "overdue"
      : isLate
        ? "late"
        : checked
          ? "completed"
          : "pending";
  const out: Record<string, unknown> = {
    id: r.id,
    name: r.name,
    checked,
    status,
    is_missed: isMissed,
    is_overdue: isOverdue,
    is_late: isLate,
  };
  if (isLate || isOverdue) out.late_by_minutes = delayMinutes;
  if (r.holder_name) out.holder_name = r.holder_name;
  if (r.planned_holder_name && r.planned_holder_name !== r.holder_name) {
    out.planned_holder_name = r.planned_holder_name;
  }
  if (r.completed_by_name && r.completed_by_name !== r.holder_name) {
    out.completed_by_name = r.completed_by_name;
  }
  if (includeIds) {
    if (r.report_id != null) out.report_id = r.report_id;
    if (r.holder_id) out.holder_id = r.holder_id;
    if (r.planned_holder_id) out.planned_holder_id = r.planned_holder_id;
    if (r.completed_by) out.completed_by = r.completed_by;
  }
  if (checkBefore) out.check_before = checkBefore;
  if (timestamp) out.timestamp = timestamp;
  if (typeof r.text === "string" && r.text !== "") out.text = r.text;
  if (r.metric && r.metric !== "No Metric") out.metric = r.metric;
  if (r.metric_range_from != null) out.metric_range_from = r.metric_range_from;
  if (r.metric_range_to != null) out.metric_range_to = r.metric_range_to;
  if (r.day_time) out.day_time = r.day_time;
  if (r.shift_name) out.shift_name = r.shift_name;
  if (r.source) out.source = r.source;
  if (r.transferred_from) out.transferred_from = r.transferred_from;
  if (r.is_time_off_cover === true) out.is_time_off_cover = true;
  if (includeDescriptions) {
    if (r.description) out.description = r.description;
    if (r.external_payload !== undefined && r.external_payload !== null) {
      out.external_payload = r.external_payload;
    }
  }
  return out;
}

function formatBriefForMcp(
  brief: SavedBrief,
  today: string,
  timezone: string,
  now: Date,
  includeDescriptions: boolean
) {
  const rawReports = Array.isArray(brief.reports) ? (brief.reports as unknown as Record<string, unknown>[]) : [];
  const reports = rawReports.map((r) =>
    formatBriefReportForMcp(r, brief.date, Boolean(brief.freezed), today, timezone, now, includeDescriptions, false)
  );
  const rawTasks = Array.isArray(brief.tasks) ? (brief.tasks as unknown as Record<string, unknown>[]) : [];
  const tasks = rawTasks.map((t) => {
    const item: Record<string, unknown> = {
      id: t.id,
      text: t.text,
      checked: t.checked === true,
    };
    if (t.task_type) item.task_type = t.task_type;
    if (t.roll_to_next_brief === true) item.roll_to_next_brief = true;
    if (t.author_name) item.author_name = t.author_name;
    if (t.created_at) item.created_at = t.created_at;
    return item;
  });
  const rawFindings = Array.isArray(brief.findings) ? (brief.findings as unknown as Record<string, unknown>[]) : [];
  const findings = rawFindings.map((f) => {
    const item: Record<string, unknown> = {
      description: f.description ?? "",
      resolved: f.resolved === true,
    };
    if (f.id) item.id = f.id;
    if (f.type) item.type = f.type;
    if (f.category) item.category = f.category;
    if (f.created_at) item.created_at = f.created_at;
    return item;
  });
  const rawDuties = Array.isArray(brief.duties) ? (brief.duties as unknown as Record<string, unknown>[]) : [];
  const duties = rawDuties.map((d) => {
    const item: Record<string, unknown> = { name: d.name };
    if (d.shift) item.shift = d.shift;
    if (d.driving === true) item.driving = true;
    if (d.started_at) item.started_at = d.started_at;
    if (d.ended_at) item.ended_at = d.ended_at;
    if (d.handed_to) item.handed_to = d.handed_to;
    return item;
  });
  const out: Record<string, unknown> = {
    id: brief.id,
    date: brief.date,
    department_id: brief.department_id,
    department_name: brief.department_name,
    freezed: Boolean(brief.freezed),
    duty_count: brief.duty_count ?? duties.length,
    duties,
    findings,
    tasks,
    reports_summary: {
      total: reports.length,
      completed: reports.filter((r) => r.checked === true).length,
      missed: reports.filter((r) => r.is_missed === true).length,
      overdue: reports.filter((r) => r.is_overdue === true).length,
      late: reports.filter((r) => r.is_late === true).length,
    },
    reports,
  };
  if (brief.notes) out.notes = brief.notes;
  if (Array.isArray(brief.handoffs) && brief.handoffs.length > 0) out.handoffs = brief.handoffs;
  if (Array.isArray(brief.covered) && brief.covered.length > 0) out.covered = brief.covered;
  return out;
}

async function handleListShiftsTool(ctx: BotAuthContext, args: Record<string, unknown>) {
  const deptId = resolveOptionalDepartmentId(ctx, args.department_id);
  const { limit, offset } = parsePagination(args, 50, 200);
  const filterParams = [ctx.companyId, deptId, ctx.departmentIds];
  const whereClause = `
    WHERE s.archived <> TRUE
      AND s.company_id = $1
      AND ($2::uuid IS NULL OR s.department_id = $2::uuid OR s.department_id IS NULL)
      AND ($3::uuid[] IS NULL OR s.department_id IS NULL OR s.department_id = ANY($3::uuid[]))
  `;
  const [countRows, rows] = await Promise.all([
    sql(`SELECT COUNT(*)::int AS total FROM shift s ${whereClause}`, filterParams),
    sql(
      `
        SELECT s.id, s.name, s.department_id, d.name AS department_name, s.working_days_mask
        FROM shift s
        LEFT JOIN department d ON d.id = s.department_id AND d.company_id = s.company_id
        ${whereClause}
        ORDER BY d.name ASC NULLS FIRST, s.name ASC, s.id ASC
        LIMIT $4 OFFSET $5
      `,
      [...filterParams, limit, offset]
    ),
  ]);
  const total = Number(countRows[0]?.total ?? 0);
  const shifts = rows.map((row: Record<string, unknown>) => ({
    id: row.id,
    name: row.name,
    department_id: row.department_id ?? null,
    department_name: row.department_name ?? null,
    working_days: formatWorkingDayLabels(row.working_days_mask as number | null | undefined),
  }));
  return {
    shifts,
    total,
    limit,
    offset,
    has_more: offset + shifts.length < total,
  };
}

async function handleListBriefsTool(ctx: BotAuthContext, args: Record<string, unknown>) {
  const deptId = resolveOptionalDepartmentId(ctx, args.department_id);
  const briefId = parseOptionalPositiveInt(args.id, "id");
  const today = companyDate(ctx.timezone);
  const targetDate = parseOptionalDate(args.date, "date") ?? today;
  const includeDescriptions = parseOptionalBool(args.include_descriptions) === true;
  const { limit, offset } = parsePagination(args, 10, 50);
  const rows: SavedBrief[] = await getBriefs(buildBotActor(ctx), {
    id: briefId,
    from: briefId ? null : targetDate,
    to: briefId ? null : targetDate,
    department: deptId,
  });
  const scoped = ctx.departmentIds
    ? rows.filter((b) => ctx.departmentIds!.includes(String(b.department_id)))
    : rows;
  const now = new Date();
  const page = paginateItems(scoped, limit, offset);
  return {
    date: briefId ? (scoped[0]?.date ?? targetDate) : targetDate,
    briefs: page.items.map((b) => formatBriefForMcp(b, today, ctx.timezone, now, includeDescriptions)),
    total: page.total,
    limit: page.limit,
    offset: page.offset,
    has_more: page.has_more,
  };
}

async function handleListBriefHistoryTool(ctx: BotAuthContext, args: Record<string, unknown>) {
  const deptId = resolveOptionalDepartmentId(ctx, args.department_id);
  const singleDate = parseOptionalDate(args.date, "date");
  let dateFrom = parseOptionalDate(args.date_from ?? args.from, "date_from");
  let dateTo = parseOptionalDate(args.date_to ?? args.to, "date_to");
  if (singleDate) {
    if (!dateFrom) dateFrom = singleDate;
    if (!dateTo) dateTo = singleDate;
  }
  if (dateFrom && dateTo && dateFrom > dateTo) {
    throw Object.assign(new Error("date_from must be on or before date_to"), { status: 400 });
  }
  const rawSummary = typeof args.summary === "string" && args.summary.trim() ? args.summary.trim() : "full";
  if (!["full", "calendar", "performance"].includes(rawSummary)) {
    throw Object.assign(new Error("Invalid summary (expected full, calendar, or performance)"), { status: 400 });
  }
  const includeDescriptions = parseOptionalBool(args.include_descriptions) === true;
  const { limit, offset } = parsePagination(args, rawSummary === "full" ? 5 : 50, 100);
  const actor = buildBotActor(ctx);
  const filters = { from: dateFrom, to: dateTo, department: deptId };
  const rows =
    rawSummary === "calendar"
      ? await getBriefCalendarSummary(actor, filters)
      : rawSummary === "performance"
        ? await getBriefPerformanceSummary(actor, filters)
        : await getBriefs(actor, filters);
  const scoped = ctx.departmentIds
    ? rows.filter((b: { department_id?: string | null }) => ctx.departmentIds!.includes(String(b.department_id)))
    : rows;
  const page = paginateItems(scoped, limit, offset);
  const today = companyDate(ctx.timezone);
  const now = new Date();
  const formattedBriefs =
    rawSummary === "full"
      ? (page.items as SavedBrief[]).map((b) => formatBriefForMcp(b, today, ctx.timezone, now, includeDescriptions))
      : page.items;
  return {
    summary: rawSummary,
    date_from: dateFrom,
    date_to: dateTo,
    briefs: formattedBriefs,
    total: page.total,
    limit: page.limit,
    offset: page.offset,
    has_more: page.has_more,
  };
}

async function handleListBriefReportsTool(ctx: BotAuthContext, args: Record<string, unknown>) {
  const deptId = resolveOptionalDepartmentId(ctx, args.department_id);
  const briefId = parseOptionalPositiveInt(args.brief_id, "brief_id");
  const holderId = parseOptionalUuid(args.holder_id, "holder_id");
  const singleDate = parseOptionalDate(args.date, "date");
  let dateFrom = parseOptionalDate(args.date_from ?? args.from, "date_from");
  let dateTo = parseOptionalDate(args.date_to ?? args.to, "date_to");
  if (singleDate) {
    if (!dateFrom) dateFrom = singleDate;
    if (!dateTo) dateTo = singleDate;
  }
  const today = companyDate(ctx.timezone);
  if (!briefId && !dateFrom && !dateTo) {
    dateFrom = today;
    dateTo = today;
  }
  if (dateFrom && dateTo && dateFrom > dateTo) {
    throw Object.assign(new Error("date_from must be on or before date_to"), { status: 400 });
  }
  const checked = parseOptionalBool(args.checked);
  const missedOnly = parseOptionalBool(args.missed_only) === true;
  const lateOnly = parseOptionalBool(args.late_only) === true;
  const includeDescriptions = parseOptionalBool(args.include_descriptions) === true;
  const { limit, offset } = parsePagination(args, 30, 100);
  const rows = await sql(
    `
      SELECT sr.id, sr.report_id, sr.saved_brief_id, sr.name, sr.checked, sr.text,
        sr.metric, sr.metric_range_from, sr.metric_range_to, sr.day_time, sr.shift_name,
        sr.source, sr.check_before, sr.timestamp, sr.holder_id, sr.planned_holder_id,
        sr.completed_by, sr.is_time_off_cover, sr.description,
        b.date::text AS brief_date, b.department_id, b.freezed AS brief_freezed,
        d.name AS department_name,
        hu.name AS holder_name, pu.name AS planned_holder_name, cu.name AS completed_by_name
      FROM saved_report sr
      JOIN saved_brief b ON b.id = sr.saved_brief_id AND b.company_id = sr.company_id
      LEFT JOIN department d ON d.id = b.department_id AND d.company_id = b.company_id
      LEFT JOIN website_user hu ON hu.id = sr.holder_id AND hu.company_id = sr.company_id
      LEFT JOIN website_user pu ON pu.id = sr.planned_holder_id AND pu.company_id = sr.company_id
      LEFT JOIN website_user cu ON cu.id = sr.completed_by AND cu.company_id = sr.company_id
      WHERE sr.company_id = $1
        AND sr.cancelled_at IS NULL
        AND ($2::integer IS NULL OR sr.saved_brief_id = $2)
        AND ($3::date IS NULL OR b.date >= $3::date)
        AND ($4::date IS NULL OR b.date <= $4::date)
        AND ($5::uuid IS NULL OR b.department_id = $5::uuid)
        AND ($6::uuid[] IS NULL OR b.department_id = ANY($6::uuid[]))
        AND ($7::uuid IS NULL OR sr.holder_id = $7::uuid OR sr.planned_holder_id = $7::uuid)
        AND ($8::boolean IS NULL OR COALESCE(sr.checked, false) = $8::boolean)
      ORDER BY b.date DESC, d.name ASC NULLS LAST, sr.id ASC
    `,
    [ctx.companyId, briefId, dateFrom, dateTo, deptId, ctx.departmentIds, holderId, checked]
  );
  const now = new Date();
  let formatted = rows.map((row: Record<string, unknown>) => ({
    brief_id: row.saved_brief_id,
    brief_date: String(row.brief_date),
    department_id: row.department_id,
    department_name: row.department_name ?? null,
    ...formatBriefReportForMcp(
      row,
      String(row.brief_date),
      Boolean(row.brief_freezed),
      today,
      ctx.timezone,
      now,
      includeDescriptions,
      true
    ),
  }));
  if (missedOnly) {
    formatted = formatted.filter((r: Record<string, unknown>) => r.is_missed === true);
  }
  if (lateOnly) {
    formatted = formatted.filter((r: Record<string, unknown>) => r.is_late === true || r.is_overdue === true);
  }
  const page = paginateItems(formatted, limit, offset);
  return {
    date_from: dateFrom,
    date_to: dateTo,
    reports: page.items,
    total: page.total,
    limit: page.limit,
    offset: page.offset,
    has_more: page.has_more,
  };
}

async function handleListReportsTool(ctx: BotAuthContext, args: Record<string, unknown>) {
  const deptId = resolveOptionalDepartmentId(ctx, args.department_id);
  const holderId = parseOptionalUuid(args.holder_id, "holder_id");
  const includeArchived = parseOptionalBool(args.include_archived) === true;
  const archivedFilter = includeArchived ? null : (parseOptionalBool(args.archived) ?? false);
  const includeDescriptions = parseOptionalBool(args.include_descriptions) === true;
  const search = typeof args.search === "string" && args.search.trim() ? args.search.trim() : null;
  const { limit, offset } = parsePagination(args, 15, 30);
  const filterParams = [ctx.companyId, deptId, holderId, archivedFilter, search ? `%${search}%` : null];
  const whereClause = `
    WHERE r.company_id = $1
      AND (
        $2::uuid IS NULL
        OR r.assigned_to->'all'->>'assigned' = 'true'
        OR (
          r.assigned_to->'department'->>'assigned' = 'true'
          AND jsonb_typeof(r.assigned_to->'department'->'list') = 'array'
          AND r.assigned_to->'department'->'list' @> jsonb_build_array($2::uuid::text)
        )
      )
      AND (
        $3::uuid IS NULL
        OR EXISTS (
          SELECT 1 FROM report_schedule rs
          WHERE rs.report_id = r.id AND rs.company_id = r.company_id AND rs.holder_id = $3::uuid
        )
      )
      AND ($4::boolean IS NULL OR COALESCE(r.archived, false) = $4::boolean)
      AND (
        $5::text IS NULL
        OR COALESCE(r.name, '') ILIKE $5
        OR COALESCE(r.source, '') ILIKE $5
        OR COALESCE(r.description, '') ILIKE $5
      )
  `;
  const [countRows, rows] = await Promise.all([
    sql(`SELECT COUNT(*)::int AS total FROM report r ${whereClause}`, filterParams),
    sql(
      `
        SELECT r.id, r.name, r.source, r.metric, r.metric_range_from, r.metric_range_to,
          r.assigned_to, r.archived,
          ${includeDescriptions ? "r.description," : ""}
          COALESCE((
            SELECT json_agg(json_build_object(
              'slot_key', s.slot_key,
              'position', s.position,
              'once_per', s.once_per,
              'weekday_mask', s.weekday_mask,
              'month_day', s.month_day,
              'day_time', s.day_time,
              'shift_id', s.shift_id,
              'holder_id', s.holder_id,
              'check_before', s.check_before
            ) ORDER BY s.position)
            FROM report_schedule s
            WHERE s.report_id = r.id AND s.company_id = r.company_id
          ), '[]'::json) AS schedules
        FROM report r
        ${whereClause}
        ORDER BY r.id
        LIMIT $6 OFFSET $7
      `,
      [...filterParams, limit, offset]
    ),
  ]);
  const total = Number(countRows[0]?.total ?? 0);
  return {
    reports: rows,
    total,
    limit,
    offset,
    has_more: offset + rows.length < total,
  };
}

async function handleListTimeOffTool(ctx: BotAuthContext, args: Record<string, unknown>) {
  const today = companyDate(ctx.timezone);
  const employeeId = parseOptionalUuid(args.employee_id, "employee_id");
  const singleDate = parseOptionalDate(args.date, "date");
  const startDate = parseOptionalDate(args.start_date ?? args.from ?? args.date_from, "start_date") ?? singleDate;
  const endDate = parseOptionalDate(args.end_date ?? args.to ?? args.date_to, "end_date") ?? singleDate;
  if (startDate && endDate && startDate > endDate) {
    throw Object.assign(new Error("start_date must be on or before end_date"), { status: 400 });
  }
  const includePast = parseOptionalBool(args.include_past) === true;
  const includePeriodReports = parseOptionalBool(args.include_period_reports) === true;
  const includeOccurrences = parseOptionalBool(args.include_occurrences) === true;
  const includeUnavailable = parseOptionalBool(args.include_unavailable) === true;
  const { limit, offset } = parsePagination(args, 25, 100);
  const minEndDate = startDate ?? (includePast ? null : today);
  const maxStartDate = endDate ?? null;
  const periodParams = [ctx.companyId, employeeId, minEndDate, maxStartDate];
  const periodWhere = `
    WHERE tp.company_id = $1
      AND ($2::uuid IS NULL OR tp.employee_id = $2::uuid)
      AND ($3::date IS NULL OR tp.end_date >= $3::date)
      AND ($4::date IS NULL OR tp.start_date <= $4::date)
  `;
  const [countRows, periods] = await Promise.all([
    sql(`SELECT COUNT(*)::int AS total FROM time_off_period tp ${periodWhere}`, periodParams),
    includePeriodReports
      ? sql(
          `
            SELECT tp.id, tp.employee_id, u.name AS employee_name, tp.start_date::text, tp.end_date::text,
              COALESCE((
                SELECT json_agg(json_build_object(
                  'report_id', tr.report_id,
                  'name', r.name,
                  'date', tr.coverage_date::text,
                  'department_id', tr.department_id,
                  'replacement_user_id', tr.replacement_user_id,
                  'replacement_name', replacement.name
                ) ORDER BY tr.coverage_date, r.name, tr.slot_key, tr.department_id)
                FROM time_off_report tr
                JOIN report r ON r.id = tr.report_id
                LEFT JOIN website_user replacement ON replacement.id = tr.replacement_user_id
                WHERE tr.period_id = tp.id
                  AND ($3::date IS NULL OR tr.coverage_date >= $3::date)
                  AND ($4::date IS NULL OR tr.coverage_date <= $4::date)
              ), '[]'::json) AS reports
            FROM time_off_period tp
            JOIN website_user u ON u.id = tp.employee_id
            ${periodWhere}
            ORDER BY tp.start_date, u.name, tp.id
            LIMIT $5 OFFSET $6
          `,
          [...periodParams, limit, offset]
        )
      : sql(
          `
            SELECT tp.id, tp.employee_id, u.name AS employee_name, tp.start_date::text, tp.end_date::text,
              (SELECT COUNT(*)::int FROM time_off_report tr WHERE tr.period_id = tp.id
                AND ($3::date IS NULL OR tr.coverage_date >= $3::date)
                AND ($4::date IS NULL OR tr.coverage_date <= $4::date)) AS reports_count,
              (SELECT COUNT(*)::int FROM time_off_report tr WHERE tr.period_id = tp.id
                AND tr.replacement_user_id IS NOT NULL
                AND ($3::date IS NULL OR tr.coverage_date >= $3::date)
                AND ($4::date IS NULL OR tr.coverage_date <= $4::date)) AS covered_count,
              (SELECT COUNT(*)::int FROM time_off_report tr WHERE tr.period_id = tp.id
                AND tr.replacement_user_id IS NULL
                AND ($3::date IS NULL OR tr.coverage_date >= $3::date)
                AND ($4::date IS NULL OR tr.coverage_date <= $4::date)) AS uncovered_count
            FROM time_off_period tp
            JOIN website_user u ON u.id = tp.employee_id
            ${periodWhere}
            ORDER BY tp.start_date, u.name, tp.id
            LIMIT $5 OFFSET $6
          `,
          [...periodParams, limit, offset]
        ),
  ]);
  const total = Number(countRows[0]?.total ?? 0);
  const result: Record<string, unknown> = {
    today,
    periods,
    total,
    limit,
    offset,
    has_more: offset + periods.length < total,
  };
  if (includeOccurrences || includeUnavailable) {
    const occStart = startDate && startDate >= today ? startDate : today;
    const occEnd = endDate && endDate >= occStart ? endDate : occStart;
    if (includeOccurrences) {
      const occLimit = Math.min(200, Math.max(1, Number(args.occurrences_limit) || 50));
      const occOffset = Math.max(0, Number(args.occurrences_offset) || 0);
      const occRows = await sql(
        `SELECT o.* FROM (${timeOffOccurrences}) o ORDER BY o.date, o.department_name, o.name, o.slot_key`,
        [ctx.companyId, employeeId, occStart, occEnd]
      );
      const occPage = paginateItems(occRows, occLimit, occOffset);
      result.occurrences = occPage.items;
      result.occurrences_total = occPage.total;
      result.occurrences_has_more = occPage.has_more;
    }
    if (includeUnavailable) {
      result.unavailable = await sql(
        `
          SELECT DISTINCT tp.employee_id, day.date::date::text AS date
          FROM time_off_period tp
          CROSS JOIN LATERAL generate_series(
            GREATEST(tp.start_date, $2::date)::timestamp,
            LEAST(tp.end_date, $3::date)::timestamp,
            interval '1 day'
          ) day(date)
          WHERE tp.company_id = $1 AND tp.start_date <= $3::date AND tp.end_date >= $2::date
          ORDER BY date, tp.employee_id
        `,
        [ctx.companyId, occStart, occEnd]
      );
    }
  }
  return result;
}

async function handleListProductionPpohTool(ctx: BotAuthContext, args: Record<string, unknown>) {
  const singleDate = parseOptionalDate(args.date, "date");
  const fromDate = parseOptionalDate(args.from_date ?? args.date_from ?? args.from, "from_date") ?? singleDate;
  const toDate = parseOptionalDate(args.to_date ?? args.date_to ?? args.to, "to_date") ?? singleDate;
  if (fromDate && toDate && fromDate > toDate) {
    throw Object.assign(new Error("from_date must be on or before to_date"), { status: 400 });
  }
  const employee =
    args.employee !== undefined && args.employee !== null && args.employee !== ""
      ? String(args.employee).trim()
      : null;
  const department =
    typeof args.department === "string" && args.department.trim() ? args.department.trim() : null;
  const onlyWithNotes = parseOptionalBool(args.only_with_notes) === true;
  const rawLimit = args.limit ?? args.page_size;
  const limit = rawLimit !== undefined && rawLimit !== null && rawLimit !== ""
    ? Math.min(100, Math.max(1, Math.floor(Number(rawLimit))))
    : 30;
  if (!Number.isFinite(limit) || limit < 1) {
    throw Object.assign(new Error("Invalid limit"), { status: 400 });
  }
  let offset = 0;
  if (args.offset !== undefined && args.offset !== null && args.offset !== "") {
    offset = Math.max(0, Math.floor(Number(args.offset)));
  } else if (args.page !== undefined && args.page !== null && args.page !== "") {
    const page = Math.max(1, Math.floor(Number(args.page)));
    offset = (page - 1) * limit;
  }
  if (!Number.isFinite(offset) || offset < 0) {
    throw Object.assign(new Error("Invalid offset"), { status: 400 });
  }
  const [countRows, rows] = await Promise.all([
    sql`
      SELECT COUNT(*)::int AS total
      FROM ppoh_master p
      WHERE p.company_id = ${ctx.companyId}
        AND p.date >= COALESCE(${fromDate}::date, '1970-01-01'::date)
        AND p.date <= COALESCE(${toDate}::date, '2999-12-31'::date)
        AND (${employee}::text IS NULL OR p.external_id::text = ${employee})
        AND (${department}::text IS NULL OR p.department = ${department})
        AND (NOT ${onlyWithNotes}::boolean OR (p.notes IS NOT NULL AND p.notes <> ''))
    `,
    sql`
      SELECT p.id, p.external_id, p.date::text AS date,
        COALESCE(e.name, p.employee_name) AS employee_name, p.department,
        p.pieces, p.value, p.hours, p.ppoh, p.target_ppoh, p.delta_ppoh, p.efficiency,
        p.notes, p.below_excused
      FROM ppoh_master p
      LEFT JOIN smrt_employee e ON e.company_id = p.company_id AND e.external_id = p.external_id
      WHERE p.company_id = ${ctx.companyId}
        AND p.date >= COALESCE(${fromDate}::date, '1970-01-01'::date)
        AND p.date <= COALESCE(${toDate}::date, '2999-12-31'::date)
        AND (${employee}::text IS NULL OR p.external_id::text = ${employee})
        AND (${department}::text IS NULL OR p.department = ${department})
        AND (NOT ${onlyWithNotes}::boolean OR (p.notes IS NOT NULL AND p.notes <> ''))
      ORDER BY p.date DESC, p.department ASC, employee_name ASC
      LIMIT ${limit}
      OFFSET ${offset}
    `,
  ]);
  const total = Number(countRows[0]?.total ?? 0);
  return {
    from_date: fromDate,
    to_date: toDate,
    rows,
    total,
    limit,
    offset,
    has_more: offset + rows.length < total,
  };
}

async function handleListProductionEmployeesTool(ctx: BotAuthContext, args: Record<string, unknown>) {
  const recordId = parseOptionalUuid(args.id, "id");
  if (recordId) {
    const query: Record<string, unknown> = { id: recordId };
    if (args.view === "day") query.view = "day";
    const req = buildRequest("GET", "/api/ppohMaster/employee", query, true);
    const res = await runAsBot(buildBotActor(ctx), () => ppohEmployeeGet(req));
    const text = await res.text();
    const parsed = JSON.parse(text);
    if (!res.ok) {
      throw Object.assign(new Error(String(asObj(parsed).error || `HTTP ${res.status}`)), { status: res.status });
    }
    return parsed;
  }
  const activeOnly = parseOptionalBool(args.active_only) ?? true;
  const search = typeof args.search === "string" && args.search.trim() ? args.search.trim() : null;
  const { limit, offset } = parsePagination(args, 50, 200);
  const filterParams = [ctx.companyId, activeOnly, search ? `%${search}%` : null];
  const whereClause = `
    WHERE company_id = $1
      AND ($2::boolean IS FALSE OR active IS TRUE)
      AND ($3::text IS NULL OR COALESCE(name, '') ILIKE $3)
  `;
  const [countRows, rows] = await Promise.all([
    sql(`SELECT COUNT(*)::int AS total FROM smrt_employee ${whereClause}`, filterParams),
    sql(
      `
        SELECT external_id, name, active, ppoh_targets
        FROM smrt_employee
        ${whereClause}
        ORDER BY name ASC NULLS LAST, external_id ASC
        LIMIT $4 OFFSET $5
      `,
      [...filterParams, limit, offset]
    ),
  ]);
  const total = Number(countRows[0]?.total ?? 0);
  return {
    employees: rows,
    total,
    limit,
    offset,
    has_more: offset + rows.length < total,
  };
}

async function handleListProductionBelow90Tool(ctx: BotAuthContext, args: Record<string, unknown>) {
  const { limit, offset } = parsePagination(args, 30, 100);
  const singleDate = parseOptionalDate(args.date, "date");
  const rawFromVal = args.from ?? args.date_from ?? args.from_date ?? singleDate;
  const rawToVal = args.to ?? args.date_to ?? args.to_date ?? singleDate;
  const hasFrom = rawFromVal !== undefined && rawFromVal !== null && rawFromVal !== "";
  const hasTo = rawToVal !== undefined && rawToVal !== null && rawToVal !== "";
  const hasMonths = args.months !== undefined && args.months !== null && args.months !== "";
  const employee =
    args.employee !== undefined && args.employee !== null && args.employee !== ""
      ? Number(args.employee)
      : null;
  if (employee !== null && (!Number.isInteger(employee) || employee < -2147483648 || employee > 2147483647)) {
    throw Object.assign(new Error("Invalid employee (expected integer external_id)"), { status: 400 });
  }
  if (hasFrom && hasTo && !hasMonths) {
    const from = parseOptionalDate(rawFromVal, "from")!;
    const through = parseOptionalDate(rawToVal, "to")!;
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: ctx.timezone }).format(new Date());
    if (from > through || through > today) {
      throw Object.assign(new Error("Invalid period (from must be <= to <= today)"), { status: 400 });
    }
    const rows =
      employee !== null
        ? await sql`
            SELECT p.id, p.date::text, p.department, p.ppoh, p.target_ppoh, p.efficiency, p.notes, p.below_excused
            FROM ppoh_master p
            WHERE p.company_id = ${ctx.companyId} AND p.date >= ${from}::date AND p.date <= ${through}::date
              AND p.target_ppoh > 0 AND p.efficiency < 90
              AND p.external_id = ${employee}
            ORDER BY p.date DESC, p.department, p.id
          `
        : await sql`
            WITH operations AS (
              SELECT p.external_id, COALESCE(e.name, MAX(p.employee_name)) AS employee_name, p.department,
                COUNT(DISTINCT p.date)::integer AS cases,
                COUNT(DISTINCT p.date) FILTER (WHERE p.below_excused IS TRUE)::integer AS excused,
                COUNT(DISTINCT p.date) FILTER (WHERE p.below_excused IS FALSE)::integer AS unexcused
              FROM ppoh_master p
              LEFT JOIN smrt_employee e ON e.company_id = p.company_id AND e.external_id = p.external_id
              WHERE p.company_id = ${ctx.companyId} AND p.date >= ${from}::date AND p.date <= ${through}::date
                AND p.target_ppoh > 0 AND p.efficiency < 90
              GROUP BY p.external_id, e.name, p.department
            )
            SELECT external_id, MAX(employee_name) AS employee_name,
              SUM(cases)::integer AS cases, SUM(excused)::integer AS excused, SUM(unexcused)::integer AS unexcused,
              json_agg(json_build_object('department', department, 'cases', cases, 'excused', excused, 'unexcused', unexcused)
                ORDER BY department) AS operations
            FROM operations GROUP BY external_id
            ORDER BY cases DESC, employee_name, external_id
          `;
    const page = paginateItems(rows, limit, offset);
    return {
      from,
      through,
      rows: page.items,
      total: page.total,
      limit: page.limit,
      offset: page.offset,
      has_more: page.has_more,
    };
  }
  const queryArgs: Record<string, unknown> = {};
  if (hasFrom) queryArgs.from = rawFromVal;
  if (hasTo) queryArgs.to = rawToVal;
  if (hasMonths) queryArgs.months = args.months;
  if (!hasFrom && !hasTo && !hasMonths) queryArgs.months = 3;
  if (employee !== null) queryArgs.employee = employee;
  const req = buildRequest("GET", "/api/ppohMaster/below90", queryArgs, true);
  const res = await runAsBot(buildBotActor(ctx), () => ppohBelow90Get(req));
  const text = await res.text();
  const parsed = asObj(JSON.parse(text));
  if (!res.ok) {
    throw Object.assign(new Error(String(parsed.error || `HTTP ${res.status}`)), { status: res.status });
  }
  const rows = Array.isArray(parsed.rows) ? parsed.rows : [];
  const page = paginateItems(rows, limit, offset);
  return {
    from: parsed.from,
    through: parsed.through,
    rows: page.items,
    total: page.total,
    limit: page.limit,
    offset: page.offset,
    has_more: page.has_more,
  };
}

async function handleListBriefTasksTool(ctx: BotAuthContext, args: Record<string, unknown>) {
  const deptId = resolveOptionalDepartmentId(ctx, args.department_id);
  const briefId = parseOptionalPositiveInt(args.brief_id, "brief_id");
  const singleDate = parseOptionalDate(args.date, "date");
  let dateFrom = parseOptionalDate(args.date_from, "date_from");
  let dateTo = parseOptionalDate(args.date_to, "date_to");
  if (singleDate) {
    if (!dateFrom) dateFrom = singleDate;
    if (!dateTo) dateTo = singleDate;
  }
  const allDates = parseOptionalBool(args.all_dates) === true;
  if (!briefId && !dateFrom && !dateTo && !allDates) {
    const today = companyDate(ctx.timezone);
    dateFrom = today;
    dateTo = today;
  }
  if (dateFrom && dateTo && dateFrom > dateTo) {
    throw Object.assign(new Error("date_from must be on or before date_to"), { status: 400 });
  }
  const checked = parseOptionalBool(args.checked);
  const rollToNext = parseOptionalBool(args.roll_to_next_brief);
  const taskType = typeof args.task_type === "string" && args.task_type.trim() ? args.task_type.trim() : null;
  const { limit, offset } = parsePagination(args, 50, 200);
  const filterParams = [
    ctx.companyId,
    briefId,
    dateFrom,
    dateTo,
    deptId,
    ctx.departmentIds,
    checked,
    taskType,
    rollToNext,
  ];
  const whereClause = `
    WHERE st.company_id = $1
      AND ($2::integer IS NULL OR st.saved_brief_id = $2)
      AND ($3::date IS NULL OR b.date >= $3::date)
      AND ($4::date IS NULL OR b.date <= $4::date)
      AND ($5::uuid IS NULL OR b.department_id = $5::uuid)
      AND ($6::uuid[] IS NULL OR b.department_id = ANY($6::uuid[]))
      AND ($7::boolean IS NULL OR COALESCE(st.checked, false) = $7::boolean)
      AND ($8::text IS NULL OR LOWER(COALESCE(st.task_type, '')) = LOWER($8::text))
      AND ($9::boolean IS NULL OR COALESCE(st.roll_to_next_brief, false) = $9::boolean)
  `;
  const [countRows, rows] = await Promise.all([
    sql(
      `
        SELECT COUNT(*)::int AS total
        FROM saved_task st
        JOIN saved_brief b ON b.id = st.saved_brief_id AND b.company_id = st.company_id
        ${whereClause}
      `,
      filterParams
    ),
    sql(
      `
        SELECT st.id, st.text, st.checked, st.task_type, st.roll_to_next_brief,
          st.saved_brief_id, st.user_id, st.assigned_to_user_id, st.created_at,
          author.name AS author_name, assignee.name AS assigned_to_name,
          b.date::text AS brief_date, b.department_id, d.name AS department_name,
          b.freezed AS brief_submitted
        FROM saved_task st
        JOIN saved_brief b ON b.id = st.saved_brief_id AND b.company_id = st.company_id
        LEFT JOIN department d ON d.id = b.department_id AND d.company_id = b.company_id
        LEFT JOIN website_user author ON author.id = st.user_id AND author.company_id = st.company_id
        LEFT JOIN website_user assignee ON assignee.id = st.assigned_to_user_id AND assignee.company_id = st.company_id
        ${whereClause}
        ORDER BY b.date DESC, d.name ASC NULLS LAST, st.id ASC
        LIMIT $10 OFFSET $11
      `,
      [...filterParams, limit, offset]
    ),
  ]);
  const total = Number(countRows[0]?.total ?? 0);
  return {
    date_from: dateFrom,
    date_to: dateTo,
    tasks: rows,
    total,
    limit,
    offset,
    has_more: offset + rows.length < total,
  };
}

function endOfWorkdayInTimezone(dateStr: string, timezone: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  const targetUtc = Date.UTC(y, m - 1, d + 1, 2, 59, 0);
  let guess = targetUtc;
  for (let i = 0; i < 2; i++) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(guess));
    const get = (t: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === t)?.value);
    const localAsUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), 0);
    guess += targetUtc - localAsUtc;
  }
  return new Date(guess);
}

async function handleListActionTrackerTool(ctx: BotAuthContext, args: Record<string, unknown>) {
  const singleDate = parseOptionalDate(args.date, "date");
  const fromDate = parseOptionalDate(args.fromDate ?? args.from ?? args.date_from, "fromDate") ?? singleDate;
  const toDate = parseOptionalDate(args.toDate ?? args.to ?? args.date_to, "toDate") ?? singleDate;
  if (fromDate && toDate && fromDate > toDate) {
    throw Object.assign(new Error("fromDate must be on or before toDate"), { status: 400 });
  }
  const employee = parseOptionalUuid(args.employee ?? args.employee_id, "employee");
  const department = resolveOptionalDepartmentId(ctx, args.department ?? args.department_id);
  const status = typeof args.status === "string" && args.status.trim() ? args.status.trim() : null;
  const severity = typeof args.severity === "string" && args.severity.trim() ? args.severity.trim() : null;
  const category = typeof args.category === "string" && args.category.trim() ? args.category.trim() : null;
  const includeActions = parseOptionalBool(args.include_actions) === true;
  const rawLimit = args.limit ?? args.pageSize;
  const limit = rawLimit !== undefined && rawLimit !== null && rawLimit !== ""
    ? Math.min(30, Math.max(1, Math.floor(Number(rawLimit))))
    : 15;
  if (!Number.isFinite(limit) || limit < 1) {
    throw Object.assign(new Error("Invalid limit"), { status: 400 });
  }
  let offset = 0;
  if (args.offset !== undefined && args.offset !== null && args.offset !== "") {
    offset = Math.max(0, Math.floor(Number(args.offset)));
  } else if (args.page !== undefined && args.page !== null && args.page !== "") {
    const page = Math.max(1, Math.floor(Number(args.page)));
    offset = (page - 1) * limit;
  }
  if (!Number.isFinite(offset) || offset < 0) {
    throw Object.assign(new Error("Invalid offset"), { status: 400 });
  }
  const filterParams = [
    ctx.companyId,
    fromDate,
    toDate,
    employee,
    department,
    status,
    severity,
    category,
    ctx.departmentIds,
  ];
  const whereClause = `
    WHERE dl.company_id = $1
      AND u.company_id = $1
      AND d.id = dl.department_id
      AND u.id = dl.user_id
      AND ($2::date IS NULL OR dl.date >= $2::date)
      AND ($3::date IS NULL OR dl.date < ($3::date + INTERVAL '1 day'))
      AND ($4::uuid IS NULL OR dl.user_id = $4::uuid OR dl.assigned_to_user_id = $4::uuid)
      AND ($5::uuid IS NULL OR dl.department_id = $5::uuid)
      AND ($6::text IS NULL OR LOWER(dl.status) = LOWER($6::text))
      AND ($7::text IS NULL OR dl.severity = $7::text)
      AND ($8::text IS NULL OR dl.category = $8::text)
      AND ($9::uuid[] IS NULL OR dl.department_id = ANY($9::uuid[]))
  `;
  const [countRows, rows] = await Promise.all([
    sql(
      `
        SELECT COUNT(*)::int AS total
        FROM daily_log dl
        JOIN department d ON d.id = dl.department_id
        JOIN website_user u ON u.id = dl.user_id
        ${whereClause}
      `,
      filterParams
    ),
    sql(
      `
        SELECT dl.id, dl.date::text AS date, dl.department_id, d.name AS department_name,
          dl.user_id, u.name AS author_name, dl.assigned_to_user_id, au.name AS assigned_to_name,
          dl.shift, dl.category, dl.severity, dl.text, dl.status, dl.date_resolved,
          dl.saved_brief_id, dl.finding_id, dl.actions,
          COALESCE(sb.date::text, dl.date::date::text) AS brief_date
        FROM daily_log dl
        JOIN department d ON d.id = dl.department_id
        JOIN website_user u ON u.id = dl.user_id
        LEFT JOIN website_user au ON au.id = dl.assigned_to_user_id AND au.company_id = dl.company_id
        LEFT JOIN saved_brief sb ON sb.id = dl.saved_brief_id AND sb.company_id = dl.company_id
        ${whereClause}
        ORDER BY CASE dl.status
            WHEN 'Unset' THEN 1
            WHEN 'In progress' THEN 2
            WHEN 'Resolved' THEN 3
            ELSE 4
          END, dl.date::date DESC, CASE dl.severity
            WHEN 'High' THEN 1
            WHEN 'Med' THEN 2
            WHEN 'Low' THEN 3
            ELSE 4
          END, dl.ctid DESC
        LIMIT $10 OFFSET $11
      `,
      [...filterParams, limit, offset]
    ),
  ]);
  const total = Number(countRows[0]?.total ?? 0);
  const items = rows.map((row: Record<string, unknown>) => {
    const rawActions = Array.isArray(row.actions) ? (row.actions as Record<string, unknown>[]) : [];
    const out: Record<string, unknown> = {
      id: row.id,
      date: row.brief_date ?? row.date,
      department_id: row.department_id,
      department_name: row.department_name,
      author_name: row.author_name,
      status: row.status,
      severity: row.severity,
      category: row.category,
      text: row.text,
      actions_count: rawActions.length,
    };
    if (row.assigned_to_name) out.assigned_to_name = row.assigned_to_name;
    if (row.assigned_to_user_id) out.assigned_to_user_id = row.assigned_to_user_id;
    if (row.shift) out.shift = row.shift;
    if (row.date_resolved) out.date_resolved = row.date_resolved;
    if (row.saved_brief_id != null) out.saved_brief_id = row.saved_brief_id;
    if (includeActions && rawActions.length > 0) {
      out.actions = rawActions.map((a) => ({
        date: a.date ?? null,
        author: a.author ?? a.user_name ?? null,
        text: typeof a.text === "string" ? a.text.slice(0, 500) : "",
      }));
    }
    return out;
  });
  return {
    from_date: fromDate,
    to_date: toDate,
    rows: items,
    total,
    limit,
    offset,
    has_more: offset + items.length < total,
  };
}

async function handleListRequiresAttentionTool(ctx: BotAuthContext, args: Record<string, unknown>) {
  const deptId = resolveOptionalDepartmentId(ctx, args.department_id);
  const rawSeverity = typeof args.severity === "string" && args.severity.trim() ? args.severity.trim() : null;
  if (rawSeverity && !ATTENTION_SEVERITIES.has(rawSeverity as AttentionSeverity)) {
    throw Object.assign(new Error("Invalid severity (expected critical, warning, or info)"), { status: 400 });
  }
  const rawType = typeof args.type === "string" && args.type.trim() ? args.type.trim() : null;
  if (rawType && !ATTENTION_TYPES.has(rawType as AttentionType)) {
    throw Object.assign(new Error("Invalid alert type"), { status: 400 });
  }
  const { limit, offset } = parsePagination(args, 50, 200);
  const today = companyDate(ctx.timezone);
  const targetDate = parseOptionalDate(args.date, "date") ?? today;
  if (targetDate > today) {
    throw Object.assign(new Error("date cannot be in the future"), { status: 400 });
  }
  const isHistorical = targetDate < today;
  const evalNow = isHistorical ? endOfWorkdayInTimezone(targetDate, ctx.timezone) : new Date();
  const [briefsRaw, deptRows, userRows, shiftRows, dayOffRows, periodRows] = await Promise.all([
    getBriefs(buildBotActor(ctx), { from: targetDate, to: targetDate, department: deptId }),
    sql(
      `
        SELECT id, name, is_main, company_id, working_days_mask
        FROM department
        WHERE company_id = $1
          AND is_main IS TRUE
          AND ($2::uuid IS NULL OR id = $2::uuid)
          AND ($3::uuid[] IS NULL OR id = ANY($3::uuid[]))
        ORDER BY name
      `,
      [ctx.companyId, deptId, ctx.departmentIds]
    ),
    sql(
      `
        SELECT w.id, w.email, w.name, w.lead_letter, w.archived, w.phone,
          d.name AS department, d.id AS department_id,
          r.permissions, r.name AS user_role, r.id AS role_id
        FROM website_user w
        JOIN role r ON r.id = w.role_id AND r.company_id = w.company_id
        LEFT JOIN department d ON d.id = w.department_id AND d.company_id = w.company_id
        WHERE w.company_id = $1 AND w.archived IS NOT TRUE
      `,
      [ctx.companyId]
    ),
    sql(
      `
        SELECT id, name, archived, company_id, department_id, working_days_mask
        FROM shift
        WHERE archived <> TRUE AND company_id = $1
      `,
      [ctx.companyId]
    ),
    sql(
      `
        SELECT id, date::text AS date, name, repeats, scope, department_ids, shift_ids
        FROM company_day_off
        WHERE company_id = $1
        ORDER BY date, created_at
      `,
      [ctx.companyId]
    ),
    sql(
      `
        SELECT tp.id, tp.employee_id, u.name AS employee_name, tp.start_date::text, tp.end_date::text,
          COALESCE((
            SELECT json_agg(json_build_object(
              'report_id', tr.report_id,
              'name', r.name,
              'date', tr.coverage_date::text,
              'slot_key', tr.slot_key,
              'department_id', tr.department_id,
              'replacement_user_id', tr.replacement_user_id,
              'replacement_name', replacement.name
            ) ORDER BY tr.coverage_date, r.name, tr.slot_key, tr.department_id)
            FROM time_off_report tr
            JOIN report r ON r.id = tr.report_id
            LEFT JOIN website_user replacement ON replacement.id = tr.replacement_user_id
            WHERE tr.period_id = tp.id
          ), '[]'::json) AS reports
        FROM time_off_period tp
        JOIN website_user u ON u.id = tp.employee_id
        WHERE tp.company_id = $1 AND tp.start_date <= $2::date AND tp.end_date >= $2::date
        ORDER BY tp.start_date, u.name, tp.id
      `,
      [ctx.companyId, targetDate]
    ),
  ]);
  const users = userRows as User[];
  const departments: Department[] = deptRows.map((d: Record<string, unknown>) => ({
    ...(d as unknown as Department),
    working_days: maskToWorkingDays(d.working_days_mask as number | null | undefined),
    users: users.filter((u) => u.department_id === d.id),
  }));
  const shifts: Shift[] = shiftRows.map((s: Record<string, unknown>) => ({
    ...(s as unknown as Shift),
    working_days: maskToWorkingDays(s.working_days_mask as number | null | undefined),
  }));
  const daysOff: CompanyDayOff[] = dayOffRows.map((row: Record<string, unknown>) => ({
    id: String(row.id),
    date: String(row.date).slice(0, 10),
    name: String(row.name),
    repeats: row.repeats as CompanyDayOff["repeats"],
    scope: row.scope as CompanyDayOff["scope"],
    departmentIds: Array.isArray(row.department_ids) ? row.department_ids.map(String) : [],
    shiftIds: Array.isArray(row.shift_ids) ? row.shift_ids.map(String) : [],
  }));
  const scopedBriefs: SavedBrief[] = ctx.departmentIds
    ? (briefsRaw as SavedBrief[]).filter((b) => ctx.departmentIds!.includes(String(b.department_id)))
    : (briefsRaw as SavedBrief[]);
  const alerts = buildAttentionAlerts(
    scopedBriefs,
    departments,
    periodRows as TimeOffPeriod[],
    shifts,
    daysOff,
    targetDate,
    ctx.timezone,
    evalNow
  );
  const filtered = alerts.filter(
    (a) => (!rawSeverity || a.severity === rawSeverity) && (!rawType || a.type === rawType)
  );
  const counts = {
    total: filtered.length,
    critical: filtered.filter((a) => a.severity === "critical").length,
    warning: filtered.filter((a) => a.severity === "warning").length,
    info: filtered.filter((a) => a.severity === "info").length,
  };
  const serialized = filtered.map((a) => ({
    id: a.id,
    type: a.type,
    severity: a.severity,
    date: a.date,
    brief_id: a.briefId,
    department_id: a.department.id,
    department_name: a.department.name,
    owner: a.owner ? { id: a.owner.id, name: a.owner.name, role: a.owner.user_role } : null,
    reports_count: a.reports.length,
    reports: a.reports.map((r) => ({
      id: r.id,
      report_id: r.report_id,
      name: r.name,
      holder_id: r.holder_id ?? null,
      holder_name: r.holder_name ?? null,
      check_before: r.check_before ?? null,
    })),
    finding: a.finding
      ? {
          id: a.finding.id ?? null,
          type: a.finding.type,
          description: a.finding.description,
          category: a.finding.category ?? null,
          resolved: Boolean(a.finding.resolved),
        }
      : null,
    period: a.period
      ? {
          id: a.period.id,
          employee_id: a.period.employee_id,
          employee_name: a.period.employee_name,
          start_date: a.period.start_date,
          end_date: a.period.end_date,
        }
      : null,
    from_name: a.fromName ?? null,
    to_name: a.toName ?? null,
    requested_at: a.requestedAt ?? null,
  }));
  const page = paginateItems(serialized, limit, offset);
  return {
    date: targetDate,
    is_historical: isHistorical,
    counts,
    alerts: page.items,
    total: page.total,
    limit: page.limit,
    offset: page.offset,
    has_more: page.has_more,
  };
}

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
    description: "List shift templates with optional department filter and pagination.",
    category: "read",
    check: allowAll,
    customHandler: handleListShiftsTool,
    checkDeptParam: true,
    inputSchema: {
      type: "object",
      properties: {
        department_id: { type: "string", description: "Optional department UUID filter." },
        limit: { type: "integer", description: "Max shifts to return (1-200, default 50)." },
        offset: { type: "integer", description: "Pagination offset (default 0)." },
      },
    },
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
    handler: (req) => usersGet(req),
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
    description: "List employee time off periods with optional date/employee filters and pagination. Compact by default; set include_period_reports=true for per-report coverage rows.",
    category: "read",
    check: allowAll,
    requiresAllDepartments: true,
    customHandler: handleListTimeOffTool,
    inputSchema: {
      type: "object",
      properties: {
        employee_id: { type: "string", description: "Optional employee UUID filter." },
        date: { type: "string", description: "Optional single date (YYYY-MM-DD) to find time off active on that day." },
        start_date: { type: "string", description: "Filter periods ending on or after this date (YYYY-MM-DD)." },
        end_date: { type: "string", description: "Filter periods starting on or before this date (YYYY-MM-DD)." },
        include_past: { type: "boolean", description: "Include past time off periods (default false)." },
        include_period_reports: { type: "boolean", description: "Embed per-day covered/uncovered report rows in each period (default false — returns counts instead to avoid truncation)." },
        include_occurrences: { type: "boolean", description: "Include scheduled report occurrences in the date range (default false)." },
        include_unavailable: { type: "boolean", description: "Include per-day unavailable employees in the date range (default false)." },
        limit: { type: "integer", description: "Max periods to return (1-100, default 25)." },
        offset: { type: "integer", description: "Pagination offset (default 0)." },
      },
    },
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
    description: "List company report definitions with optional filters and pagination.",
    category: "read",
    check: allowAll,
    requiresAllDepartments: true,
    customHandler: handleListReportsTool,
    inputSchema: {
      type: "object",
      properties: {
        department_id: { type: "string", description: "Filter report definitions assigned to this department UUID." },
        holder_id: { type: "string", description: "Filter report definitions scheduled for this employee UUID." },
        archived: { type: "boolean", description: "Filter by archived status (default false — active reports only)." },
        include_archived: { type: "boolean", description: "Set true to include both active and archived reports." },
        include_descriptions: { type: "boolean", description: "Include long report description text (default false)." },
        search: { type: "string", description: "Case-insensitive search across name, source, and description." },
        limit: { type: "integer", description: "Max reports to return (1-30, default 15)." },
        offset: { type: "integer", description: "Pagination offset (default 0)." },
      },
    },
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
    description: "Get today's daily briefs (or briefs for a specific date or ID) with explicit late/missed flags, department filter, and pagination.",
    category: "read",
    check: allowAll,
    customHandler: handleListBriefsTool,
    checkDeptParam: true,
    inputSchema: {
      type: "object",
      properties: {
        department_id: { type: "string", description: "Optional department UUID filter." },
        date: { type: "string", description: "Optional date (YYYY-MM-DD). Defaults to today in company timezone." },
        id: { type: "integer", description: "Optional specific saved_brief ID." },
        include_descriptions: { type: "boolean", description: "Include verbose report descriptions/payloads (default false)." },
        limit: { type: "integer", description: "Max briefs to return (1-50, default 10)." },
        offset: { type: "integer", description: "Pagination offset (default 0)." },
      },
    },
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
    description: "Get daily brief history filtered by date or date range and department, with explicit late/missed flags and pagination.",
    category: "read",
    check: allowAll,
    customHandler: handleListBriefHistoryTool,
    checkDeptParam: true,
    inputSchema: {
      type: "object",
      properties: {
        department_id: { type: "string", description: "Optional department UUID filter." },
        date: { type: "string", description: "Optional single date (YYYY-MM-DD)." },
        date_from: { type: "string", description: "Optional start date (YYYY-MM-DD)." },
        date_to: { type: "string", description: "Optional end date (YYYY-MM-DD)." },
        summary: { type: "string", enum: ["full", "calendar", "performance"], description: "Detail level (default 'full')." },
        include_descriptions: { type: "boolean", description: "Include verbose report descriptions/payloads in full mode (default false)." },
        limit: { type: "integer", description: "Max briefs to return (1-100, default 5 for full, 50 for summaries)." },
        offset: { type: "integer", description: "Pagination offset (default 0)." },
      },
    },
  },
  list_brief_reports: {
    description: "List individual Daily Brief report items with owners, deadlines, timestamps, explicit is_missed/is_late/is_overdue flags, filters, and pagination.",
    category: "read",
    check: allowAll,
    customHandler: handleListBriefReportsTool,
    checkDeptParam: true,
    inputSchema: {
      type: "object",
      properties: {
        department_id: { type: "string", description: "Optional department UUID filter." },
        brief_id: { type: "integer", description: "Optional saved_brief ID." },
        date: { type: "string", description: "Optional single brief date (YYYY-MM-DD). Defaults to today if no date range or brief_id is given." },
        date_from: { type: "string", description: "Optional start brief date (YYYY-MM-DD)." },
        date_to: { type: "string", description: "Optional end brief date (YYYY-MM-DD)." },
        holder_id: { type: "string", description: "Optional employee UUID filter (matches holder or planned holder)." },
        checked: { type: "boolean", description: "Optional completion status filter." },
        missed_only: { type: "boolean", description: "Return only missed reports (uncompleted on submitted/past briefs)." },
        late_only: { type: "boolean", description: "Return only late or overdue reports." },
        include_descriptions: { type: "boolean", description: "Include report description text (default false)." },
        limit: { type: "integer", description: "Max report rows to return (1-100, default 30)." },
        offset: { type: "integer", description: "Pagination offset (default 0)." },
      },
    },
  },
  list_brief_tasks: {
    description: "List Daily Brief tasks across briefs with date, department, completion status, and pagination filters.",
    category: "read",
    check: allowAll,
    customHandler: handleListBriefTasksTool,
    checkDeptParam: true,
    inputSchema: {
      type: "object",
      properties: {
        department_id: { type: "string", description: "Optional department UUID filter." },
        date: { type: "string", description: "Optional single brief date (YYYY-MM-DD). Defaults to today unless date_from/date_to/brief_id/all_dates is set." },
        date_from: { type: "string", description: "Optional start brief date (YYYY-MM-DD)." },
        date_to: { type: "string", description: "Optional end brief date (YYYY-MM-DD)." },
        all_dates: { type: "boolean", description: "Set true to query tasks across all dates without defaulting to today." },
        brief_id: { type: "integer", description: "Optional saved_brief ID." },
        checked: { type: "boolean", description: "Optional completion filter (true = done, false = open)." },
        task_type: { type: "string", description: "Optional task type filter." },
        roll_to_next_brief: { type: "boolean", description: "Optional rollover filter." },
        limit: { type: "integer", description: "Max tasks to return (1-200, default 50)." },
        offset: { type: "integer", description: "Pagination offset (default 0)." },
      },
    },
  },
  list_requires_attention: {
    description: "Get Requires Attention dashboard banners/alerts for today or a past date (end-of-day evaluation), with severity, type, department filters and pagination.",
    category: "read",
    check: allowAll,
    customHandler: handleListRequiresAttentionTool,
    checkDeptParam: true,
    inputSchema: {
      type: "object",
      properties: {
        date: { type: "string", description: "Optional date (YYYY-MM-DD). Defaults to today; past dates evaluate end-of-day alert state." },
        department_id: { type: "string", description: "Optional department UUID filter." },
        severity: { type: "string", enum: ["critical", "warning", "info"], description: "Optional severity filter." },
        type: {
          type: "string",
          enum: ["uncovered", "not_started", "not_closed", "unassigned", "overdue", "handoff", "finding"],
          description: "Optional alert type filter.",
        },
        limit: { type: "integer", description: "Max alerts to return (1-200, default 50)." },
        offset: { type: "integer", description: "Pagination offset (default 0)." },
      },
    },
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
    description: "List compact action tracker items with date, status, department, employee, severity, category filters and pagination.",
    category: "read",
    check: allowAll,
    customHandler: handleListActionTrackerTool,
    checkDeptParam: true,
    inputSchema: {
      type: "object",
      properties: {
        date: { type: "string", description: "Optional single date (YYYY-MM-DD)." },
        fromDate: { type: "string", description: "Optional start date (YYYY-MM-DD)." },
        toDate: { type: "string", description: "Optional end date (YYYY-MM-DD)." },
        status: { type: "string", description: "Optional status filter (Unset, In progress, Resolved)." },
        employee: { type: "string", description: "Optional employee UUID filter." },
        department: { type: "string", description: "Optional department UUID filter." },
        severity: { type: "string", description: "Optional severity filter (High, Med, Low)." },
        category: { type: "string", description: "Optional category filter." },
        include_actions: { type: "boolean", description: "Include action history comments on each item (default false)." },
        limit: { type: "integer", description: "Max items to return (1-30, default 15)." },
        offset: { type: "integer", description: "Pagination offset (default 0)." },
        page: { type: "integer", description: "Alternative 1-based page number." },
        pageSize: { type: "integer", description: "Alias for limit (max 30)." },
      },
    },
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
    description: "List production PPOH records with date, employee, department filters and pagination.",
    category: "read",
    check: allowAll,
    requiresAllDepartments: true,
    customHandler: handleListProductionPpohTool,
    inputSchema: {
      type: "object",
      properties: {
        date: { type: "string", description: "Optional single date (YYYY-MM-DD)." },
        from_date: { type: "string", description: "Optional start date (YYYY-MM-DD)." },
        to_date: { type: "string", description: "Optional end date (YYYY-MM-DD)." },
        employee: { type: "string", description: "Optional employee external_id filter." },
        department: { type: "string", description: "Optional production operation/department name." },
        only_with_notes: { type: "boolean", description: "Return only records that have notes." },
        limit: { type: "integer", description: "Max rows to return (1-100, default 30)." },
        offset: { type: "integer", description: "Pagination offset (default 0)." },
        page: { type: "integer", description: "Alternative 1-based page number." },
        page_size: { type: "integer", description: "Alias for limit." },
      },
    },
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
    description: "List production (SMRT) employees with pagination, or pass a ppoh_master record UUID in id to get detailed performance for that record.",
    category: "read",
    check: allowAll,
    requiresAllDepartments: true,
    customHandler: handleListProductionEmployeesTool,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Optional ppoh_master record UUID (from list_production_ppoh or list_production_below90) for detailed performance and 7-day history." },
        view: { type: "string", enum: ["operation", "day"], description: "When id is provided, set 'day' for whole-day performance." },
        active_only: { type: "boolean", description: "When listing employees (without id), include active employees only (default true)." },
        search: { type: "string", description: "When listing employees (without id), case-insensitive employee name filter." },
        limit: { type: "integer", description: "Max employees to return when listing (1-200, default 50)." },
        offset: { type: "integer", description: "Pagination offset when listing (default 0)." },
      },
    },
  },
  get_production_record_detail: {
    description: "Get detailed SMRT performance and 7-day PPOH history for a specific ppoh_master record UUID.",
    category: "read",
    check: allowAll,
    requiresAllDepartments: true,
    method: "GET",
    path: "/api/ppohMaster/employee",
    handler: (req) => ppohEmployeeGet(req),
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "UUID of a ppoh_master record (from list_production_ppoh or list_production_below90)." },
        view: { type: "string", enum: ["operation", "day"], description: "Set 'day' for whole-day performance across operations." },
      },
      required: ["id"],
    },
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
    description: "List production below-90% efficiency summary or per-employee daily records for a date or period (defaults to last 3 months).",
    category: "read",
    check: allowAll,
    requiresAllDepartments: true,
    customHandler: handleListProductionBelow90Tool,
    inputSchema: {
      type: "object",
      properties: {
        date: { type: "string", description: "Optional single date (YYYY-MM-DD)." },
        months: { type: "integer", enum: [3, 6, 12], description: "Rolling period in months (3, 6, or 12). Defaults to 3 if neither date, months, from, nor to is provided." },
        from: { type: "string", description: "Start date (YYYY-MM-DD). Use alone for a 6-month window forward, or with to for a custom date range." },
        to: { type: "string", description: "End date (YYYY-MM-DD). Use alone for a 6-month window backward, or with from for a custom date range." },
        employee: { type: "integer", description: "Optional employee external_id (integer) to list individual below-90% records." },
        limit: { type: "integer", description: "Max rows to return (1-100, default 30)." },
        offset: { type: "integer", description: "Pagination offset (default 0)." },
      },
    },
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
  if (entry.customHandler) {
    try {
      const data = await entry.customHandler(ctx, args);
      const safeData = sanitizeResponse(name, data);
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
          version: MCP_SCHEMA_VERSION,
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
