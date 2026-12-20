"use client";
import { interfaceFetch as fetch } from "@/lib/interfaceRequests";
import UserCircle from '@/app/_legacy/components/UserCircle';
import Loader from '@/app/_legacy/components/Loader';
import { useEffect, useState } from 'react';
import { Department, Permission, SavedBrief, SelectedPermission, User, Role } from '@/lib/types';
import { format } from "date-fns";
import { toast } from 'sonner';
import generatePhoneNumber from '@/lib/phone';
import { getPermissions } from '@/lib/config';
import capitalize, { randomEmployeeID } from '@/lib/text';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
export default function TeamsAndRoles() {
    const t = useTranslations('TeamsAndRoles');
    const [loading, setLoading] = useState(true);
    const [me_user, setUser] = useState<User>();
    const [users, setUsers] = useState<User[]>([]);
    const [archivedVisibility, setArchivedVisibility] = useState<boolean | null>(null);
    const [departments, setDeparments] = useState<Department[]>([]);
    const [briefs, setBriefs] = useState<SavedBrief[]>([]);
    const [roles, setRoles] = useState<Role[]>();
    const [selectedPermissionsNewRole, setSelectedPermissionsNewRole] = useState<SelectedPermission[]>();
    const [showConfirmDelete, setShowConfirmDelete] = useState(false);
    const [showConfirmGiveAccess, setShowConfirmGiveAccess] = useState(false);
    const [showAddRoleForm, setShowAddRoleForm] = useState(false);
    const [showEditRoleForm, setShowEditRoleForm] = useState(false);
    const [roleToEdit, setRoleToEdit] = useState<Role | null>(null);
    const [showAddUser, setShowAddUser] = useState(false);
    const [userToEdit, setUserToEdit] = useState<User | null>(null);
    const [userFormBusy, setUserFormBusy] = useState(false);
    const [showConfirmDeleteRole, setShowConfirmDeleteRole] = useState(false);
    const [userToDelete, setUserToDelete] = useState<User | null>(null);
    const [roleToDelete, setRoleToDelete] = useState<Role | null>(null);
    const [reload, setReload] = useState(0);
    const permissions = getPermissions();
    const isOwner = !!me_user && me_user.id === me_user.main_admin_id;
    const canEditUsers = isOwner || !!me_user?.permissions.add_users;
    const archiveUser = (user: User | null) => {
        if (user === null)
            return;
        fetch("/api/user", {
            method: "PATCH",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({ ...user, department: user.department_id ?? null, archived: true }),
        }).then(res => {
            if (res.status === 200) {
                toast.success(t('toasts.archivedUser', { name: user.name }), { className: "rr-mask" });
                setReload(prev => prev + 1);
                setShowConfirmDelete(false);
            }
            else {
                toast.error(t('toasts.errorEditingUser'));
            }
        });
    };
    const deleteRole = (role: Role | null) => {
        if (role === null)
            return;
        fetch("/api/role", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify(role) })
            .then(res => {
            if (res.status === 200) {
                toast.success(t('toasts.deletedRole', { name: role.name }));
                setReload(prev => prev + 1);
                setShowConfirmDeleteRole(false);
            }
            else if (res.status === 409) {
                toast.info(t('toasts.changeRolesBeforeDelete'));
            }
            else {
                toast.error(t('toasts.errorEditingRole'));
            }
        });
    };
    const addUser = async () => {
        if (userFormBusy)
            return;
        const user = {
            email: (document.getElementById('email') as HTMLInputElement)?.value || '',
            name: (document.getElementById('name') as HTMLInputElement)?.value || '',
            user_role: (document.getElementById('role') as HTMLInputElement)?.value || '',
            lead_letter: (document.getElementById('letter') as HTMLInputElement)?.value || '',
            phone: (document.getElementById('phone') as HTMLInputElement)?.value || '',
            department_id: (document.getElementById('department') as HTMLInputElement)?.value || '',
        };
        setUserFormBusy(true);
        try {
            const res = await fetch("/api/user", {
                method: userToEdit ? "PUT" : "POST",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify(userToEdit ? { ...user, id: userToEdit.id, role_id: user.user_role } : user),
            });
            if (res.status === 200) {
                toast.success(userToEdit ? t('toasts.userSaved') : t('toasts.addedUser', { name: user.name }), userToEdit ? undefined : { className: "rr-mask" });
                setReload(prev => prev + 1);
                setShowAddUser(false);
                setUserToEdit(null);
            }
            else {
                const body = await res.json();
                toast.error(t(body.error_translation_key || 'toasts.errorSavingUser'));
            }
        }
        catch {
            toast.error(t('toasts.errorSavingUser'));
        }
        finally {
            setUserFormBusy(false);
        }
    };
    const resendInvite = async () => {
        if (!userToEdit || userFormBusy)
            return;
        setUserFormBusy(true);
        try {
            const res = await fetch("/api/user", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id: userToEdit.id, resend_invite: true }),
            });
            if (res.ok)
                toast.success(t('toasts.invitationSent'));
            else
                toast.error(t('toasts.errorSendingInvitation'));
        }
        catch {
            toast.error(t('toasts.errorSendingInvitation'));
        }
        finally {
            setUserFormBusy(false);
        }
    };
    const updateUser = (userToUpdate: User) => {
        if (userToUpdate.role_id !== roles?.find((el: Role) => el.name === userToUpdate.user_role)?.id)
            userToUpdate.selectedAnotherRole = true;
        else
            userToUpdate.selectedAnotherRole = false;
        if (userToUpdate.newDepartment !== undefined) {
            if (userToUpdate.newDepartment !== (userToUpdate.department_id ?? '')) {
                userToUpdate.selectedAnotherDepartment = true;
                userToUpdate.department = userToUpdate.newDepartment;
            }
            else {
                userToUpdate.selectedAnotherDepartment = false;
            }
            userToUpdate.newDepartment = undefined;
        }
        setUsers((prev: User[]) => prev.map((user: User) => {
            return user.id === userToUpdate.id ? userToUpdate : user;
        }));
    };
    const saveUser = (user: User) => {
        setLoading(true);
        fetch('/api/user', { method: 'PATCH', headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...user }) }).then(res => {
            if (res.status === 200) {
                setReload(prev => prev + 1);
                toast.success(t('toasts.userSaved'));
            }
            else {
                toast.error(t('toasts.errorSavingUser'));
            }
            setReload(prev => prev + 1);
        });
    };
    const addRole = () => {
        if (selectedPermissionsNewRole?.filter((permission: SelectedPermission) => permission.selected === true).length === 0) {
            toast.error(t('toasts.selectPermission'));
            return;
        }
        const role = {
            name: (document.getElementById('new_role') as HTMLInputElement)?.value || '',
            permissions: selectedPermissionsNewRole,
        };
        fetch("/api/role", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify(role),
        }).then(res => {
            if (res.status === 200) {
                toast.success(t('toasts.addedRole', {
                    name: role.name,
                    count: role.permissions?.filter((permission: SelectedPermission) => permission.selected === true).length ?? 0,
                }));
                setReload(prev => prev + 1);
                setShowAddRoleForm(false);
            }
        });
    };
    const editRole = () => {
        const role = {
            id: roleToEdit?.id,
            name: roleToEdit?.name,
            permissions: selectedPermissionsNewRole,
        };
        fetch("/api/role", {
            method: "PATCH",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify(role),
        }).then(res => {
            if (res.status === 200) {
                toast.success(t('toasts.editedRole', {
                    name: role.name ?? '',
                    count: role.permissions?.filter((permission: SelectedPermission) => permission.selected === true).length ?? 0,
                }));
                setReload(prev => prev + 1);
                setShowEditRoleForm(false);
            }
        });
    };
    const updateRole = (roleToUpdate: Role) => {
        setRoles(prev => prev?.map((role: Role) => role.id === roleToUpdate.id ? roleToUpdate : role));
    };
    const giveUserAccess = (user: User | null) => {
        if (user === null)
            return;
        fetch("/api/user", {
            method: "PATCH",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({ ...user, department: user.department_id ?? null, archived: false }),
        }).then(res => {
            if (res.status === 200) {
                toast.success(t('toasts.userHasAccess', { name: user.name }), { className: "rr-mask" });
                setReload(prev => prev + 1);
                setShowConfirmGiveAccess(false);
            }
        });
    };
    const changePermissions = (updatedPermission: SelectedPermission) => {
        setSelectedPermissionsNewRole((prev) => (prev ?? []).map((permission) => permission.id === updatedPermission.id ? updatedPermission : permission));
    };
    useEffect(() => {
        async function load() {
            setLoading(true);
            const me_res = await fetch("/api/me");
            const me_user = await me_res.json();
            setUser(me_user);
            setSelectedPermissionsNewRole(permissions.map((permission: Permission) => { return { ...permission, selected: false }; }));
            const daysAgo = new Date();
            daysAgo.setDate(daysAgo.getDate() - 7);
            const dateStringFrom = format(daysAgo, "yyyy-MM-dd");
            const dateStringTo = format(new Date(), "yyyy-MM-dd");
            const briefs_res = await fetch(`/api/brief_history?date_from=${dateStringFrom}&date_to=${dateStringTo}`);
            if (!briefs_res.ok) {
                console.error("Failed to load brief history");
                setLoading(false);
                return;
            }
            const briefs_data = await briefs_res.json();
            setBriefs(briefs_data);
            const users_res = await fetch("/api/users");
            let users_data = await users_res.json();
            users_data = await users_data.sort((a: User, b: User) => {
                if (a.archived !== b.archived) {
                    return Number(a.archived) - Number(b.archived);
                }
                return Object.keys(b.permissions).filter(key => b.permissions[key] === true).length - Object.keys(a.permissions).filter(key => a.permissions[key] === true).length;
            });
            setUsers(users_data);
            const departments_res = await fetch("/api/departments");
            if (!departments_res.ok) {
                console.error("Failed to load departments");
                setLoading(false);
                return;
            }
            let departments_data = await departments_res.json();
            departments_data = departments_data.filter((department: Department) => department.is_main === true);
            setDeparments(departments_data);
            const roles_res = await fetch("/api/roles");
            if (!roles_res.ok) {
                console.error("Failed to load roles");
                setLoading(false);
                return;
            }
            let roles_data = await roles_res.json();
            roles_data = roles_data.sort((a: Role, b: Role) => Object.keys(b.permissions).filter(key => b.permissions[key] === true).length - Object.keys(a.permissions).filter(key => a.permissions[key] === true).length);
            setRoles(roles_data);
            setLoading(false);
        }
        load();
    }, [reload]);
    const searchParams = useSearchParams();
    const scrollToId = searchParams.get('scroll_to_id');
    const archivedCount = users.filter(user => user.archived === true).length;
    const showArchived = archivedVisibility ?? users.some(user => user.archived === true && String(user.id) === scrollToId);
    const [highlightedUserId, setHighlightedUserId] = useState<string | null>(null);
    useEffect(() => {
        if (loading || !scrollToId || users.length === 0)
            return;
        const user = users.find(user => String(user.id) === scrollToId);
        if (!user)
            return;
        const userElement = document.getElementById(scrollToId);
        if (!userElement)
            return;
        userElement.scrollIntoView({
            behavior: 'smooth',
            block: 'center',
        });
        const timeout_0 = setTimeout(() => {
            setHighlightedUserId(scrollToId);
        }, 800);
        const timeout_1 = setTimeout(() => {
            setHighlightedUserId(null);
        }, 2000);
        return () => clearTimeout(timeout_1);
    }, [loading, scrollToId, users, showArchived]);
    return (<div className={"teams-and-roles"}>
      {loading ? (<Loader></Loader>) :
            (<div>
          {showConfirmDelete && (<div className={'confirm'}>
              <div>
                <h1>{t('confirm.archiveTitle')}</h1>
                <p>{t('confirm.archiveText')}</p>
                <div>
                  <div className={'button-w-bl'} onClick={() => { setShowConfirmDelete(false); }}>{t('common.cancel')}</div>
                  <div className={'button-d-bl'} onClick={() => { archiveUser(userToDelete); }}>{t('confirm.archiveButton')}</div>
                </div>
              </div>
            </div>)}
          {showConfirmDeleteRole && (<div className={'confirm'}>
              <div>
                <h1>{t('confirm.deleteRoleTitle')}</h1>
                <p>{t('toasts.changeRolesBeforeDelete')}</p>
                <div>
                  <div className={'button-w-bl'} onClick={() => { setShowConfirmDeleteRole(false); }}>{t('common.cancel')}</div>
                  <div className={'button-d-bl'} onClick={() => { deleteRole(roleToDelete); }}>{t('confirm.deleteRoleButton')}</div>
                </div>
              </div>
            </div>)}
          {showConfirmGiveAccess && (<div className={'confirm'}>
              <div>
                <h1>{t('confirm.giveAccessTitle')}</h1>
                <div>
                  <div className={'button-w-bl'} onClick={() => { setShowConfirmGiveAccess(false); }}>{t('common.cancel')}</div>
                  <div className={'button-d-bl'} onClick={() => { giveUserAccess(userToDelete); }}>{t('confirm.giveAccessButton')}</div>
                </div>
              </div>
            </div>)}
          {(showAddUser || userToEdit) && (<div className={'confirm add-user-form'}>
              <div>
                <form id='add-user-form' onSubmit={(e) => {
                        e.preventDefault();
                        addUser();
                    }}>
                  <h1>{userToEdit ? t('editUser.title') : t('addUser.title')}</h1>
                  <div>
                    <label>
                      <div>{t('addUser.name')}</div>
                      <input style={{ textTransform: 'none' }} type="text" className={"rr-private"} id='name' required defaultValue={userToEdit?.name}/>
                    </label>
                    <label>
                      <div>{t('addUser.email')}</div>
                      <input style={{ textTransform: 'none' }} type="email" id='email' required defaultValue={userToEdit?.email}/>
                    </label>
                    <label>
                      <div>{t('addUser.phone')}</div>
                      <input onChange={(e) => e.target.value = generatePhoneNumber(e.target.value)} type="phone" className={"rr-private"} id='phone' pattern="^\+?[0-9\s\-()]{7,20}$" defaultValue={userToEdit?.phone}/>
                    </label>
                    <label>
                      <div>{t('addUser.role')}</div>
                      <select id='role' required defaultValue={userToEdit?.role_id} disabled={userToEdit?.user_role === "Owner" || (!!userToEdit && userToEdit.id === me_user?.id && !isOwner)}>
                        {roles?.filter(role => role.name.trim().toLowerCase() !== "owner" || userToEdit?.role_id === role.id).map(role => (<option key={`new_user_role_${role.id}`} value={role.id}>{capitalize(role.name)}</option>))}
                      </select>
                    </label>
                    <label>
                      <div>{t('addUser.employeeId')}</div>
                      <input type="text" className={"rr-private"} id='letter' pattern="[A-Za-z]{1,2}" defaultValue={userToEdit ? userToEdit.lead_letter : randomEmployeeID()}/>
                    </label>
                    <label>
                      <div>{t('addUser.department')}</div>
                      <select id='department' defaultValue={userToEdit?.department_id ?? ''} disabled={!!userToEdit && userToEdit.id === me_user?.id && !isOwner}>
                        <option value="">{t('addUser.noDepartment')}</option>
                        {userToEdit?.department_id && !departments.some(dep => dep.id === userToEdit.department_id) && (<option value={userToEdit.department_id}>{userToEdit.department}</option>)}
                        {departments.map((dep: Department) => (<option key={`department_${dep.id}`} value={dep.id}>{dep.name}</option>))}
                      </select>
                    </label>
                  </div>


                  <div>
                    <div className={'button-w-bl'} onClick={() => { setShowAddUser(false); setUserToEdit(null); }}>{t('common.cancel')}</div>
                    {userToEdit && (<button className={userFormBusy || userToEdit.archived ? 'button-w-bl d' : 'button-w-bl'} type='button' disabled={userFormBusy || userToEdit.archived} onClick={resendInvite}>{t('editUser.resendInvite')}</button>)}
                    <button className={userFormBusy ? 'button-d-bl d' : 'button-d-bl'} type='submit' form="add-user-form" disabled={userFormBusy}>{userToEdit ? t('common.save') : t('addUser.submit')}</button>
                  </div>
                </form>
              </div>
            </div>)}
          {showAddRoleForm && (<div className={'confirm add-role-form'}>
              <div>
                <form id='add-role-form' onSubmit={(e) => {
                        e.preventDefault();
                        addRole();
                    }}>
                  <h1>{t('roleForm.createTitle')}</h1>
                  <div>
                    <label>
                      <div>{t('roleForm.name')}</div>
                      <input type="text" name='role' id='new_role' required/>
                    </label>
                  </div>
                  <h3>{t('roleForm.permissionsIntro')}</h3>
                  <div style={{ flexDirection: 'column' }}>
                    {selectedPermissionsNewRole && selectedPermissionsNewRole.map((permission: SelectedPermission) => (<label key={`select_permission_role_${permission.id}`}>
                        <input type="checkbox" checked={permission.selected ?? false} onChange={(e) => {
                            changePermissions({ ...permission, selected: e.target.checked });
                        }}/>
                        {permission.name}
                      </label>))}
                  </div>

                  <div>
                    <div className={'button-w-bl'} onClick={() => { setShowAddRoleForm(false); }}>{t('common.cancel')}</div>
                    <button className={'button-d-bl'} type='submit' form="add-role-form">{t('roleForm.addSubmit')}</button>
                  </div>
                </form>
              </div>
            </div>)}
          {showEditRoleForm && (<div className={'confirm add-role-form'}>
              <div>
                <form id='add-role-form' onSubmit={(e) => {
                        e.preventDefault();
                        editRole();
                    }}>
                  <h1>{t('roleForm.editTitle')}</h1>
                  <div>
                    <label>
                      <div>{t('roleForm.name')}</div>
                      <input type="text" name='role' id='new_role' value={roleToEdit?.name} required onChange={(e) => {
                        if (roleToEdit) {
                            setRoleToEdit({ ...roleToEdit, name: e.target.value });
                        }
                    }}/>
                    </label>
                  </div>
                  <h3>{t('roleForm.permissionsIntro')}</h3>
                  <div style={{ flexDirection: 'column' }}>
                    {selectedPermissionsNewRole && selectedPermissionsNewRole.map((permission: SelectedPermission) => (<label key={`select_permission_role_${permission.id}`}>
                        <input type="checkbox" checked={permission.selected ?? false} onChange={(e) => {
                            changePermissions({ ...permission, selected: e.target.checked });
                        }}/>
                        {permission.name}
                      </label>))}
                  </div>

                  <div>
                    <div className={'button-w-bl'} onClick={() => { setShowEditRoleForm(false); }}>{t('common.cancel')}</div>
                    <button className={'button-d-bl'} type='submit' form="add-role-form">{t('roleForm.editSubmit')}</button>
                  </div>
                </form>
              </div>
            </div>)}
          {(archivedCount > 0 || me_user?.permissions.add_users) && (<div className={'d-flex flex-wrap justify-content-end align-items-center gap-2'} style={{ marginBottom: 20 }}>
              {archivedCount > 0 && (<button type='button' className={'button-w-bl py-1 px-2'} onClick={() => setArchivedVisibility(!showArchived)}>
                  {t(showArchived ? 'employee.hideArchived' : 'employee.showArchived', { count: archivedCount })}
                </button>)}
              {me_user?.permissions.add_users && (<div className={'button-d-bl-sm'} onClick={() => { setShowAddUser(true); }}>{t('addUser.button')}</div>)}
            </div>)}
          <div className={'employees-container'}>
            {users.filter(user => showArchived || user.archived !== true).map(user => {
                    return (<div key={`user_${user.id}`} id={user.id} className={[
                            'employee',
                            user.archived === true ? 'archived' : '',
                            highlightedUserId === String(user.id) ? 'highlighted' : '',
                        ].filter(Boolean).join(' ')}>
                  <div>
                    <UserCircle user_name={user.name} size={40}/>
                    <div>
                      <div className={"rr-mask"}>{user.name}</div>
                      <div>
                        <select defaultValue={roles?.find((el: Role) => el.name === user.user_role)?.id} onChange={(e) => { updateUser({ ...user, role_id: e.target.value }); }} disabled={!canEditUsers || user.user_role === "Owner" || (me_user?.id === user.id && !isOwner)} className={me_user?.id === user.id && !isOwner ? 'd' : ''}>
                          {roles?.filter(role => role.name.trim().toLowerCase() !== "owner" || user.user_role === "Owner").map((role) => (<option key={`update_role_${user.id}_${role.id}`} value={role.id}>{role.name}</option>))}
                        </select>
                        {user.selectedAnotherRole === true && (<div className={'button-d-bl-sm'} onClick={() => { saveUser({ ...user, department: user.selectedAnotherDepartment ? (user.department || '') : (user.department_id ?? '') }); }}>{t('common.save')}</div>)}
                      </div>
                      <div>
                        <select onChange={(e) => { updateUser({ ...user, newDepartment: e.target.value }); }} defaultValue={user.department_id ?? ''} disabled={!canEditUsers || (me_user?.id === user.id && !isOwner)} className={me_user?.id === user.id && !isOwner ? 'd' : ''}>
                          <option value="">{t('addUser.noDepartment')}</option>
                          {user.department_id && !departments.some((dep: Department) => dep.id === user.department_id) && (<option value={user.department_id}>{user.department}</option>)}
                          {departments.map((department: Department) => {
                            return (<option key={`update_department_${user.id}_${department.id}`} value={department.id}>{department.name}</option>);
                        })}
                        </select>
                        {user.selectedAnotherDepartment === true && (<div className={'button-d-bl-sm'} onClick={() => { saveUser(user); }}>{t('common.save')}</div>)}
                      </div>
                    </div>
                    <div>
                      <div className={user.user_role}>{`• ${user.user_role}`}</div>
                    </div>
                  </div>
                  
                  
                  
                  <div>
                    <div data-img="email" className={"rr-mask"}>{user.email}</div>
                    {user.phone?.trim() ? <div data-img="phone" className={"rr-mask"}>{user.phone}</div> : null}
                  </div>
                  {user.user_role !== 'manager' && user.user_role !== 'Owner' ? (<div>
                      <div>
                        <div>{briefs.filter((brief: SavedBrief) => brief.lead_id === user.id || brief.duties?.some(d => d.user_id === user.id)).length}</div>
                        <span>{t('employee.briefs')}</span>
                      </div>
                      <div>
                        <div>{briefs.filter((brief: SavedBrief) => brief.lead_id === user.id || brief.duties?.some(d => d.user_id === user.id)).reduce((a: number, brief: SavedBrief) => brief.findings ? brief.findings?.length + a : a, 0)}</div>
                        <span>{t('employee.findings')}</span>
                      </div>
                      <div>
                        <div>{briefs.filter((brief: SavedBrief) => brief.lead_id === user.id || brief.duties?.some(d => d.user_id === user.id)).reduce((a: number, brief: SavedBrief) => brief.tasks ? brief.tasks?.length + a : a, 0)}</div>
                        <span>{t('employee.tasks')}</span>
                      </div>
                    </div>) : (<div></div>)}
                  <div style={{ display: 'flex', gap: 10 }}>
                  {canEditUsers && (<div className={'button-d-bl-sm'} onClick={() => { setUserToEdit({ ...user }); setShowAddUser(false); }}>{t('common.edit')}</div>)}
                  {me_user && me_user.permissions.archive_give_access_users && user.id !== me_user.main_admin_id && user.archived !== true && (<div className={'button-r-sm'} onClick={() => {
                                setUserToDelete(user);
                                setShowConfirmDelete(true);
                            }}>{t('confirm.archiveButton')}</div>)}
                  {me_user && me_user.permissions.archive_give_access_users && user.archived === true && (<div className={'button-d-bl-sm'} onClick={() => {
                                setUserToDelete(user);
                                setShowConfirmGiveAccess(true);
                            }}>{t('confirm.giveAccessButton')}</div>)}
                  </div>
                </div>);
                })}
          </div>
          <div className={"role-permissions"}>
            <div>
              <div>
                <h3>{t('rolePermissions.title')}</h3>
                <p>{t('rolePermissions.description')}</p>
              </div>
              {me_user?.permissions.add_roles && (<div className={"button-d-bl-sm"} onClick={() => setShowAddRoleForm(true)}>{t('rolePermissions.addRole')}</div>)}
            </div>
            <div>
              {roles && roles.map((role: Role) => (<div key={`role_${role.id}`}>
                  <div>
                    <div>
                      <h6>{role.name}</h6>
                      <span>{t('rolePermissions.members', { count: users.filter((user: User) => user.user_role === role.name).length })}</span>
                    </div>
                    <div className={role.name.trim().toLowerCase() === 'owner' || !me_user?.permissions.add_roles ? 'display-none' : 'button-d-bl-sm'} onClick={() => {
                        if (role.name.trim().toLowerCase() === "owner" || !me_user?.permissions.add_roles)
                            return;
                        setShowEditRoleForm(true);
                        setRoleToEdit(role);
                        setSelectedPermissionsNewRole(permissions.map((permission: Permission) => { return { ...permission, selected: role.permissions[permission.js_name] }; }));
                    }}>{t('common.edit')}</div>
                  </div>
                  {permissions && permissions.map((permission: Permission) => {
                        if (role.permissions[permission.js_name] === true) {
                            return (<p key={`role_${role.id}_permission_${permission.id}`}>{permission.name}</p>);
                        }
                    })}
                  {me_user?.permissions.add_roles && role.name.trim().toLowerCase() !== 'owner' && (<div className={'button-r-sm'} onClick={() => { setRoleToDelete(role); setShowConfirmDeleteRole(true); }}>{t('common.delete')}</div>)}
                </div>))}
            </div>
          </div>
        </div>)}
    </div>);
}
