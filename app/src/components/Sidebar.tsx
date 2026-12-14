"use client";

import { usePathname } from 'next/navigation';
import './css/Sidebar.css'
import Link from "next/link";
import { useState, useEffect } from 'react';
import { User } from '@/lib/types';
import Chat from './Chat';
import LanguageSwitcher from './LanguageSwitch';
import { useTranslations } from 'next-intl';
import UserCircle from './UserCircle';
import { signOut } from 'next-auth/react';


export default function Sidebar({ user }: { user: User}) {
  const [companyName, setCompanyName] = useState('');

  const [openChat, setOpenChat] = useState(false);
  useEffect(() => {
    const load = async () => {
      const company_res = await fetch('/api/company');
      if (!company_res.ok) {
        console.error('Error while getting company data.')
        return;
      }
      const company_data = await company_res.json();
      console.log('company_data')
      console.log(company_data)
      setCompanyName(company_data[0]?.name)
    }
    load();
  }, [])
  const pages = [
    {href: 'dashboard', text: 'dashboard', permission_name: 'see_dashboard'},
    {href: 'daily-brief', text: 'daily_brief', permission_name: 'see_brief'},
    {href: 'brief-history', text: 'brief_history', permission_name: 'see_briefs_history'},
    {href: 'reports', text: 'reports', permission_name: 'see_reports_page'},
    {href: 'teams-and-roles', text: 'teams_and_roles', permission_name: 'see_team_roles'},
    {href: 'production-dashboard', text: 'production_dashboard', permission_name: 'see_production_dashboard'},
    {href: 'action-tracker', text: 'action_tracker', permission_name: ''},
    {href: 'settings', text: 'settings', permission_name: 'see_profile_settings'},
  ]

  const pathname = usePathname();
  const selected = pathname.split("/")[1];
  const [mobileShow, setMobileShow] = useState(false)
  const [isMobile, setIsMobile] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const update = () => setIsMobile(window.innerWidth <= 500);

    update();
    window.addEventListener("resize", update);
    setLoading(false)
    return () => window.removeEventListener("resize", update);
  }, []);
  const translation = useTranslations('Sidebar');
  return (
    <div className={selected !== "login" ? "sidebar brief-sidebar" : "display-none"}>
      <div className="brief-sidebar-brand">
        <div className="brief-brand-mark">H</div>
        <span>{companyName}</span>
        <div className="brief-mobile-user"><UserCircle user_name={user.name} size={28} onClick={() => signOut()} /></div>
        <button type="button" className="brief-menu-toggle" aria-label="Menu" aria-expanded={mobileShow} onClick={() => setMobileShow(prev => !prev)}><span /><span /><span /></button>
      </div>
      {!loading && (mobileShow || !isMobile) && <div className="flex brief-nav">
        {pages.filter(page => page.href !== 'settings').map(page => (
          (page.permission_name === '' || user.permissions[page.permission_name] === true) && <div key={page.href}>
            <Link href={`/${page.href}`} onClick={() => {setMobileShow(false); setOpenChat(false)}} className={selected === page.href ? 'selected' : ''} data-img={page.href} data-hover={translation(page.text)} aria-label={translation(page.text)}><h1>{translation(page.text)}</h1></Link>
          </div>
        ))}
        {user.permissions.see_reports_page === true && <div className="brief-scheduling-link"><button type="button" disabled data-img="reports-scheduling" aria-label="Report scheduling" title="Report scheduling"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 3v4m8-4v4M4 11h16"/><rect x="4" y="5" width="16" height="16" rx="2"/></svg></button></div>}
      </div>}
      <div className={"brief-sidebar-bottom" + (mobileShow ? " is-open" : "")}>
        <button type="button" disabled className="brief-collapse" aria-label="Collapse navigation">›</button>
        {user.permissions.see_profile_settings === true && <Link href="/settings" className={selected === "settings" ? "selected" : ""} onClick={() => {setMobileShow(false); setOpenChat(false)}} data-img="settings" data-hover={translation('settings')} aria-label={translation('settings')}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h3m4 0h11M3 12h11m4 0h3M3 18h5m4 0h9"/><circle cx="8" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="10" cy="18" r="2"/></svg></Link>}
        <Chat openChat={openChat} setOpenChat={setOpenChat} />
        <LanguageSwitcher />
        <UserCircle round user_name={user.name} size={32} onClick={() => signOut()} />
      </div>
    </div>
  );
}
