import { getPlatformAdminSession } from "@/lib/platformAdmin";
import AdminClient from "./AdminClient";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
    const admin = await getPlatformAdminSession();
    if (!admin) {
        return null;
    }

    return <AdminClient admin={admin} />;
}
