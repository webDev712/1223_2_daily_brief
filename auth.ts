import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import Credentials from "next-auth/providers/credentials";
import sql from "@/lib/db";
import { DBPermissions } from "./lib/types";
import { isPlatformAdminEmail } from "./lib/platformAdmin";

interface AuthUser {
    id: string;
    name: string;
    company_id: string;
    permissions: DBPermissions;
}

const signupId = "google-signup";

async function findMember(email: string): Promise<AuthUser | undefined> {
    const [member] = await sql`
        SELECT w.id, w.name, w.company_id, r.permissions
        FROM website_user w
        JOIN role r ON r.id = w.role_id AND r.company_id = w.company_id
        WHERE LOWER(w.email) = LOWER(${email}) AND w.archived = false
        LIMIT 1;
    `;
    return member;
}

async function demoMembers(companyId: string) {
    const rows: (AuthUser & { email: string; role: string })[] = await sql`
        SELECT w.id, w.name, w.email, w.company_id, r.name AS role, r.permissions
        FROM company c
        JOIN website_user owner ON owner.id = c.main_admin_id AND owner.company_id = c.id
        JOIN website_user w ON w.company_id = c.id
        JOIN role r ON r.id = w.role_id AND r.company_id = c.id
        WHERE c.id = ${companyId} AND owner.id = ${process.env.DEMO_USER_ID}
          AND LOWER(owner.email) = 'demo@dytabrief.com' AND owner.archived = false
          AND w.archived = false
        ORDER BY (w.id = c.main_admin_id) DESC, w.name, w.id
    `;
    return rows.filter(member => !isPlatformAdminEmail(member.email));
}

const { handlers, signIn, signOut, auth: readSession, unstable_update } = NextAuth({
    trustHost: true,
    providers: [
        Google({
            clientId: process.env.GOOGLE_CLIENT_ID!,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
        }),
        ...((process.env.NODE_ENV === "development" || process.env.ALLOW_DEV_LOGIN === "true") ? [Credentials({
            name: "Local Development Login",
            credentials: {
                email: { label: "Email, Name or ID", type: "text" },
            },
            async authorize(credentials) {
                const input = ((credentials?.email as string) || "").trim();
                if (!input) return null;
                const users = await sql`
                    SELECT w.id, w.email, w.name, w.company_id, r.permissions
                    FROM website_user w
                    JOIN role r ON r.id = w.role_id AND r.company_id = w.company_id
                    WHERE (LOWER(w.email) = LOWER(${input}) OR LOWER(w.name) = LOWER(${input}) OR w.id::text = ${input})
                        AND w.archived = false
                    LIMIT 1;
                `;
                if (users[0]) {
                    return {
                        ...users[0],
                        is_platform_admin: isPlatformAdminEmail(users[0].email),
                    };
                }
                if (isPlatformAdminEmail(input)) {
                    const normalized = input.toLowerCase();
                    return {
                        id: `platform-admin:${normalized}`,
                        email: normalized,
                        name: normalized.split("@")[0],
                        company_id: "",
                        permissions: {} as DBPermissions,
                        is_platform_admin: true,
                    };
                }
                return null;
            },
        })] : []),
    ],

    callbacks: {
        async signIn({ user, account, profile }) {
            if (account?.provider === "credentials") return true;
            if (!user.email) return false;

            if (account?.provider !== "google" || profile?.email_verified !== true) return false;
            const platformAdmin = isPlatformAdminEmail(user.email);

            try {
                const demoLogin = user.email.trim().toLowerCase() === process.env.DEMO_GOOGLE_EMAIL;
                const dbUser = await findMember(demoLogin ? "demo@dytabrief.com" : user.email);
                if (demoLogin) {
                    if (!dbUser || dbUser.id !== process.env.DEMO_USER_ID) return false;
                    user.email = "demo@dytabrief.com";
                    user.name = dbUser.name;
                }
                if (!dbUser) {
                    user.id = platformAdmin ? `platform-admin:${user.email.trim().toLowerCase()}` : signupId;
                    user.company_id = "";
                    user.permissions = {} as DBPermissions;
                    user.is_platform_admin = platformAdmin;
                    return true;
                }

                user.id = dbUser.id as string;
                user.company_id = dbUser.company_id as string;
                user.permissions = dbUser.permissions as DBPermissions;
                user.is_platform_admin = platformAdmin;

                return true;
            } catch (e) {
                console.error("DB ERROR:", e);
                throw e;
            }
        },

        async jwt({ token, user, trigger, account, profile, session }) {
            if (trigger === "update" && token.id === signupId && token.email) {
                const member = await findMember(token.email);
                if (member) {
                    token.id = member.id;
                    token.company_id = member.company_id;
                    token.permissions = member.permissions;
                }
            }
            if (user) {
                token.id = user.id;
                token.company_id = user.company_id;
                token.permissions = user.permissions;
                token.is_platform_admin = Boolean(user.is_platform_admin ?? isPlatformAdminEmail(user.email));
                if (account?.provider === "google" && profile?.email_verified === true &&
                    profile.email && profile.email.trim().toLowerCase() === process.env.DEMO_GOOGLE_EMAIL &&
                    user.id === process.env.DEMO_USER_ID) {
                    token.demoGoogleEmail = process.env.DEMO_GOOGLE_EMAIL;
                }
            }

            if (token.demoGoogleEmail) {
                if (typeof token.company_id !== "string" || token.demoGoogleEmail !== process.env.DEMO_GOOGLE_EMAIL || !process.env.DEMO_USER_ID) return null;
                const members = await demoMembers(token.company_id);
                if (!members.some(member => member.id === process.env.DEMO_USER_ID)) return null;
                const requested = trigger === "update" ? session?.user?.id : undefined;
                const active = members.find(member => member.id === requested)
                    ?? members.find(member => member.id === token.id);
                if (!active) return null;
                token.id = active.id;
                token.sub = active.id;
                token.email = active.email;
                token.name = active.name;
                token.picture = null;
                token.permissions = active.permissions;
                token.is_platform_admin = false;
                token.demoUsers = members.map(({ id, name, role }) => ({ id, name, role }));
            }
            return token;
        },

        async session({ session, token }) {
            session.user.id = token.id as string;
            session.user.company_id = token.company_id as string;
            session.user.permissions = token.permissions as DBPermissions;
            session.user.is_platform_admin = Boolean(token.is_platform_admin ?? isPlatformAdminEmail(session.user.email));

            if (Array.isArray(token.demoUsers)) session.user.demoUsers = token.demoUsers;
            return session;
        },
    },
});
export { handlers, signIn, signOut };

export async function auth() {
    const session = await readSession();
    return session?.user?.id === signupId ? null : session;
}

export async function getSignupIdentity() {
    const user = (await readSession())?.user;
    if (user?.id !== signupId || !user.email) return null;
    return { email: user.email.trim().toLowerCase(), name: user.name?.trim() || "Company Owner" };
}

export async function refreshMembership() {
    const session = await unstable_update({});
    return session?.user?.company_id;
}

export async function switchDemoMember(id: string) {
    const current = await auth();
    if (!current?.user.demoUsers?.some(member => member.id === id)) return false;
    const updated = await unstable_update({ user: { id } });
    return updated?.user.id === id && updated.user.company_id === current.user.company_id;
}
