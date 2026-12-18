import { NextRequest, NextResponse } from "next/server";
import sql from "@/lib/db";
import { requirePlatformAdmin } from "@/lib/platformAdmin";

export async function GET(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    const slug = request.nextUrl.searchParams.get("slug") || "terms-of-use";
    try {
        const rows = await sql`
            SELECT slug, title, subtitle, sections, published, updated_at, updated_by
            FROM legal_pages
            WHERE slug = ${slug}
            LIMIT 1;
        `;

        if (!rows.length) {
            return NextResponse.json({
                slug,
                title: "Terms of Use of Daily Brief",
                subtitle: "",
                sections: [],
                published: false,
                updated_at: null,
                updated_by: null,
            });
        }

        return NextResponse.json(rows[0], { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
        console.error("Admin legal GET error:", error);
        return NextResponse.json({ error: "Failed to load legal page" }, { status: 500 });
    }
}

export async function PUT(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const body = await request.json();
        const slug = String(body.slug || "terms-of-use").trim() || "terms-of-use";
        const title = String(body.title || "").trim();
        const subtitle = typeof body.subtitle === "string" ? body.subtitle.trim() : "";
        const published = body.published !== false;
        const sections = Array.isArray(body.sections)
            ? body.sections
                  .map((s: any) => ({
                      header: String(s?.header || "").trim(),
                      description: String(s?.description || "").trim(),
                  }))
                  .filter((s: { header: string; description: string }) => s.header || s.description)
            : [];

        if (!title) {
            return NextResponse.json({ error: "Page title is required" }, { status: 400 });
        }

        const saved = await sql`
            INSERT INTO legal_pages (slug, title, subtitle, sections, published, updated_at, updated_by)
            VALUES (${slug}, ${title}, ${subtitle}, ${JSON.stringify(sections)}::jsonb, ${published}, NOW(), ${authCheck.admin.email})
            ON CONFLICT (slug) DO UPDATE
            SET title = EXCLUDED.title,
                subtitle = EXCLUDED.subtitle,
                sections = EXCLUDED.sections,
                published = EXCLUDED.published,
                updated_at = NOW(),
                updated_by = EXCLUDED.updated_by
            RETURNING slug, title, subtitle, sections, published, updated_at, updated_by;
        `;

        return NextResponse.json(saved[0]);
    } catch (error) {
        console.error("Admin legal PUT error:", error);
        return NextResponse.json({ error: "Failed to save legal page" }, { status: 500 });
    }
}
