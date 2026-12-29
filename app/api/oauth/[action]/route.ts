import { NextResponse } from "next/server";
import sql, { pool } from "@/lib/db";
import {
  MAX_BOT_TOKENS_PER_COMPANY,
  OAUTH_ACCESS_TOKEN_TTL_SECONDS,
  OAUTH_AUTH_CODE_TTL_SECONDS,
  OAUTH_CORS_HEADERS,
  PRESET_PERMISSIONS,
  checkRegisterRateLimit,
  checkTokenRateLimit,
  ensureMcpSchema,
  generateAuthCode,
  generateBotToken,
  generateOAuthClientId,
  generateRefreshToken,
  getClientIp,
  getMcpResourceUrl,
  getOAuthIssuer,
  hashSecret,
  isValidCodeChallenge,
  isValidResourceParam,
  logBotActivity,
  normalizeBotPermissions,
  parseOAuthRequestBody,
  readLimitedText,
  requireBotManager,
  resolveDepartmentScope,
  validateRedirectUri,
  verifyPkceS256,
} from "@/lib/mcp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_EXPIRY_DAYS = new Set([30, 90, 365]);
const NO_STORE = { "Cache-Control": "private, no-store" };

function oauthError(error: string, description: string, status = 400) {
  return NextResponse.json({ error, error_description: description }, { status, headers: OAUTH_CORS_HEADERS });
}

async function loadValidatedClient(params: {
  clientId: string;
  redirectUri: string;
  responseType: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  resource?: string | null;
}) {
  if (!params.clientId || params.clientId.length > 100) return { ok: false as const, error: "Invalid client_id" };
  if (params.responseType !== "code") return { ok: false as const, error: "Unsupported response_type" };
  if (params.codeChallengeMethod !== "S256" || !isValidCodeChallenge(params.codeChallenge)) {
    return { ok: false as const, error: "Valid S256 code_challenge is required" };
  }
  if (!isValidResourceParam(params.resource)) return { ok: false as const, error: "Invalid resource" };
  await ensureMcpSchema();
  const rows = await sql(
    `SELECT client_id, client_name, redirect_uris FROM mcp_oauth_client WHERE client_id = $1 LIMIT 1;`,
    [params.clientId]
  );
  if (!rows.length) return { ok: false as const, error: "Unknown client_id" };
  const allowed: string[] = Array.isArray(rows[0].redirect_uris) ? rows[0].redirect_uris.map(String) : [];
  if (!allowed.includes(params.redirectUri)) return { ok: false as const, error: "redirect_uri mismatch" };
  return {
    ok: true as const,
    clientId: String(rows[0].client_id),
    clientName: String(rows[0].client_name),
    redirectUri: params.redirectUri,
  };
}

function checkSameOrigin(request: Request): boolean {
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = request.headers.get("origin");
  if (origin && origin.replace(/\/+$/, "") !== getOAuthIssuer()) return false;
  return true;
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: OAUTH_CORS_HEADERS });
}

