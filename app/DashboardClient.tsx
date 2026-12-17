"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import type { User } from "@/lib/types";

import Sidebar from "./src/components/Sidebar";
import Header from "./src/components/Header";
import DateProvider from "./src/components/DateProvider";
import { UserProvider } from "./src/components/UserProvider";
import Chat from "./src/components/Chat";
import FeedbackWidget from "./src/components/FeedbackWidget";
import { SIDEBAR_LEGACY_UI } from "./src/components/sidebarConfig";
import { REDESIGNED_ROUTES } from "./src/components/redesignRoutes";
import shellStyles from "./src/components/css/DashboardShell.module.css";

const NO_LEGACY_HEADER_ROUTES = new Set(["dashboard", "daily-brief", "reports"]);

export default function DashboardClient({
  user,
  children,
}: {
  user: User;
  children: React.ReactNode;
}) {
  const [openChat, setOpenChat] = useState(false);
  const pathname = usePathname();
  const segment = pathname.split("/")[1] || "";
  const isRedesigned = (REDESIGNED_ROUTES as readonly string[]).includes(segment);
  const hideLegacyHeader = isRedesigned || NO_LEGACY_HEADER_ROUTES.has(segment);

  return (
    <UserProvider user={user}>
      <DateProvider>
        <Sidebar user={user} />

        <div className={`${shellStyles.main} ${isRedesigned ? shellStyles.mainRedesigned : ""}`}>
          {!hideLegacyHeader && (
            <Header
              user_name={user.name}
              user_role={user.role}
              user_id={user.id}
            />
          )}

          {SIDEBAR_LEGACY_UI.showChat ? (
            <Chat
              class_name="mobile_chat chat"
              openChat={openChat}
              setOpenChat={setOpenChat}
            />
          ) : (
            <div className={shellStyles.hiddenChatSlot} aria-hidden="true" />
          )}

          {children}
          <FeedbackWidget />
        </div>
      </DateProvider>
    </UserProvider>
  );
}
