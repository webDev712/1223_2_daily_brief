"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import Sidebar from "./src/components/Sidebar";
import Header from "./src/components/Header";
import DateProvider from "./src/components/DateProvider";
import { UserProvider } from "./src/components/UserProvider";
import Chat from "./src/components/Chat";
import FeedbackWidget from "./src/components/FeedbackWidget";
import type { CompanySubscriptionState } from "@/lib/subscription";

export default function DashboardClient({
  user,
  subscription,
  children,
}: {
  user: any;
  subscription?: CompanySubscriptionState;
  children: React.ReactNode;
}) {
  const [openChat, setOpenChat] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    if (typeof window !== "undefined" && user) {
      (window as any).__DB_VISOR_CTX__ = {
        userId: user.id || "",
        userName: user.name || "",
        companyId: user.company_id || "",
      };
    }
  }, [user]);

  const isOwner = Boolean(user?.id && user?.main_admin_id && user.id === user.main_admin_id);
  const blocked =
    Boolean(subscription && !subscription.hasAccess) &&
    !(isOwner && pathname === "/settings");

  return (
    <UserProvider user={user}>
      <DateProvider>
        <Sidebar user={user} />

        <div>
          <Header
            user_name={user.name}
            user_role={user.role}
            user_id={user.id}
          />

          <Chat
            class_name="mobile_chat chat"
            openChat={openChat}
            setOpenChat={setOpenChat}
          />

          {blocked ? (
            <div style={{ padding: 32, maxWidth: 460, margin: "48px auto", textAlign: "center", background: "#fff", border: "1px solid #EAECF0", borderRadius: 12 }}>
              <h2 style={{ margin: "0 0 8px", fontSize: 18, fontWeight: 700, color: "#101828" }}>
                Subscription inactive
              </h2>
              <p style={{ margin: "0 0 18px", fontSize: 14, color: "#667085" }}>
                {isOwner
                  ? `${subscription?.planName || "Plan"} · ${subscription?.status || "inactive"}`
                  : "Contact your company administrator."}
              </p>
              {isOwner && (
                <Link
                  href="/settings"
                  className="button-d-bl-sm"
                  style={{ display: "inline-flex", textDecoration: "none", justifyContent: "center" }}
                >
                  Open Settings
                </Link>
              )}
            </div>
          ) : (
            children
          )}
          <FeedbackWidget />
        </div>
      </DateProvider>
    </UserProvider>
  );
}
