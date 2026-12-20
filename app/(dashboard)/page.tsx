import { redirect } from "next/navigation";
import sql from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export default async function Home() {
  const user = await getCurrentUser();

  if (user) {
    if (user.id === user.main_admin_id && user.role === "Owner") {
      const [report] = await sql`SELECT 1 FROM report WHERE company_id = ${user.company_id} LIMIT 1`;
      if (!report) redirect("/reports");
    }
    if (user.permissions.see_dashboard === true) redirect("/dashboard");
    redirect("/daily-brief");
  }

  redirect("/landing");
}