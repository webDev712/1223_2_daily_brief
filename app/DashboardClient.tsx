"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import type { User } from "@/lib/types";
import type { CompanySubscriptionState } from "@/lib/subscription";

import Sidebar from "./src/components/Sidebar";
import Header from "./src/components/Header";
import DateProvider from "./src/components/DateProvider";
import { UserProvider } from "./src/components/UserProvider";
import Chat from "./src/components/Chat";
import { SIDEBAR_LEGACY_UI } from "./src/components/sidebarConfig";
import { REDESIGNED_ROUTES } from "./src/components/redesignRoutes";
import MobileFallbackStyles from "./src/components/mobileFallback/MobileFallbackStyles";
import { getMobileFallbackClass } from "./src/components/mobileFallback/mobileFallbackConfig";
import shellStyles from "./src/components/css/DashboardShell.module.css";
/** OLD VERSION */
import { useInterface } from "./src/components/InterfaceProvider";
import { LegacyChat, LegacyHeader, LegacyPage, LegacySidebar } from "./_legacy/LegacyView";
import LegacyMessages from "./_legacy/LegacyMessages";
import { canSeeSection } from "@/lib/permissions";

const NO_LEGACY_HEADER_ROUTES = new Set(["dashboard", "daily-brief", "reports"]);

export default function DashboardClient({
  user,
  subscription,
  feedbackWidget,
  children,
}: {
  user: User;
  feedbackWidget: React.ReactNode;
  subscription?: CompanySubscriptionState;
  children: React.ReactNode;
}) {
  const [openChat, setOpenChat] = useState(false);
  const pathname = usePathname();
  const interfaceText = useTranslations("InterfaceSwitcher");
  const segment = pathname.split("/")[1] || "";
  /** OLD VERSION */
  const { mode } = useInterface();
  const legacy = mode === "legacy";
  const ActiveSidebar = legacy ? LegacySidebar : Sidebar;
  const ActiveHeader = legacy ? LegacyHeader : Header;
  const ActiveChat = legacy ? LegacyChat : Chat;
  const ActiveMessages = legacy ? LegacyMessages : Fragment;
  const isRedesigned = !legacy && (REDESIGNED_ROUTES as readonly string[]).includes(segment);
  const hideLegacyHeader = !legacy && (isRedesigned || NO_LEGACY_HEADER_ROUTES.has(segment));
  const mobileFallbackClass = legacy || isRedesigned ? "" : getMobileFallbackClass(segment);

  const isOwner = Boolean(user?.id && user?.main_admin_id && user.id === user.main_admin_id);
  const blocked =
    Boolean(subscription && !subscription.hasAccess) &&
    !(isOwner && pathname === "/settings");

  return (
    <UserProvider user={user}>
      <DateProvider>
        <ActiveMessages>
        <MobileFallbackStyles />
        {/* OLD VERSION */}
        <ActiveSidebar user={user} />

        <div
          id={legacy ? "legacy-content" : undefined}
          data-legacy-route={legacy ? segment : undefined}
          className={legacy ? undefined : `${shellStyles.main} ${isRedesigned ? shellStyles.mainRedesigned : ""} ${mobileFallbackClass}`.trim()}
        >
          {!hideLegacyHeader && (
            <ActiveHeader
              user_name={user.name}
              user_role={user.role}
              user_id={user.id}
            />
          )}

          {SIDEBAR_LEGACY_UI.showChat ? (
            <ActiveChat
              class_name="mobile_chat chat"
              openChat={openChat}
              setOpenChat={setOpenChat}
            />
          ) : (
            <div className={shellStyles.hiddenChatSlot} aria-hidden="true" />
          )}

          {blocked ? (
            <div className={shellStyles.subscriptionBlockedWrap}>
              <div className={shellStyles.subscriptionBlockedCard}>
                <h2 className={shellStyles.subscriptionBlockedTitle}>
                  {interfaceText("subscriptionInactiveTitle")}
                </h2>
                <p className={shellStyles.subscriptionBlockedDesc}>
                  {isOwner
                    ? `${subscription?.planName || interfaceText("planFallback")} · ${subscription?.status || interfaceText("statusInactive")}`
                    : interfaceText("contactAdmin")}
                </p>
                {isOwner && (
                  <Link href="/settings" className={shellStyles.subscriptionBlockedAction}>
                    {interfaceText("openSettings")}
                  </Link>
                )}
              </div>
            </div>
          ) : (
            canSeeSection(user, segment) ? (
              legacy ? <LegacyPage>{children}</LegacyPage> : children
            ) : <div role="alert">{interfaceText("accessDenied")}</div>
          )}
          {feedbackWidget}
        </div>
        </ActiveMessages>
      </DateProvider>
    </UserProvider>
  );
}
