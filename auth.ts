import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import Credentials from "next-auth/providers/credentials";
import sql from "@/lib/db";
import { DBPermissions } from "./lib/types";
import { isPlatformAdminEmail } from "./lib/platformAdmin";

interface AuthUser {
    id: string;
    company_id: string;
    permissions: DBPermissions;
}

export const { handlers, signIn, signOut, auth } = NextAuth({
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

            const googleEmailVerified =
                account?.provider !== "google" ||
                (profile as { email_verified?: boolean } | undefined)?.email_verified !== false;
            const platformAdmin = googleEmailVerified && isPlatformAdminEmail(user.email);

            try {
                const users = await sql`
                    SELECT
                        w.id,
                        w.company_id,
                        r.permissions
                    FROM website_user w
                    JOIN role r
                        ON r.id = w.role_id
                    WHERE LOWER(w.email) = LOWER(${user.email})
                      AND w.archived = false
                    LIMIT 1;
                `;

                if (users.length === 0) {
                    if (!platformAdmin) {
                        return false;
                    }
                    user.id = `platform-admin:${user.email.trim().toLowerCase()}`;
                    user.company_id = "";
                    user.permissions = {} as DBPermissions;
                    user.is_platform_admin = true;
                    return true;
                }

                const dbUser = users[0] as AuthUser;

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

        async jwt({ token, user }) {
            if (user) {
                token.id = user.id;
                token.company_id = user.company_id;
                token.permissions = user.permissions;
                token.is_platform_admin = Boolean(user.is_platform_admin ?? isPlatformAdminEmail(user.email));
            }

            return token;
        },

        async session({ session, token }) {
            session.user.id = token.id as string;
            session.user.company_id = token.company_id as string;
            session.user.permissions = token.permissions as DBPermissions;
            session.user.is_platform_admin = Boolean(token.is_platform_admin ?? isPlatformAdminEmail(session.user.email));

            return session;
        },
    },
});