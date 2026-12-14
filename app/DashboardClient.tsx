"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";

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
  const isBrief = usePathname() === "/daily-brief";

  return (
    <UserProvider user={user}>
      <DateProvider>
        <Sidebar user={user} />

        <div className={isBrief ? "brief-shell" : undefined}>
          {!isBrief && <Header
            user_name={user.name}
            user_role={user.role}
            user_id={user.id}
          />}

          {!isBrief && <Chat
            class_name="mobile_chat chat"
            openChat={openChat}
            setOpenChat={setOpenChat}
          />}

          {children}
          {!isBrief && <FeedbackWidget />}
        </div>
      </DateProvider>
    </UserProvider>
  );
}