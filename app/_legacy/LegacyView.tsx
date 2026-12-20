"use client";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import type { User } from "@/lib/types";
import Sidebar from "./components/Sidebar";
import Header from "./components/Header";
import Chat from "./components/Chat";
import "./styles/base.css";
import "./styles/page-dashboard.css";
import "./styles/page-daily-brief.css";
import "./styles/page-reports.css";
import "./styles/page-brief-history.css";
import "./styles/page-teams-and-roles.css";
import "./styles/page-settings.css";
import "./styles/page-production-dashboard.css";
import "./styles/page-action-tracker.css";
const pages = {
    dashboard: dynamic(() => import("./pages/dashboard/page")),
    "daily-brief": dynamic(() => import("./pages/daily-brief/page")),
    reports: dynamic(() => import("./pages/reports/page")),
    "brief-history": dynamic(() => import("./pages/brief-history/page")),
    "teams-and-roles": dynamic(() => import("./pages/teams-and-roles/page")),
    settings: dynamic(() => import("./pages/settings/page")),
    "production-dashboard": dynamic(() => import("./pages/production-dashboard/page")),
    "action-tracker": dynamic(() => import("./pages/action-tracker/page")),
};
export function LegacySidebar({ user }: {
    user: User;
}) {
    return <Sidebar user={user}/>;
}
export const LegacyHeader = Header;
export const LegacyChat = Chat;
export function LegacyPage({ children }: {
    children: React.ReactNode;
}) {
    const pathname = usePathname();
    const segment = pathname.split("/")[1];
    const Page = pages[segment as keyof typeof pages];
    return Page ? <Page key={pathname}/> : children;
}
