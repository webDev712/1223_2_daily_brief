"use client";

import { useEffect, useState } from "react";

import Sidebar from "./src/components/Sidebar";
import Header from "./src/components/Header";
import DateProvider from "./src/components/DateProvider";
import { UserProvider } from "./src/components/UserProvider";
import Chat from "./src/components/Chat";
import FeedbackWidget from "./src/components/FeedbackWidget";

export default function DashboardClient({
  user,
  children,
}: {
  user: any; // Замени на свой тип пользователя
  children: React.ReactNode;
}) {
  const [openChat, setOpenChat] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined" && user) {
      (window as any).__DB_VISOR_CTX__ = {
        userId: user.id || "",
        userName: user.name || "",
        companyId: user.company_id || "",
      };
    }
  }, [user]);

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

          {children}
          <FeedbackWidget />
        </div>
      </DateProvider>
    </UserProvider>
  );
}