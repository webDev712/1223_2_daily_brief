import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import sql from "@/lib/db";
import { companyDate } from "@/lib/date";
import { invenassetConfig, syncInvenassetMaintenanceTasks } from "@/lib/invenasset";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isAuthorized(request: Request, secret: string): boolean {
  const authHeader = request.headers.get("authorization") || "";
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(authHeader);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

async function handle(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ ok: false, error: "CRON_SECRET is not configured" }, { status: 500 });
  }
  if (!isAuthorized(request, secret)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const companies = await sql`
      SELECT ic.company_id, c.timezone
      FROM invenasset_connection ic
      JOIN company c ON c.id = ic.company_id
      WHERE ic.issuer = ${invenassetConfig().issuer}
        AND ic.expires_at > now()
    `;

    let updated = 0;
    for (const row of companies) {
      const tz = typeof row.timezone === "string" && row.timezone.trim() ? row.timezone.trim() : "America/Los_Angeles";
      const date = companyDate(tz);
      if (await syncInvenassetMaintenanceTasks(String(row.company_id), date, tz)) {
        updated++;
      }
    }

    return NextResponse.json({
      ok: true,
      checked: companies.length,
      updated,
    });
  } catch (error) {
    console.error("InvenAsset cron sync error:", error);
    return NextResponse.json({ ok: false, error: "Sync failed" }, { status: 500 });
  }
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
