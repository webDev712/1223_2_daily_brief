import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";

export default async function Home() {
  const user = await getCurrentUser();

  if (user) {
    redirect("/daily-brief");
  }

  const h = await headers();
  const host = (h.get("x-forwarded-host") || h.get("host") || "").toLowerCase().split(":")[0];
  if (host.startsWith("demo.") && (process.env.NODE_ENV === "development" || process.env.ALLOW_DEV_LOGIN === "true")) {
    redirect("/demo");
  }

  redirect("/landing");
}