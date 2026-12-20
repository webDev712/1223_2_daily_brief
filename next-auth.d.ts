import { DefaultSession } from "next-auth";
import { DBPermissions, DemoMember } from "@/lib/types";

declare module "next-auth" {
    interface User {
        id: string;
        company_id: string;
        permissions: DBPermissions;
        is_platform_admin?: boolean;
    }

    interface Session {
        user: {
            demoUsers?: DemoMember[];
            id: string;
            company_id: string;
            permissions: DBPermissions;
            is_platform_admin?: boolean;
        } & DefaultSession["user"];
    }
}

declare module "next-auth/jwt" {
    interface JWT {
        demoGoogleEmail?: string;
        demoUsers?: DemoMember[];
        id: string;
        company_id: string;
        permissions: DBPermissions;
        is_platform_admin?: boolean;
    }
}