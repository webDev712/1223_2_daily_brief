import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getCompanySubscriptionState } from "@/lib/subscription";

import DashboardClient from "../DashboardClient";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  const h = await headers();
  const host = (h.get("x-forwarded-host") || h.get("host") || "").toLowerCase().split(":")[0];
  const isDemo = host.startsWith("demo.") && (process.env.NODE_ENV === "development" || process.env.ALLOW_DEV_LOGIN === "true");

  if (!user) {
    if (isDemo) {
      redirect("/demo");
    }
    redirect("/landing");
  }

  const subscription = isDemo
    ? {
        hasAccess: true,
        billingExempt: true,
        status: "exempt",
        cancelAtPeriodEnd: false,
        dateTo: null,
        trialEnd: null,
        planId: null,
        planName: null,
        stripeCustomerId: null,
        stripeSubscriptionId: null,
      }
    : await getCompanySubscriptionState(user.company_id);

  return (
    <DashboardClient user={user} subscription={subscription}>
      {children}
    </DashboardClient>
  );
}
