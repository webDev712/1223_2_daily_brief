import { redirect } from "next/navigation";
import { companyNeedsReportsSetup, getCurrentUser } from "@/lib/auth";

export default async function Home() {
  const user = await getCurrentUser();

  if (user) {
    redirect((await companyNeedsReportsSetup(user)) ? "/reports" : "/daily-brief");
  }

  redirect("/landing");
}