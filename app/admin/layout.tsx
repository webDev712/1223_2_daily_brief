import { auth, signIn, signOut } from "@/auth";
import { getPlatformAdminEmails, isPlatformAdminEmail } from "@/lib/platformAdmin";
import "./admin.css";

export const dynamic = "force-dynamic";

export default async function AdminLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    const session = await auth();
    const email = session?.user?.email?.trim().toLowerCase() || "";
    const isDev = process.env.NODE_ENV === "development" || process.env.ALLOW_DEV_LOGIN === "true";
    const allowedEmails = getPlatformAdminEmails();

    async function googleSignInAction() {
        "use server";
        await signIn("google", { redirectTo: "/admin" });
    }

    async function devSignInAction(formData: FormData) {
        "use server";
        if (process.env.NODE_ENV !== "development" && process.env.ALLOW_DEV_LOGIN !== "true") {
            return;
        }
        const selected = String(formData.get("email") || "").trim();
        if (!selected) return;
        await signIn("credentials", { email: selected, redirectTo: "/admin" });
    }

    async function signOutAction() {
        "use server";
        await signOut({ redirectTo: "/admin" });
    }

    if (!session?.user || !email) {
        return (
            <div className="pa-auth-gate">
                <div className="pa-auth-card">
                    <div className="pa-sidebar-brand">
                        <div className="pa-logo-mark">
                            <img src="/photo_sidebar.svg" alt="Daily Brief" width={20} height={20} />
                        </div>
                        <div className="pa-brand-meta">
                            <span style={{ fontSize: 16, fontWeight: 700, color: "#101828" }}>
                                Daily Brief Platform Admin
                            </span>
                            <span style={{ fontSize: 12, color: "#667085" }}>
                                Restricted global administration console
                            </span>
                        </div>
                    </div>

                    <p style={{ fontSize: 13, color: "#475467", margin: 0, lineHeight: 1.5 }}>
                        Access is restricted to authorized platform administrator emails. Sign in with an approved Google account to continue.
                    </p>

                    <form action={googleSignInAction}>
                        <button type="submit" className="pa-btn pa-btn-primary" style={{ width: "100%" }}>
                            Sign in with Google
                        </button>
                    </form>

                    {isDev && allowedEmails.length > 0 && (
                        <form
                            action={devSignInAction}
                            style={{
                                display: "flex",
                                flexDirection: "column",
                                gap: 10,
                                paddingTop: 14,
                                borderTop: "1px solid #EAECF0",
                            }}
                        >
                            <span style={{ fontSize: 11, fontWeight: 600, color: "#667085", textTransform: "uppercase" }}>
                                Local Dev Quick Login
                            </span>
                            <select name="email" className="pa-select" defaultValue={allowedEmails[0]}>
                                {allowedEmails.map((item) => (
                                    <option key={item} value={item}>
                                        {item}
                                    </option>
                                ))}
                            </select>
                            <button type="submit" className="pa-btn pa-btn-outline" style={{ width: "100%" }}>
                                Sign in locally
                            </button>
                        </form>
                    )}
                </div>
            </div>
        );
    }

    if (!isPlatformAdminEmail(email)) {
        return (
            <div className="pa-auth-gate">
                <div className="pa-auth-card">
                    <span className="pa-badge is-danger" style={{ width: "fit-content" }}>
                        403 · Access Restricted
                    </span>
                    <h1 style={{ fontSize: 20, fontWeight: 700, color: "#101828", margin: 0 }}>
                        Platform admin permission required
                    </h1>
                    <p style={{ fontSize: 13, color: "#475467", margin: 0, lineHeight: 1.5 }}>
                        Signed in as <strong>{email}</strong>, which is not in the authorized platform admin whitelist.
                    </p>
                    <div style={{ display: "flex", gap: 10 }}>
                        <form action={signOutAction} style={{ flex: 1 }}>
                            <button type="submit" className="pa-btn pa-btn-primary" style={{ width: "100%" }}>
                                Switch Account
                            </button>
                        </form>
                        <a href="/landing" className="pa-btn pa-btn-outline">
                            Landing
                        </a>
                    </div>
                </div>
            </div>
        );
    }

    return <>{children}</>;
}
