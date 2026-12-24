import sql from "@/lib/db";
import { signIn } from "@/auth";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getTranslations } from "next-intl/server";
import "./page.css";

export const dynamic = "force-dynamic";

function formatRoleLabel(role: string | null, t: (key: string) => string) {
    if (!role) return t("roleUser");
    if (role.toLowerCase() === "manager") return t("roleManager");
    if (role.toLowerCase() === "lead") return t("roleLead");
    return role;
}

export default async function DemoLoginPage() {
    const t = await getTranslations("Auth");
    const h = await headers();
    const host = (h.get("x-forwarded-host") || h.get("host") || "").toLowerCase().split(":")[0];
    const isDemoHost = host.startsWith("demo.");
    const canDemoLogin = process.env.NODE_ENV === "development" || (process.env.ALLOW_DEV_LOGIN === "true" && isDemoHost);

    if (!canDemoLogin) {
        notFound();
    }

    const currentUser = await getCurrentUser();
    if (currentUser) {
        redirect("/daily-brief");
    }

    const [companies, users] = await Promise.all([
        sql`SELECT name FROM company ORDER BY created_at ASC LIMIT 1;`,
        sql`
            SELECT w.id, w.name, d.name AS department, r.name AS role, (c.main_admin_id = w.id) AS is_owner
            FROM website_user w
            JOIN company c ON c.id = w.company_id
            LEFT JOIN department d ON d.id = w.department_id AND d.company_id = w.company_id
            LEFT JOIN role r ON r.id = w.role_id AND r.company_id = w.company_id
            WHERE w.archived = false
            ORDER BY
                CASE
                    WHEN d.name IS NULL THEN 0
                    WHEN d.name = 'Front Counter & CSR' THEN 1
                    WHEN d.name = 'Production' THEN 2
                    WHEN d.name = 'Routes & Delivery' THEN 3
                    WHEN d.name = 'Mark-In & Detail' THEN 4
                    WHEN d.name = 'Assembly, Bagging & Racking' THEN 5
                    ELSE 6
                END,
                COUNT(*) OVER (PARTITION BY w.department_id) DESC,
                d.name ASC,
                CASE
                    WHEN c.main_admin_id = w.id THEN 0
                    WHEN LOWER(r.name) = 'manager' THEN 1
                    WHEN LOWER(r.name) = 'department lead' THEN 2
                    ELSE 3
                END,
                w.name ASC;
        `,
    ]);

    const companyName = companies[0]?.name || t("demoBrandFallback");

    const groups: { label: string; users: any[] }[] = [];
    const groupMap = new Map<string, any[]>();
    for (const u of users) {
        const label = u.department || t("demoAllDepartments");
        let list = groupMap.get(label);
        if (!list) {
            list = [];
            groupMap.set(label, list);
            groups.push({ label, users: list });
        }
        list.push(u);
    }

    async function loginAction(formData: FormData) {
        "use server";
        const actionHeaders = await headers();
        const actionHost = (actionHeaders.get("x-forwarded-host") || actionHeaders.get("host") || "").toLowerCase().split(":")[0];
        const allowed = process.env.NODE_ENV === "development" || (process.env.ALLOW_DEV_LOGIN === "true" && actionHost.startsWith("demo."));
        if (!allowed) {
            notFound();
        }
        const userId = formData.get("user") as string;
        if (!userId) return;
        await signIn("credentials", {
            email: userId,
            redirectTo: "/daily-brief",
        });
    }

    return (
        <div className="login">
            <div>
                <div>
                    <span></span>
                    <div>{companyName}</div>
                </div>
                <div></div>
                <div>
                    <h1>{t("heroTitle")}</h1>
                    <p>{t("heroSubtitle")}</p>
                </div>
            </div>
            <div>
                <div>{t("welcome")}</div>
                <p>{t("demoSelectUser")}</p>
                <form action={loginAction} className="demo-form">
                    <select name="user" className="demo-select" required defaultValue="">
                        <option value="" disabled>{t("demoSelectAccount")}</option>
                        {groups.map((group) => (
                            <optgroup key={group.label} label={group.label}>
                                {group.users.map((u: any) => (
                                    <option key={u.id} value={u.id}>
                                        {u.name} — {u.is_owner ? t("demoOwnerManager") : formatRoleLabel(u.role, t)}
                                    </option>
                                ))}
                            </optgroup>
                        ))}
                    </select>
                    <button type="submit" className="demo-submit">
                        {t("demoSignIn")}
                    </button>
                </form>
                <span>{t("demoFooter")}</span>
            </div>
        </div>
    );
}