export async function GET(
  request: Request,
  context: { params: Promise<{ action: string }> }
) {
  try {
    const { action } = await context.params;
    const sp = new URL(request.url).searchParams;

    if (action === "authorize") {
      const clientCheck = await loadValidatedClient({
        clientId: sp.get("client_id") ?? "",
        redirectUri: sp.get("redirect_uri") ?? "",
        responseType: sp.get("response_type") ?? "",
        codeChallenge: sp.get("code_challenge") ?? "",
        codeChallengeMethod: sp.get("code_challenge_method") ?? "",
        resource: sp.get("resource"),
      });
      if (!clientCheck.ok) return NextResponse.json({ error: clientCheck.error }, { status: 400, headers: NO_STORE });
      const auth = await requireBotManager();
      if (auth.status !== 200) {
        return NextResponse.json(
          { status: auth.status === 401 ? "unauthenticated" : "forbidden", client_name: clientCheck.clientName },
          { headers: NO_STORE }
        );
      }
      const [departments, countRows] = await Promise.all([
        sql(`SELECT id, name FROM department WHERE company_id = $1 ORDER BY name;`, [auth.actor.company_id]),
        sql(`SELECT COUNT(*)::int AS cnt FROM mcp_bot_token WHERE company_id = $1;`, [auth.actor.company_id]),
      ]);
      return NextResponse.json(
        {
          status: "ok",
          client_name: clientCheck.clientName,
          company_name: auth.actor.company_name,
          departments,
          bot_count: Number(countRows[0]?.cnt ?? 0),
          max_tokens: MAX_BOT_TOKENS_PER_COMPANY,
          is_owner: auth.actor.is_owner,
          read_only_only: !auth.actor.is_owner,
          actor_name: auth.actor.name,
        },
        { headers: NO_STORE }
      );
    }

    if (action === "bots") {
      const auth = await requireBotManager();
      if (auth.status !== 200) return NextResponse.json({ error: auth.error }, { status: auth.status });
      await ensureMcpSchema();
      const rows = await sql(
        `
          SELECT id, name, preset, permissions, department_ids, token_prefix, is_active,
                 expires_at, (oauth_client_id IS NOT NULL) AS is_oauth, last_used_at, created_at
          FROM mcp_bot_token
          WHERE company_id = $1
            AND ($2::boolean IS TRUE OR created_by_user_id = $3::uuid)
          ORDER BY created_at DESC;
        `,
        [auth.actor.company_id, auth.actor.is_owner, auth.actor.id]
      );
      return NextResponse.json(
        {
          tokens: rows,
          endpoint_url: getMcpResourceUrl(),
          max_tokens: MAX_BOT_TOKENS_PER_COMPANY,
          is_owner: auth.actor.is_owner,
          read_only_only: !auth.actor.is_owner,
          actor_name: auth.actor.name,
        },
        { headers: NO_STORE }
      );
    }

    if (action === "logs") {
      const auth = await requireBotManager();
      if (auth.status !== 200) return NextResponse.json({ error: auth.error }, { status: auth.status });
      await ensureMcpSchema();
      const tokenIdParam = sp.get("token_id");
      const tokenId = tokenIdParam && UUID_RE.test(tokenIdParam) ? tokenIdParam : null;
      const limit = Math.max(1, Math.min(100, Number(sp.get("limit")) || 30));
      const offset = Math.max(0, Number(sp.get("offset")) || 0);
      const [rows, countRows] = await Promise.all([
        sql(
          `
            SELECT l.id, l.token_id, l.bot_name, l.tool_name, l.status, l.summary, l.created_at
            FROM mcp_bot_audit_log l
            LEFT JOIN mcp_bot_token t ON t.id = l.token_id
            WHERE l.company_id = $1
              AND l.status IN ('ok', 'denied', 'error')
              AND ($2::uuid IS NULL OR l.token_id = $2::uuid)
              AND ($3::boolean IS TRUE OR t.created_by_user_id = $4::uuid)
            ORDER BY l.created_at DESC, l.id DESC
            LIMIT $5 OFFSET $6;
          `,
          [auth.actor.company_id, tokenId, auth.actor.is_owner, auth.actor.id, limit, offset]
        ),
        sql(
          `
            SELECT COUNT(*)::int AS total
            FROM mcp_bot_audit_log l
            LEFT JOIN mcp_bot_token t ON t.id = l.token_id
            WHERE l.company_id = $1
              AND l.status IN ('ok', 'denied', 'error')
              AND ($2::uuid IS NULL OR l.token_id = $2::uuid)
              AND ($3::boolean IS TRUE OR t.created_by_user_id = $4::uuid);
          `,
          [auth.actor.company_id, tokenId, auth.actor.is_owner, auth.actor.id]
        ),
      ]);
      return NextResponse.json({ logs: rows, total: Number(countRows[0]?.total ?? 0) }, { headers: NO_STORE });
    }

    return NextResponse.json({ error: "Not found" }, { status: 404 });
  } catch (err) {
    console.error("OAuth GET error", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ action: string }> }
) {
  try {
    const { action } = await context.params;

    if (action === "register") {
      if (!checkRegisterRateLimit(getClientIp(request))) {
        return NextResponse.json({ error: "too_many_requests" }, { status: 429, headers: { ...OAUTH_CORS_HEADERS, "Retry-After": "60" } });
      }
      const rawText = await readLimitedText(request);
      if (rawText === null) return oauthError("invalid_client_metadata", "Payload too large", 413);
      let body: Record<string, unknown>;
      try {
        body = JSON.parse(rawText);
      } catch {
        return oauthError("invalid_client_metadata", "Invalid JSON");
      }
      const rawUris = body?.redirect_uris;
      if (!Array.isArray(rawUris) || !rawUris.length || rawUris.length > 10) {
        return oauthError("invalid_redirect_uri", "Provide 1 to 10 redirect_uris");
      }
      const redirectUris: string[] = [];
      for (const raw of rawUris) {
        const valid = validateRedirectUri(raw);
        if (!valid) return oauthError("invalid_redirect_uri", "Invalid redirect_uri");
        if (!redirectUris.includes(valid)) redirectUris.push(valid);
      }
      const clientName = (typeof body.client_name === "string" ? body.client_name.trim() : "").slice(0, 80) || "AI Assistant";
      const clientId = generateOAuthClientId();
      await ensureMcpSchema();
      await sql(
        `DELETE FROM mcp_oauth_client c WHERE c.created_at < NOW() - INTERVAL '90 days' AND NOT EXISTS (SELECT 1 FROM mcp_bot_token t WHERE t.oauth_client_id = c.client_id) AND NOT EXISTS (SELECT 1 FROM mcp_oauth_code o WHERE o.client_id = c.client_id);`
      ).catch(() => {});
      await sql(
        `INSERT INTO mcp_oauth_client (client_id, client_name, redirect_uris, token_endpoint_auth_method) VALUES ($1, $2, $3::jsonb, 'none');`,
        [clientId, clientName, JSON.stringify(redirectUris)]
      );
      return NextResponse.json(
        {
          client_id: clientId,
          client_name: clientName,
          redirect_uris: redirectUris,
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
        },
        { status: 201, headers: OAUTH_CORS_HEADERS }
      );
    }

    if (action === "authorize") {
      if (!checkSameOrigin(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      const auth = await requireBotManager();
      if (auth.status !== 200) return NextResponse.json({ error: auth.error }, { status: auth.status });
      let body: Record<string, unknown>;
      try {
        body = await request.json();
      } catch {
        return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
      }
      const clientCheck = await loadValidatedClient({
        clientId: typeof body.client_id === "string" ? body.client_id : "",
        redirectUri: typeof body.redirect_uri === "string" ? body.redirect_uri : "",
        responseType: typeof body.response_type === "string" ? body.response_type : "",
        codeChallenge: typeof body.code_challenge === "string" ? body.code_challenge : "",
        codeChallengeMethod: typeof body.code_challenge_method === "string" ? body.code_challenge_method : "",
        resource: typeof body.resource === "string" ? body.resource : null,
      });
      if (!clientCheck.ok) return NextResponse.json({ error: clientCheck.error }, { status: 400 });
      const defaultBotName = auth.actor.is_owner
        ? clientCheck.clientName
        : `${auth.actor.name}'s ${clientCheck.clientName}`.slice(0, 80);
      const botName = (typeof body.bot_name === "string" ? body.bot_name.trim() : "").slice(0, 80) || defaultBotName;
      const permissions = auth.actor.is_owner
        ? normalizeBotPermissions(body.permissions)
        : { ...PRESET_PERMISSIONS.read_only };
      const deptScope = await resolveDepartmentScope(auth.actor.company_id, body.department_ids);
      if (deptScope && !Array.isArray(deptScope) && "error" in deptScope) {
        return NextResponse.json({ error: deptScope.error }, { status: 400 });
      }
      const countRows = await sql(`SELECT COUNT(*)::int AS cnt FROM mcp_bot_token WHERE company_id = $1;`, [auth.actor.company_id]);
      if (Number(countRows[0]?.cnt ?? 0) >= MAX_BOT_TOKENS_PER_COMPANY) {
        return NextResponse.json({ error: `Maximum ${MAX_BOT_TOKENS_PER_COMPANY} bots allowed` }, { status: 409 });
      }
      await sql(`DELETE FROM mcp_oauth_code WHERE expires_at < NOW();`).catch(() => {});
      const code = generateAuthCode();
      const expiresAt = new Date(Date.now() + OAUTH_AUTH_CODE_TTL_SECONDS * 1000).toISOString();
      await sql(
        `
          INSERT INTO mcp_oauth_code (code_hash, client_id, company_id, owner_id, bot_name, preset, permissions, department_ids, redirect_uri, code_challenge, expires_at)
          VALUES ($1, $2, $3::uuid, $4::uuid, $5, $6, $7::jsonb, $8::uuid[], $9, $10, $11::timestamptz);
        `,
        [code.hash, clientCheck.clientId, auth.actor.company_id, auth.actor.id, botName, permissions.preset, JSON.stringify(permissions), deptScope, clientCheck.redirectUri, String(body.code_challenge), expiresAt]
      );
      const target = new URL(clientCheck.redirectUri);
      target.searchParams.set("code", code.plaintext);
      if (typeof body.state === "string" && body.state) target.searchParams.set("state", body.state);
      target.searchParams.set("iss", getOAuthIssuer());
      return NextResponse.json({ redirect_url: target.toString() }, { headers: NO_STORE });
    }

    if (action === "token") {
      if (!checkTokenRateLimit(getClientIp(request))) {
        return NextResponse.json({ error: "too_many_requests" }, { status: 429, headers: { ...OAUTH_CORS_HEADERS, "Retry-After": "60" } });
      }
      let body: Record<string, string>;
      try {
        const parsed = await parseOAuthRequestBody(request);
        if (parsed === null) return oauthError("invalid_request", "Payload too large", 413);
        body = parsed;
      } catch {
        return oauthError("invalid_request", "Malformed body");
      }
      if (!isValidResourceParam(body.resource)) return oauthError("invalid_target", "Invalid resource");
      await ensureMcpSchema();
      const clientId = body.client_id || "";

      if (body.grant_type === "authorization_code") {
        if (!body.code || !body.redirect_uri || !body.code_verifier || !clientId) {
          return oauthError("invalid_request", "Missing required parameters");
        }
        const consumed = await sql(
          `DELETE FROM mcp_oauth_code WHERE code_hash = $1 AND expires_at > NOW() RETURNING client_id, company_id, owner_id, bot_name, preset, permissions, department_ids, redirect_uri, code_challenge;`,
          [hashSecret(body.code)]
        );
        if (!consumed.length) return oauthError("invalid_grant", "Code expired or invalid");
        const row = consumed[0];
        if (row.client_id !== clientId || row.redirect_uri !== body.redirect_uri) {
          return oauthError("invalid_grant", "Client or redirect_uri mismatch");
        }
        if (!verifyPkceS256(body.code_verifier, String(row.code_challenge))) {
          return oauthError("invalid_grant", "Invalid code_verifier");
        }
        const actorRows = await sql(
          `
            SELECT w.name, (c.main_admin_id = w.id) AS is_owner
            FROM company c
            JOIN website_user w ON w.company_id = c.id
            JOIN role r ON r.id = w.role_id AND r.company_id = w.company_id
            WHERE c.id = $1::uuid
              AND w.id = $2::uuid
              AND w.archived IS NOT TRUE
              AND (c.main_admin_id = w.id OR LOWER(r.name) = 'manager')
            LIMIT 1;
          `,
          [row.company_id, row.owner_id]
        );
        if (!actorRows.length) return oauthError("invalid_grant", "Authorizing user inactive");
        const isOwnerActor = Boolean(actorRows[0].is_owner);
        const effectivePermissions = isOwnerActor
          ? normalizeBotPermissions(row.permissions, row.preset)
          : { ...PRESET_PERMISSIONS.read_only };
        const access = generateBotToken();
        const refresh = generateRefreshToken();
        const expiresAt = new Date(Date.now() + OAUTH_ACCESS_TOKEN_TTL_SECONDS * 1000).toISOString();
        const client = await pool.connect();
        let tokenId: string;
        try {
          await client.query("BEGIN");
          await client.query("SELECT id FROM company WHERE id = $1 FOR UPDATE", [row.company_id]);
          const cnt = await client.query(`SELECT COUNT(*)::int AS cnt FROM mcp_bot_token WHERE company_id = $1`, [row.company_id]);
          if (Number(cnt.rows[0]?.cnt ?? 0) >= MAX_BOT_TOKENS_PER_COMPANY) {
            await client.query("ROLLBACK");
            return oauthError("invalid_grant", `Maximum ${MAX_BOT_TOKENS_PER_COMPANY} bots allowed`);
          }
          const ins = await client.query(
            `INSERT INTO mcp_bot_token (company_id, created_by_user_id, name, preset, permissions, department_ids, token_prefix, token_hash, oauth_client_id, refresh_token_hash, is_active, expires_at) VALUES ($1::uuid, $2::uuid, $3, $4, $5::jsonb, $6::uuid[], $7, $8, $9, $10, true, $11::timestamptz) RETURNING id;`,
            [row.company_id, row.owner_id, row.bot_name, effectivePermissions.preset, JSON.stringify(effectivePermissions), row.department_ids, access.prefix, access.hash, clientId, refresh.hash, expiresAt]
          );
          tokenId = String(ins.rows[0].id);
          await client.query("COMMIT");
        } catch (err) {
          await client.query("ROLLBACK").catch(() => {});
          throw err;
        } finally {
          client.release();
        }
        await logBotActivity({
          companyId: String(row.company_id),
          tokenId,
          botName: String(row.bot_name),
          toolName: "token.created",
          category: "system",
          status: "ok",
          summary: `Connected by ${actorRows[0].name}`,
        });
        return NextResponse.json(
          { access_token: access.plaintext, token_type: "Bearer", expires_in: OAUTH_ACCESS_TOKEN_TTL_SECONDS, refresh_token: refresh.plaintext, scope: "mcp" },
          { headers: OAUTH_CORS_HEADERS }
        );
      }

      if (body.grant_type === "refresh_token") {
        if (!body.refresh_token) return oauthError("invalid_request", "Missing refresh_token");
        const nextAccess = generateBotToken();
        const nextRefresh = generateRefreshToken();
        const expiresAt = new Date(Date.now() + OAUTH_ACCESS_TOKEN_TTL_SECONDS * 1000).toISOString();
        const updated = await sql(
          `
            UPDATE mcp_bot_token t
            SET token_prefix = $1, token_hash = $2, refresh_token_hash = $3, expires_at = $4::timestamptz, updated_at = NOW()
            FROM company c
            JOIN website_user owner ON owner.id = c.main_admin_id AND owner.company_id = c.id
            JOIN website_user creator ON creator.company_id = c.id
            WHERE t.company_id = c.id
              AND creator.id = t.created_by_user_id
              AND t.refresh_token_hash = $5
              AND ($6 = '' OR t.oauth_client_id = $6)
              AND t.is_active IS TRUE
              AND owner.archived IS NOT TRUE
              AND creator.archived IS NOT TRUE
            RETURNING t.id;
          `,
          [nextAccess.prefix, nextAccess.hash, nextRefresh.hash, expiresAt, hashSecret(body.refresh_token), clientId]
        );
        if (!updated.length) return oauthError("invalid_grant", "Refresh token invalid or revoked");
        return NextResponse.json(
          { access_token: nextAccess.plaintext, token_type: "Bearer", expires_in: OAUTH_ACCESS_TOKEN_TTL_SECONDS, refresh_token: nextRefresh.plaintext, scope: "mcp" },
          { headers: OAUTH_CORS_HEADERS }
        );
      }

      return oauthError("unsupported_grant_type", "Unsupported grant_type");
    }

    if (action === "bots") {
      if (!checkSameOrigin(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      const auth = await requireBotManager();
      if (auth.status !== 200) return NextResponse.json({ error: auth.error }, { status: auth.status });
      await ensureMcpSchema();
      let body: Record<string, unknown>;
      try {
        body = await request.json();
      } catch {
        return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
      }
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name || name.length > 80) return NextResponse.json({ error: "Bot name must be 1 to 80 characters" }, { status: 400 });
      const permissions = auth.actor.is_owner
        ? normalizeBotPermissions(body.permissions)
        : { ...PRESET_PERMISSIONS.read_only };
      const deptScope = await resolveDepartmentScope(auth.actor.company_id, body.department_ids);
      if (deptScope && !Array.isArray(deptScope) && "error" in deptScope) {
        return NextResponse.json({ error: deptScope.error }, { status: 400 });
      }
      let expiresAt: string | null = null;
      if (body.expires_in_days !== null && body.expires_in_days !== undefined && body.expires_in_days !== "") {
        const days = Number(body.expires_in_days);
        if (!VALID_EXPIRY_DAYS.has(days)) return NextResponse.json({ error: "Invalid expiration period" }, { status: 400 });
        const d = new Date();
        d.setUTCDate(d.getUTCDate() + days);
        expiresAt = d.toISOString();
      }
      const generated = generateBotToken();
      const client = await pool.connect();
      let token;
      try {
        await client.query("BEGIN");
        await client.query("SELECT id FROM company WHERE id = $1 FOR UPDATE", [auth.actor.company_id]);
        const cnt = await client.query(`SELECT COUNT(*)::int AS cnt FROM mcp_bot_token WHERE company_id = $1`, [auth.actor.company_id]);
        if (Number(cnt.rows[0]?.cnt ?? 0) >= MAX_BOT_TOKENS_PER_COMPANY) {
          await client.query("ROLLBACK");
          return NextResponse.json({ error: `Maximum ${MAX_BOT_TOKENS_PER_COMPANY} bots allowed` }, { status: 409 });
        }
        const ins = await client.query(
          `INSERT INTO mcp_bot_token (company_id, created_by_user_id, name, preset, permissions, department_ids, token_prefix, token_hash, is_active, expires_at) VALUES ($1, $2::uuid, $3, $4, $5::jsonb, $6::uuid[], $7, $8, true, $9::timestamptz) RETURNING id, name, preset, permissions, department_ids, token_prefix, is_active, expires_at, (oauth_client_id IS NOT NULL) AS is_oauth, last_used_at, created_at;`,
          [auth.actor.company_id, auth.actor.id, name, permissions.preset, JSON.stringify(permissions), deptScope, generated.prefix, generated.hash, expiresAt]
        );
        token = ins.rows[0];
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
      await logBotActivity({
        companyId: auth.actor.company_id,
        tokenId: token.id,
        botName: name,
        toolName: "token.created",
        category: "system",
        status: "ok",
        summary: `Created by ${auth.actor.name}`,
      });
      return NextResponse.json({ token, plaintext_token: generated.plaintext, endpoint_url: getMcpResourceUrl() }, { status: 201, headers: NO_STORE });
    }

    return NextResponse.json({ error: "Not found" }, { status: 404 });
  } catch (err) {
    console.error("OAuth POST error", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ action: string }> }
) {
  try {
    const { action } = await context.params;
    if (action !== "bots") return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (!checkSameOrigin(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const auth = await requireBotManager();
    if (auth.status !== 200) return NextResponse.json({ error: auth.error }, { status: auth.status });
    await ensureMcpSchema();
    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    const id = typeof body.id === "string" ? body.id : "";
    if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
    const curRows = await sql(
      `
        SELECT id, name, preset, permissions, department_ids, is_active, expires_at
        FROM mcp_bot_token
        WHERE id = $1::uuid
          AND company_id = $2
          AND ($3::boolean IS TRUE OR created_by_user_id = $4::uuid)
        LIMIT 1;
      `,
      [id, auth.actor.company_id, auth.actor.is_owner, auth.actor.id]
    );
    if (!curRows.length) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const cur = curRows[0];

    if (body.action === "regenerate") {
      const generated = generateBotToken();
      const rows = await sql(
        `
          UPDATE mcp_bot_token
          SET token_prefix = $1, token_hash = $2, updated_at = NOW()
          WHERE id = $3::uuid
            AND company_id = $4
            AND ($5::boolean IS TRUE OR created_by_user_id = $6::uuid)
          RETURNING id, name, preset, permissions, department_ids, token_prefix, is_active, expires_at, (oauth_client_id IS NOT NULL) AS is_oauth, last_used_at, created_at;
        `,
        [generated.prefix, generated.hash, id, auth.actor.company_id, auth.actor.is_owner, auth.actor.id]
      );
      await logBotActivity({
        companyId: auth.actor.company_id,
        tokenId: id,
        botName: String(cur.name),
        toolName: "token.regenerated",
        category: "system",
        status: "ok",
        summary: `Regenerated by ${auth.actor.name}`,
      });
      return NextResponse.json({ token: rows[0], plaintext_token: generated.plaintext }, { headers: NO_STORE });
    }

    const nextName =
      body.name !== undefined
        ? typeof body.name === "string" && body.name.trim() && body.name.trim().length <= 80
          ? body.name.trim()
          : null
        : String(cur.name);
    if (!nextName) return NextResponse.json({ error: "Bot name must be 1 to 80 characters" }, { status: 400 });
    const nextPermissions = auth.actor.is_owner
      ? body.permissions !== undefined
        ? normalizeBotPermissions(body.permissions, cur.preset)
        : normalizeBotPermissions(cur.permissions, cur.preset)
      : { ...PRESET_PERMISSIONS.read_only };
    let nextDeptIds: string[] | null = cur.department_ids;
    if (body.department_ids !== undefined) {
      const scope = await resolveDepartmentScope(auth.actor.company_id, body.department_ids);
      if (scope && !Array.isArray(scope) && "error" in scope) {
        return NextResponse.json({ error: scope.error }, { status: 400 });
      }
      nextDeptIds = scope;
    }
    const nextActive = typeof body.is_active === "boolean" ? body.is_active : Boolean(cur.is_active);
    let nextExpiresAt: string | null = cur.expires_at ? new Date(cur.expires_at).toISOString() : null;
    if (Object.prototype.hasOwnProperty.call(body, "expires_in_days")) {
      if (body.expires_in_days === null || body.expires_in_days === "") nextExpiresAt = null;
      else {
        const days = Number(body.expires_in_days);
        if (!VALID_EXPIRY_DAYS.has(days)) return NextResponse.json({ error: "Invalid expiration" }, { status: 400 });
        const d = new Date();
        d.setUTCDate(d.getUTCDate() + days);
        nextExpiresAt = d.toISOString();
      }
    }
    const rows = await sql(
      `
        UPDATE mcp_bot_token
        SET name = $1, preset = $2, permissions = $3::jsonb, department_ids = $4::uuid[], is_active = $5, expires_at = $6::timestamptz, updated_at = NOW()
        WHERE id = $7::uuid
          AND company_id = $8
          AND ($9::boolean IS TRUE OR created_by_user_id = $10::uuid)
        RETURNING id, name, preset, permissions, department_ids, token_prefix, is_active, expires_at, (oauth_client_id IS NOT NULL) AS is_oauth, last_used_at, created_at;
      `,
      [nextName, nextPermissions.preset, JSON.stringify(nextPermissions), nextDeptIds, nextActive, nextExpiresAt, id, auth.actor.company_id, auth.actor.is_owner, auth.actor.id]
    );
    const change = nextActive !== cur.is_active ? (nextActive ? "resumed" : "paused") : "updated";
    await logBotActivity({
      companyId: auth.actor.company_id,
      tokenId: id,
      botName: nextName,
      toolName: `token.${change}`,
      category: "system",
      status: "ok",
      summary: `Token ${change} by ${auth.actor.name}`,
    });
    return NextResponse.json({ token: rows[0] }, { headers: NO_STORE });
  } catch (err) {
    console.error("OAuth PATCH error", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ action: string }> }
) {
  try {
    const { action } = await context.params;
    if (action !== "bots") return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (!checkSameOrigin(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const auth = await requireBotManager();
    if (auth.status !== 200) return NextResponse.json({ error: auth.error }, { status: auth.status });
    await ensureMcpSchema();
    const id = new URL(request.url).searchParams.get("id") ?? "";
    if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
    const deleted = await sql(
      `
        DELETE FROM mcp_bot_token
        WHERE id = $1::uuid
          AND company_id = $2
          AND ($3::boolean IS TRUE OR created_by_user_id = $4::uuid)
        RETURNING id, name;
      `,
      [id, auth.actor.company_id, auth.actor.is_owner, auth.actor.id]
    );
    if (!deleted.length) return NextResponse.json({ error: "Not found" }, { status: 404 });
    await logBotActivity({
      companyId: auth.actor.company_id,
      tokenId: null,
      botName: String(deleted[0].name),
      toolName: "token.deleted",
      category: "system",
      status: "ok",
      summary: `Deleted by ${auth.actor.name}`,
    });
    return NextResponse.json({ deleted: true });
  } catch (err) {
    console.error("OAuth DELETE error", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
