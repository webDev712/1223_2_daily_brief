"use client";

import { usePathname } from "next/navigation";
import Link from "next/link";
import { useState, useEffect, useRef } from "react";
import { switchDemoUser } from "./switchDemoUser";
import { toast } from "sonner";
import { signOut } from "next-auth/react";
import { User } from "@/lib/types";
import { useTranslations } from "next-intl";
import Chat from "./Chat";
import LanguageSwitcher from "./LanguageSwitch";
import { SidebarNavIcon, SidebarIconName } from "./SidebarNavIcons";
import { SIDEBAR_LEGACY_UI } from "./sidebarConfig";
import { fetchCachedJson } from "@/lib/clientCache";
import styles from "./css/Sidebar.module.css";
/** OLD VERSION */
import InterfaceSwitcher from "./InterfaceSwitcher";
import { canSeeSection } from "@/lib/permissions";

interface NavItemConfig {
  href: SidebarIconName & string;
  text: string;
  permission_name: string;
  hiddenByMockup?: boolean;
}

function getInitials(name?: string | null): string {
  const clean = (name || "").trim();
  if (!clean) return "U";
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
  return `${parts[0].charAt(0)}${parts[parts.length - 1].charAt(0)}`.toUpperCase();
}

export default function Sidebar({ user }: { user: User }) {
  const [companyName, setCompanyName] = useState("");
  const [openChat, setOpenChat] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [allowExpandTransition, setAllowExpandTransition] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);

  const [switching, setSwitching] = useState<string | null>(null);
  const avatarMenuRef = useRef<HTMLDivElement>(null);
  const mobileAvatarRef = useRef<HTMLDivElement>(null);

  const pathname = usePathname();
  const selected = pathname.split("/")[1] || "";
  const translation = useTranslations("Sidebar");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("db_sidebar_expanded");
      if (saved === "true") setExpanded(true);
    } catch {}
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const company_data = await fetchCachedJson<{ name?: string }[]>("/api/company", {
          onUpdate: (fresh) => {
            if (active) setCompanyName(fresh[0]?.name || "");
          },
        });
        if (active) setCompanyName(company_data[0]?.name || "");
      } catch {}
    };
    load();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setMobileMenuOpen(false);
    setAvatarMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!avatarMenuOpen && !mobileMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      const inDesktopMenu = avatarMenuRef.current?.contains(target);
      const inMobileMenu = mobileAvatarRef.current?.contains(target);
      if (!inDesktopMenu && !inMobileMenu) {
        setAvatarMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAvatarMenuOpen(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [avatarMenuOpen, mobileMenuOpen]);

  async function switchUser(id: string) {
    if (switching) return;
    setSwitching(id);
    try {
      if (!await switchDemoUser(id)) throw new Error();
      window.location.replace("/");
    } catch {
      setSwitching(null);
      toast.error(translation("switch_user_error"));
    }
  }

  const demoMenu = user.demoUsers && (
    <div className={styles.demoMenu}>
      <span>{translation("switch_user")}</span>
      {user.demoUsers.filter(member => member.id !== user.id).map(member => (
        <button
          key={member.id}
          type="button"
          role="menuitem"
          disabled={Boolean(switching)}
          onClick={() => void switchUser(member.id)}
        >
          <strong>{member.name}</strong>
          <span>{switching === member.id ? translation("switching") : member.role}</span>
        </button>
      ))}
    </div>
  );

  const handleSignOut = async () => {
    try {
      const registration = await navigator.serviceWorker?.getRegistration("/push-worker.js");
      if (registration?.active?.scriptURL === new URL("/push-worker.js", location.origin).href) {
        const subscription = await registration.pushManager.getSubscription();
        await subscription?.unsubscribe();
      }
    } catch {
      console.error("Could not unsubscribe from push notifications");
    }
    await signOut();
  };

  const toggleExpanded = () => {
    setAllowExpandTransition(true);
    setExpanded((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("db_sidebar_expanded", String(next));
      } catch {}
      return next;
    });
  };

  if (selected === "login") {
    return null;
  }

  const primaryPages: NavItemConfig[] = [
    { href: "dashboard", text: "dashboard", permission_name: "see_dashboard" },
    { href: "daily-brief", text: "daily_brief", permission_name: "see_brief" },
    { href: "brief-history", text: "brief_history", permission_name: "see_briefs_history" },
    { href: "reports", text: "reports", permission_name: "see_reports_page" },
    { href: "teams-and-roles", text: "teams_and_roles", permission_name: "see_team_roles" },
    {
      href: "production-dashboard",
      text: "production_dashboard",
      permission_name: "see_production_dashboard",
      hiddenByMockup: !SIDEBAR_LEGACY_UI.showProductionDashboard,
    },
    {
      href: "action-tracker",
      text: "action_tracker",
      permission_name: "",
      hiddenByMockup: !SIDEBAR_LEGACY_UI.showActionTracker,
    },
  ];

  const visiblePrimaryPages = primaryPages.filter(
    (page) => !page.hiddenByMockup && canSeeSection(user, page.href)
  );
  const canSeeSettings = canSeeSection(user, "settings");

  const homeHref = visiblePrimaryPages[0] ? `/${visiblePrimaryPages[0].href}` : "/daily-brief";
  const brandLetter = (companyName.trim().charAt(0) || "D").toUpperCase();
  const displayBrandName = companyName.trim() || "Daily Brief";
  const userInitials = getInitials(user?.name);
  const userRoleLabel = user?.role || "";

  const handleNavClick = () => {
    setTimeout(() => setOpenChat(false), 400);
    setMobileMenuOpen(false);
  };

  return (
    <>
      <aside
        className={`${styles.sidebar} ${expanded ? styles.sidebarExpanded : ""} ${allowExpandTransition ? styles.sidebarAnimate : ""}`}
        aria-label={translation("primary_navigation")}
      >
        <Link href={homeHref} className={styles.brandLink} title={displayBrandName}>
          <span className={styles.logoTile}>{brandLetter}</span>
          {expanded && <span className={styles.brandName}>{displayBrandName}</span>}
        </Link>

        <nav className={styles.navGroup}>
          {visiblePrimaryPages.map((page) => {
            const label = translation(page.text);
            const isSelected = selected === page.href;
            return (
              <Link
                key={page.href}
                href={`/${page.href}`}
                onClick={handleNavClick}
                aria-label={label}
                aria-current={isSelected ? "page" : undefined}
                className={`${styles.navItem} ${isSelected ? styles.navItemActive : ""}`}
              >
                <SidebarNavIcon name={page.href} className={styles.navIcon} />
                {expanded ? (
                  <span key="label" className={styles.navLabel}>{label}</span>
                ) : (
                  <span key="tooltip" className={styles.tooltip} role="tooltip">
                    {label}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        <div className={styles.spacer} />

        <button
          type="button"
          onClick={toggleExpanded}
          className={styles.navItem}
          aria-expanded={expanded}
          aria-label={expanded ? translation("collapse") : translation("expand")}
        >
          <SidebarNavIcon
            name="expand"
            className={`${styles.navIcon} ${expanded ? styles.expandIconRotated : ""}`}
          />
          {expanded ? (
            <span key="label" className={styles.navLabel}>{translation("collapse")}</span>
          ) : (
            <span key="tooltip" className={styles.tooltip} role="tooltip">
              {translation("expand")}
            </span>
          )}
        </button>

        {(SIDEBAR_LEGACY_UI.showChat || SIDEBAR_LEGACY_UI.showLanguageSwitcher) && (
          <div className={styles.legacyControls}>
            {SIDEBAR_LEGACY_UI.showChat && (
              <Chat openChat={openChat} setOpenChat={setOpenChat} expanded={expanded} variant="sidebar" />
            )}
            {SIDEBAR_LEGACY_UI.showLanguageSwitcher && (
              <LanguageSwitcher expanded={expanded} variant="sidebar" />
            )}
          </div>
        )}

        <div className={styles.bottomGroup}>
          {/* OLD VERSION */}
          <InterfaceSwitcher className={styles.navItem} iconClassName={styles.navIcon} labelClassName={styles.navLabel} tooltipClassName={styles.tooltip} showLabel={expanded} />

          {canSeeSettings && (
            <Link
              href="/settings"
              onClick={handleNavClick}
              aria-label={translation("settings")}
              aria-current={selected === "settings" ? "page" : undefined}
              className={`${styles.navItem} ${selected === "settings" ? styles.navItemActive : ""}`}
            >
              <SidebarNavIcon name="settings" className={styles.navIcon} />
              {expanded ? (
                <span key="label" className={styles.navLabel}>{translation("settings")}</span>
              ) : (
                <span key="tooltip" className={styles.tooltip} role="tooltip">
                  {translation("settings")}
                </span>
              )}
            </Link>
          )}

          <div className={styles.avatarWrapper} ref={avatarMenuRef}>
            <button
              type="button"
              onClick={() => setAvatarMenuOpen((prev) => !prev)}
              className={styles.avatarBtn}
              aria-haspopup="menu"
              aria-expanded={avatarMenuOpen}
              aria-label={user?.name || translation("account")}
            >
              <span className={styles.avatarCircle}>{userInitials}</span>
              {expanded && (
                <span className={styles.avatarMeta}>
                  <span className={styles.avatarName}>{user?.name}</span>
                  {userRoleLabel && <span className={styles.avatarRole}>{userRoleLabel}</span>}
                </span>
              )}
            </button>

            {avatarMenuOpen && (
              <div className={styles.avatarMenu} role="menu">
                <div className={styles.avatarMenuHeader}>
                  <span className={styles.avatarMenuName}>{user?.name}</span>
                  {userRoleLabel && <span className={styles.avatarMenuRole}>{userRoleLabel}</span>}
                </div>
                {demoMenu}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { void handleSignOut(); }}
                  className={styles.avatarMenuSignOut}
                >
                  <SidebarNavIcon name="logout" className={styles.navIcon} />
                  <span>{translation("sign_out")}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </aside>

      <header className={styles.mobileTopBar}>
        <Link href={homeHref} className={styles.mobileLogoTile} aria-label={displayBrandName}>
          {brandLetter}
        </Link>
        <Link href={homeHref} className={styles.mobileBrandName}>
          {displayBrandName}
        </Link>
        {/* OLD VERSION */}
        <InterfaceSwitcher className={styles.mobileIconBtn} iconClassName={styles.navIcon} />

        {SIDEBAR_LEGACY_UI.showMobileNotificationsSlot && (
          <button type="button" className={styles.mobileIconBtn} aria-label={translation("notifications")}>
            <SidebarNavIcon name="notifications" className={styles.navIcon} />
          </button>
        )}

        <div className={styles.mobileAvatarWrapper} ref={mobileAvatarRef}>
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              setAvatarMenuOpen((prev) => !prev);
            }}
            className={styles.mobileAvatarBtn}
            aria-label={user?.name || translation("account")}
          >
            {userInitials}
          </button>

          {avatarMenuOpen && (
            <div className={styles.mobileAvatarMenu} role="menu">
              <div className={styles.avatarMenuHeader}>
                <span className={styles.avatarMenuName}>{user?.name}</span>
                {userRoleLabel && <span className={styles.avatarMenuRole}>{userRoleLabel}</span>}
              </div>
              {demoMenu}
              <button
                type="button"
                role="menuitem"
                onClick={() => { void handleSignOut(); }}
                className={styles.avatarMenuSignOut}
              >
                <SidebarNavIcon name="logout" className={styles.navIcon} />
                <span>{translation("sign_out")}</span>
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            setAvatarMenuOpen(false);
            setMobileMenuOpen((prev) => !prev);
          }}
          className={styles.mobileIconBtn}
          aria-expanded={mobileMenuOpen}
          aria-label={translation("menu")}
        >
          <SidebarNavIcon name={mobileMenuOpen ? "close" : "menu"} className={styles.navIcon} />
        </button>
      </header>

      {mobileMenuOpen && (
        <nav className={styles.mobileDrawer} aria-label={translation("mobile_navigation")}>
          {visiblePrimaryPages.map((page) => {
            const label = translation(page.text);
            const isSelected = selected === page.href;
            return (
              <Link
                key={page.href}
                href={`/${page.href}`}
                onClick={handleNavClick}
                aria-current={isSelected ? "page" : undefined}
                className={`${styles.mobileNavItem} ${isSelected ? styles.mobileNavItemActive : ""}`}
              >
                <SidebarNavIcon name={page.href} className={styles.navIcon} />
                <span>{label}</span>
              </Link>
            );
          })}

          {canSeeSettings && (
            <>
              <div className={styles.mobileDrawerDivider} />
              <Link
                href="/settings"
                onClick={handleNavClick}
                aria-current={selected === "settings" ? "page" : undefined}
                className={`${styles.mobileNavItem} ${selected === "settings" ? styles.mobileNavItemActive : ""}`}
              >
                <SidebarNavIcon name="settings" className={styles.navIcon} />
                <span>{translation("settings")}</span>
              </Link>
            </>
          )}

          {(SIDEBAR_LEGACY_UI.showChat || SIDEBAR_LEGACY_UI.showLanguageSwitcher) && (
            <>
              <div className={styles.mobileDrawerDivider} />
              {SIDEBAR_LEGACY_UI.showChat && <Chat openChat={openChat} setOpenChat={setOpenChat} variant="drawer" />}
              {SIDEBAR_LEGACY_UI.showLanguageSwitcher && <LanguageSwitcher variant="drawer" />}
            </>
          )}

          <div className={styles.mobileDrawerDivider} />
          <button
            type="button"
            onClick={() => { void handleSignOut(); }}
            className={styles.mobileSignOutBtn}
          >
            <SidebarNavIcon name="logout" className={styles.navIcon} />
            <span>{translation("sign_out")}</span>
          </button>
        </nav>
      )}
    </>
  );
}
