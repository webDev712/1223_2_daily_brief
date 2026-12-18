import Link from "next/link";
import sql from "@/lib/db";
import "./page.css";

export const dynamic = "force-dynamic";

interface LegalSection {
    header: string;
    description: string;
}

export default async function TermsOfUsePage() {
    let pageData: {
        title: string;
        subtitle: string | null;
        sections: LegalSection[];
        published: boolean;
        updated_at: string | null;
    } | null = null;

    try {
        const rows = await sql`
            SELECT title, subtitle, sections, published, updated_at
            FROM legal_pages
            WHERE slug = 'terms-of-use'
            LIMIT 1;
        `;
        if (rows.length) {
            pageData = rows[0];
        }
    } catch (error) {
        console.error("Terms of Use load error:", error);
    }

    if (!pageData || !pageData.published) {
        return (
            <div className="terms-page">
                <div className="terms-card">
                    <div className="terms-topbar">
                        <Link href="/landing" className="terms-back">
                            ← Back to Daily Brief
                        </Link>
                    </div>
                    <h1>Terms of Use</h1>
                    <p className="terms-subtitle">
                        Terms of Use are currently unavailable. Please check back later.
                    </p>
                </div>
            </div>
        );
    }

    const sections: LegalSection[] = Array.isArray(pageData.sections) ? pageData.sections : [];

    return (
        <div className="terms-page">
            <div className="terms-card">
                <div className="terms-topbar">
                    <Link href="/landing" className="terms-back">
                        ← Back to Daily Brief
                    </Link>
                    {pageData.updated_at && (
                        <span className="terms-updated">
                            Updated {new Date(pageData.updated_at).toLocaleDateString("en-US", {
                                month: "short",
                                day: "numeric",
                                year: "numeric",
                            })}
                        </span>
                    )}
                </div>
                <header className="terms-header">
                    <h1>{pageData.title}</h1>
                    {pageData.subtitle && <p className="terms-subtitle">{pageData.subtitle}</p>}
                </header>
                <div className="terms-sections">
                    {sections.map((section, idx) => (
                        <section key={`terms_sec_${idx}`} className="terms-section">
                            <h2>{section.header}</h2>
                            <p>{section.description}</p>
                        </section>
                    ))}
                </div>
            </div>
        </div>
    );
}
