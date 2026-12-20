'use client';
import ScheduleSettings from "../../components/ScheduleSettings";
import { canEditOwnProfile, canManageConfiguration } from "@/lib/permissions";
import { interfaceFetch as fetch } from "@/lib/interfaceRequests";
import Loader from '@/app/_legacy/components/Loader';
import { useState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { User, CompanyToDisplay, Plan } from '@/lib/types';
import UserCircle from '@/app/_legacy/components/UserCircle';
import { getRoles } from '@/lib/config';
import generatePhoneNumber from '@/lib/phone';
import { toast } from 'sonner';
import capitalize from '@/lib/text';
import { format } from 'date-fns';
;
export default function Settings() {
    const t = useTranslations('settings');
    const strong = (chunks: React.ReactNode) => <strong>{chunks}</strong>;
    const [user, setUser] = useState<User | null>();
    const [loading, setLoading] = useState(true);
    const [reload, setReload] = useState(0);
    const [showSubmitArchive, setShowSubmitArchive] = useState(false);
    const [dataChanged, setDataChanged] = useState(false);
    const [company, setCompany] = useState<CompanyToDisplay>();
    const [showAssignAnotherAdmin, setShowAssignAnotherAdmin] = useState(false);
    const [users, setUsers] = useState<User[]>([]);
    const [selectedNewAdmin, setSelectedNewAdmin] = useState<string>();
    const [plans, setPlans] = useState<Plan[]>();
    const [companyName, setCompanyName] = useState<string>();
    const [smrtApiKey, setSmrtApiKey] = useState('');
    const [invenasset, setInvenasset] = useState<{
        configured: boolean;
        connection: {
            company_name: string;
            active: boolean;
        } | null;
    } | null>(null);
    const [invenassetBusy, setInvenassetBusy] = useState(false);
    const [invenassetError, setInvenassetError] = useState(false);
    const [allowSave, setAllowSave] = useState(false);
    const [subscriptionInfo, setSubscriptionInfo] = useState<{
        billingExempt: boolean;
        status: string;
        cancelAtPeriodEnd: boolean;
        dateTo: string | null;
        planName: string | null;
        isOwner: boolean;
    } | null>(null);
    const [billingBusy, setBillingBusy] = useState(false);
    const isManager = !!user && canManageConfiguration(user);
    const canEditProfile = !!user && canEditOwnProfile(user);
    useEffect(() => {
        if (!user?.id || !isManager)
            return;
        const controller = new AbortController();
        async function loadConnection() {
            try {
                const response = await fetch('/api/integrations/invenasset', { signal: controller.signal, cache: 'no-store' });
                if (!response.ok)
                    throw new Error('connection_unavailable');
                setInvenasset(await response.json());
                setInvenassetError(false);
            }
            catch {
                if (!controller.signal.aborted)
                    setInvenassetError(true);
            }
        }
        loadConnection();
        return () => controller.abort();
    }, [user?.id, isManager, reload]);
    useEffect(() => {
        const url = new URL(window.location.href);
        const result = url.searchParams.get('invenasset');
        if (!['connected', 'cancelled', 'error'].includes(result || ''))
            return;
        setSelectedSettings('data');
        if (result === 'connected')
            toast.success(t('invenasset.connected'));
        if (result === 'error')
            toast.error(t('invenasset.error'));
        url.searchParams.delete('invenasset');
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    }, [t]);
    const connectInvenasset = async () => {
        setInvenassetBusy(true);
        try {
            const response = await fetch('/api/integrations/invenasset', { method: 'POST', signal: AbortSignal.timeout(20000) });
            const result = await response.json();
            if (!response.ok || !result.url)
                throw new Error('connection_failed');
            window.location.assign(result.url);
        }
        catch {
            toast.error(t('invenasset.error'));
            setInvenassetBusy(false);
        }
    };
    const disconnectInvenasset = async () => {
        setInvenassetBusy(true);
        try {
            const response = await fetch('/api/integrations/invenasset', { method: 'DELETE', signal: AbortSignal.timeout(20000) });
            if (!response.ok)
                throw new Error('disconnect_failed');
            setInvenasset({ configured: true, connection: null });
            toast.success(t('invenasset.disconnected'));
        }
        catch {
            toast.error(t('invenasset.error'));
        }
        finally {
            setInvenassetBusy(false);
        }
    };
    const changeUser = (user: User) => {
        if (dataChanged === false)
            setDataChanged(true);
        setUser(user);
    };
    useEffect(() => {
        async function load() {
            setLoading(true);
            const me_res = await fetch("/api/me");
            const me_user = await me_res.json();
            setUser(me_user);
            const company_res = await fetch('/api/company');
            const company_data = await company_res.json();
            console.log('company_data');
            console.log(company_data);
            const users_res = await fetch('/api/users');
            let users_data = await users_res.json();
            users_data = users_data.sort((a: User, b: User) => b.user_role.localeCompare(a.user_role));
            const billings_res = await fetch('/api/billing');
            const billings_data = await billings_res.json();
            setSubscriptionInfo(billings_res.ok ? billings_data : null);
            setUsers(users_data);
            setCompany(company_data[0]);
            setCompanyName(company_data[0].name);
            setSelectedNewAdmin(company_data[0].main_admin_id);
            setAllowSave(false);
            setLoading(false);
        }
        load();
    }, [reload]);
    const handleSubscriptionAction = async (action: 'cancel' | 'resume') => {
        if (billingBusy)
            return;
        setBillingBusy(true);
        try {
            const res = await fetch('/api/billing', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action }),
            });
            const data = await res.json();
            if (!res.ok) {
                toast.error(data.error || 'Failed to update subscription');
                return;
            }
            if (data.url) {
                window.location.href = data.url;
                return;
            }
            setSubscriptionInfo(data);
            toast.success(action === 'cancel' ? 'Subscription will end after current period' : 'Subscription resumed');
            window.location.reload();
        }
        catch {
            toast.error('Failed to update subscription');
        }
        finally {
            setBillingBusy(false);
        }
    };
    const saveUser = () => {
        setLoading(true);
        fetch('/api/user', { method: 'PATCH', headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...user, department: user?.department_id ?? null, archived: false }) }).then(res => {
            if (res.status === 200) {
                setReload(prev => prev + 1);
                toast.success(t('toast.userSaved'));
            }
            else {
                toast.error(t('toast.userSaveError'));
            }
            setLoading(false);
            setDataChanged(false);
        });
    };
    const [selectedSettings, setSelectedSettings] = useState('my');
    const archiveUserAccount = (user: User | null | undefined) => {
        if (!user)
            return;
        fetch('/api/user', { method: 'PATCH', headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...user, department: user.department_id ?? null, archived: true }) }).then(res => {
            if (res.status === 200) {
                toast.success(t('toast.accountArchived'));
                setTimeout(() => { window.location.href = "/landing"; }, 5000);
            }
        });
    };
    const sendCompany = async (company: CompanyToDisplay | undefined) => {
        if (!company)
            return;
        setShowAssignAnotherAdmin(false);
        setLoading(true);
        const company_res = await fetch('/api/company', {
            method: "PATCH",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify(company)
        });
        if (!company_res.ok) {
            toast.error(t('toast.companySaveError'));
            setLoading(false);
            return;
        }
        setReload(prev => prev + 1);
    };
    const saveIntegration = async () => {
        const trimmed = smrtApiKey.trim();
        if (!trimmed)
            return;
        setLoading(true);
        const company_res = await fetch('/api/company', {
            method: "PATCH",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({ smrt_api_key: trimmed })
        });
        if (!company_res.ok) {
            toast.error(t('toast.companySaveError'));
            setLoading(false);
            return;
        }
        setSmrtApiKey('');
        setReload(prev => prev + 1);
    };
    return (<div className={"settings"}>
      {showSubmitArchive && (<div className={'confirm'}>
          <div>
            <h1>{t('archive.title')}</h1>
            <p>{t.rich('archive.warning', { strong })}</p>
            <p>{t('archive.managerOnly')}</p>
            <div>
              <div className={'button-w-bl'} onClick={() => { setShowSubmitArchive(false); }}>{t('common.cancel')}</div>
              <div className={'button-d-bl'} onClick={() => archiveUserAccount(user)}>{t('archive.confirmButton')}</div>
            </div>
          </div>
        </div>)}
      
      
      
      

      {loading || !user ?
            (<Loader></Loader>)
            : (<div>
            <div>
              <div data-img="bell" className={selectedSettings === 'my' ? 'selected' : ''} onClick={() => { setSelectedSettings('my'); }}>{t('tabs.myProfile')}</div>
              {company?.main_admin_id === user.id && (<div data-img="house" className={selectedSettings === 'company' ? 'selected' : ''} onClick={() => { setSelectedSettings('company'); }}>{t('tabs.company')}</div>)}
              {(user.permissions.see_app_settings || isManager) && (<div data-img="shield" className={selectedSettings === 'data' ? 'selected' : ''} onClick={() => { setSelectedSettings('data'); }}>{t('tabs.dataSecurity')}</div>)}
              {canManageConfiguration(user) && (<div data-img="lists" className={selectedSettings === 'lists' ? 'selected' : ''} onClick={() => { setSelectedSettings('lists'); }}>{t('tabs.lists')}</div>)}
            </div>
            {selectedSettings === 'my' && (<div className={'my'}>
                <div>
                  <UserCircle user_name={user.name} size={100}/>
                  <div>
                    <div className={'schmall'}>
                      <UserCircle user_name={user.name} size={40}/>
                      <div className={"rr-mask"}>{user.name}</div>
                    </div>
                    <div>{getRoles(user.role)}</div>
                    <div className={"rr-mask"}>{user.email}</div>
                  </div>
                </div>
                <div>
                  <div>
                    <div>{t('profile.personalInformation')}</div>
                    <div className={dataChanged && canEditProfile ? "button-d-bl-sm" : "button-d-bl-sm d"} onClick={() => {
                        if (!dataChanged || !canEditProfile) {
                            return;
                        }
                        saveUser();
                    }}>{t('common.saveChanges')}</div>
                  </div>
                  <div>
                    <label>
                      <span>{t('profile.fullName')}</span>
                      <input className={canEditProfile ? 'rr-private' : 'd rr-private'} disabled={!canEditProfile} type="text" value={user.name} onChange={(e) => changeUser({ ...user, name: e.target.value })}/>
                    </label>
                    <label>
                      <span>{t('profile.role')}</span>
                      <input type="text" className={'d'} value={getRoles(user.role)} onChange={() => { }} disabled/>
                    </label>
                    <label>
                      <span>{t('profile.email')}</span>
                      <input className={canEditProfile ? 'rr-private' : 'd rr-private'} disabled={!canEditProfile} type="text" value={user.email} onChange={(e) => changeUser({ ...user, email: e.target.value })}/>
                    </label>
                    <label>
                      <span>{t('profile.phone')}</span>
                      <input className={canEditProfile ? '' : 'd'} type="tel" inputMode="tel" placeholder={t('profile.phonePlaceholder')} value={user?.phone ?? ''} disabled={!canEditProfile} onChange={(e) => {
                        changeUser({
                            ...user,
                            phone: generatePhoneNumber(e.target.value),
                        });
                    }}/>                    
                    </label>
                    <label>
                      <span>{t('profile.department')}</span>
                      <input type="text" className={'d'} value={user.department ?? ''} onChange={() => { }} disabled/>
                    </label>
                  </div>
                </div>
                <div>
                  <div>
                    <div>{t('profile.dangerZone')}</div>
                    <div>{t('profile.dangerDescription')}</div>
                  </div>
                  <div className={user.permissions.edit_profile_settings ? 'button-w-r-sm' : 'button-w-r-sm d'} onClick={() => {
                        if (!user.permissions.edit_profile_settings)
                            return;
                        setShowSubmitArchive(true);
                    }}>{t('profile.archiveButton')}</div>
                </div>
                
              </div>)}
            {selectedSettings === 'company' && (<div className={'company'}>
                <h1>{t('company.title')}</h1>
                <p>{t('company.description')}</p>
                {company && (<div>
                    <div>
                      <div>
                        <h2>{t('company.mainAdminOf', { company: companyName ?? '' })}</h2>
                        <div className={'flex'}>
                          <UserCircle user_name={company.admin_name || t('company.defaultAdmin')} size={30}></UserCircle>
                          <div className={"rr-mask"}>{company.admin_name}</div>
                          <div className={'button-d-bl-sm'} onClick={() => { setShowAssignAnotherAdmin(true); }}>{t('company.assignAdmin')}</div>
                        </div>
                      </div>
                      <div className={'company-data'}>
                        <div>
                          <div>{t('company.companyData')}</div>
                          <div className={allowSave ? "button-d-bl-sm" : "button-d-bl-sm d"} onClick={() => {
                            if (allowSave)
                                sendCompany(company);
                        }}>{t('common.saveChanges')}</div>
                        </div>
                        <div>
                          <label>
                            <span>{t('company.name')}</span>
                            <input type="text" value={company.name} onChange={(e) => { setCompany({ ...company, name: e.target.value }); setAllowSave(true); }}/>
                          </label>
                          <label>
                            <span>{t('company.plan')}</span>
                            <input className={"plan"} type="text" value={company.plan_name} onChange={() => { }} disabled/>
                          </label>
                          <label>
                            <span>{t('company.createdAt')}</span>
                            <input type="text" value={format(new Date(company.created_at), 'MM-dd-yyyy')} disabled className={'d'} onChange={() => { }}/>
                          </label>
                        </div>
                      </div>
                    </div>
                    <div className={'company-data'}>
                      <div>
                        <div>Subscription</div>
                        {subscriptionInfo && !subscriptionInfo.billingExempt && subscriptionInfo.isOwner && (subscriptionInfo.status === 'active' || subscriptionInfo.status === 'trialing' ? (subscriptionInfo.cancelAtPeriodEnd ? (<button type='button' className={'button-d-bl-sm'} disabled={billingBusy} onClick={() => handleSubscriptionAction('resume')}>
                                {billingBusy ? '...' : 'Resume Subscription'}
                              </button>) : (<button type='button' className={'button-w-r-sm'} disabled={billingBusy} onClick={() => handleSubscriptionAction('cancel')}>
                                {billingBusy ? '...' : 'Cancel Subscription'}
                              </button>)) : (<button type='button' className={'button-d-bl-sm'} disabled={billingBusy} onClick={() => handleSubscriptionAction('resume')}>
                              {billingBusy ? '...' : 'Resume Subscription'}
                            </button>))}
                      </div>
                      <div>
                        <label>
                          <span>Plan</span>
                          <input type="text" className={'d'} value={subscriptionInfo?.planName || company.plan_name || '—'} onChange={() => { }} disabled/>
                        </label>
                        <label>
                          <span>Status</span>
                          <input type="text" className={'d'} value={!subscriptionInfo
                            ? '—'
                            : subscriptionInfo.billingExempt
                                ? 'Exempt'
                                : subscriptionInfo.cancelAtPeriodEnd && (subscriptionInfo.status === 'active' || subscriptionInfo.status === 'trialing')
                                    ? `Cancels on ${subscriptionInfo.dateTo || 'period end'}`
                                    : subscriptionInfo.status === 'active'
                                        ? 'Active'
                                        : subscriptionInfo.status === 'trialing'
                                            ? 'Trial'
                                            : subscriptionInfo.status === 'canceled'
                                                ? 'Canceled'
                                                : subscriptionInfo.status === 'past_due'
                                                    ? 'Past due'
                                                    : 'No subscription'} onChange={() => { }} disabled/>
                        </label>
                      </div>
                    </div>
                  </div>)}
              </div>)}
            {selectedSettings === 'data' && (<div className={'data'}>
                <h1>{t('data.title')}</h1>
                <p>{t('data.description')}</p>
                {isManager && (<div className={'company-data'}>
                    <div>
                      <div>{t('data.integration')}</div>
                      <div className={smrtApiKey.trim() ? "button-d-bl-sm" : "button-d-bl-sm d"} onClick={() => {
                            if (smrtApiKey.trim())
                                saveIntegration();
                        }}>{t('common.saveChanges')}</div>
                    </div>
                    <div>
                      <label>
                        <span>{t('company.smrtApiKey')}</span>
                        <input type="password" value={smrtApiKey} autoComplete="new-password" placeholder={t('company.smrtApiKeyPlaceholder')} onChange={(e) => setSmrtApiKey(e.target.value)}/>
                      </label>
                      <div className={'invenasset-connection'}>
                        <div className={'invenasset-info'}>
                          <div>InvenAsset</div>
                          {invenasset?.connection && <div>{invenasset.connection.company_name}</div>}
                          <p>{invenassetError ? t('invenasset.error')
                            : !invenasset ? t('invenasset.loading')
                                : !invenasset.configured ? t('invenasset.notConfigured')
                                    : invenasset.connection ? t(invenasset.connection.active ? 'invenasset.connected' : 'invenasset.inactive')
                                        : t('invenasset.description')}</p>
                        </div>
                        <div className={'invenasset-actions'}>
                          {!invenasset?.connection?.active && (<button type='button' className={'invenasset-connect'} disabled={!invenasset?.configured || invenassetBusy || invenassetError} onClick={connectInvenasset}>
                              <img src='/invenasset-logo.svg' alt='' width={22} height={22}/>
                              {t(invenasset?.connection ? 'invenasset.reconnect' : 'invenasset.connect')}
                            </button>)}
                          {invenasset?.connection && (<button type='button' className={'button-w-r-sm'} disabled={invenassetBusy} onClick={disconnectInvenasset}>{t('invenasset.disconnect')}</button>)}
                        </div>
                      </div>
                    </div>
                  </div>)}
                <div>
                  <div>{t('data.exportData')}</div>
                  <div>
                    <div>
                      <div>{t('data.exportAllBriefs')}</div>
                      <div>{t('data.exportAllBriefsDescription')}</div>
                    </div>
                    <div className={'button-d-bl-sm d'}>{t('data.exportCsv')}</div>
                    <div className={'button-d-bl-sm d'} style={{ display: 'none' }}>{t('data.exportPdf')}</div>
                  </div>
                </div>
                <div>
                  <div>{t('data.dangerZone')}</div>
                  <div>
                    <div>
                      <div>{t('data.deleteHistory')}</div>
                      <div>{t('data.deleteHistoryDescription')}</div>
                    </div>
                    <div className={'button-w-r-sm d'}>{t('data.deleteHistoryButton')}</div>
                  </div>
                </div>
              </div>)}
            {selectedSettings === 'lists' && <ScheduleSettings />}
          </div>)}
        {showAssignAnotherAdmin && (<div className={'confirm'}>
            <div>
              <h1>{t('assignAdmin.title')}</h1>
              <div>
                {users.map((user: User) => {
                return (<label key={`assign_another_user_${user.id}`}>
                      <input type='radio' checked={user.id === selectedNewAdmin} onChange={(e) => setSelectedNewAdmin(user.id)} name='select-another-admin'/>
                      <div><span className={"rr-mask"}>{user.name}</span> ({capitalize(user.user_role)})</div>
                    </label>);
            })}
              </div>
              <div>
                <div className={'button-w-bl'} onClick={() => { setShowAssignAnotherAdmin(false); }}>{t('common.close')}</div>
                <div className={'button-d-bl'} onClick={() => {
                if (selectedNewAdmin && company)
                    sendCompany({ ...company, main_admin_id: selectedNewAdmin });
            }}>{t('common.confirm')}</div>
              </div>
            </div>
          </div>)}
    </div>);
}
