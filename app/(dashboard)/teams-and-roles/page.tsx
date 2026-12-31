"use client";
/** OLD VERSION */
import { interfaceFetch as fetch } from "@/lib/interfaceRequests";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { format } from "date-fns";
import { toast } from "sonner";
import UserCircle from "@/app/src/components/UserCircle";
import Loader from "@/app/src/components/Loader";
import {
  Badge,
  Button,
  Card,
  Field,
  Input,
  Modal,
  PageHeader,
  SegmentedTabs,
  Select,
  StatusLabel,
  Switch,
} from "@/app/src/ui";
import {
  Department,
  Permission,
  Role,
  SavedBrief,
  SelectedPermission,
  User,
} from "@/lib/types";
import generatePhoneNumber from "@/lib/phone";
import { getPermissions } from "@/lib/config";
import capitalize, { randomEmployeeID } from "@/lib/text";
import BotConnectTab from "./BotConnectTab";
import { useTextTranslations } from "@/app/src/hooks/useTextTranslations";
import styles from "./teamsAndRoles.module.css";

type ActiveTab = "team" | "roles" | "bots";
type StatusFilter = "active" | "all" | "archived";

interface SmrtEmployeeOption {
  id: number;
  name: string;
  active: boolean;
  user_id: string | null;
}

interface UserFormState {
  email: string;
  name: string;
  user_role: string;
  lead_letter: string;
  phone: string;
  department_id: string;
  smrt_employee_ids: number[];
}

const EMPTY_USER_FORM: UserFormState = {
  email: "",
  name: "",
  user_role: "",
  lead_letter: "",
  phone: "",
  department_id: "",
  smrt_employee_ids: [],
};

function getRoleBadgeTone(roleName: string): "brand" | "purple" | "neutral" {
  const normalized = roleName.toLowerCase();
  if (normalized === "manager" || normalized === "owner" || normalized === "admin") {
    return "purple";
  }
  if (normalized === "lead") {
    return "brand";
  }
  return "neutral";
}

export default function TeamsAndRoles() {
  const t = useTranslations("TeamsAndRoles");
  const permissionLabel = (permission: { js_name: string | number | symbol; name: string }) => {
    const key = `permissions.${String(permission.js_name)}`;
    return t.has(key) ? t(key) : permission.name;
  };
  const searchParams = useSearchParams();
  const scrollToId = searchParams.get("scroll_to_id");
  const openEditFromQuery = searchParams.get("edit") === "1";
  const editQueryHandledRef = useRef<string | null>(null);

  const permissions = useMemo(() => getPermissions() as Permission[], []);

  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [activeTab, setActiveTab] = useState<ActiveTab>("team");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("active");
  const [departmentFilter, setDepartmentFilter] = useState("all");

  const [meUser, setMeUser] = useState<User>();
  const [users, setUsers] = useState<User[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [briefs, setBriefs] = useState<SavedBrief[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [smrtEmployees, setSmrtEmployees] = useState<SmrtEmployeeOption[]>([]);

  const [selectedPermissionsNewRole, setSelectedPermissionsNewRole] = useState<
    SelectedPermission[]
  >([]);
  const [newRoleName, setNewRoleName] = useState("");
  const [showAddRoleForm, setShowAddRoleForm] = useState(false);
  const [showEditRoleForm, setShowEditRoleForm] = useState(false);
  const [roleToEdit, setRoleToEdit] = useState<Role | null>(null);
  const [roleToDelete, setRoleToDelete] = useState<Role | null>(null);
  const [showConfirmDeleteRole, setShowConfirmDeleteRole] = useState(false);

  const [showAddUser, setShowAddUser] = useState(false);
  const [userToEdit, setUserToEdit] = useState<User | null>(null);
  const [userForm, setUserForm] = useState<UserFormState>(EMPTY_USER_FORM);
  const [userFormBusy, setUserFormBusy] = useState(false);
  const [userToDelete, setUserToDelete] = useState<User | null>(null);
  const [showConfirmDelete, setShowConfirmDelete] = useState(false);
  const [showConfirmGiveAccess, setShowConfirmGiveAccess] = useState(false);
  const [highlightedUserId, setHighlightedUserId] = useState<string | null>(null);
  const [botCreateSignal, setBotCreateSignal] = useState(0);

  const assignableRoles = roles.filter(r=>r.name.trim().toLowerCase() !== "owner");
  const isOwner = !!meUser && meUser.id === meUser.main_admin_id;
  const isManager =
    !!meUser &&
    (meUser.role?.toLowerCase() === "manager" || meUser.user_role?.toLowerCase() === "manager");
  const canManageBots = isOwner || isManager;
  const canEditUsers = isOwner || !!meUser?.permissions.add_users;

  const triggerReload = () => {
    setLoading(true);
    setReload((prev) => prev + 1);
  };

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const meRes = await fetch("/api/me");
        const meData = await meRes.json();
        if (!active) return;
        setMeUser(meData);

        setSelectedPermissionsNewRole(
          permissions.map((permission) => ({ ...permission, selected: false }))
        );

        const daysAgo = new Date();
        daysAgo.setDate(daysAgo.getDate() - 7);
        const dateStringFrom = format(daysAgo, "yyyy-MM-dd");
        const dateStringTo = format(new Date(), "yyyy-MM-dd");

        const [briefsRes, usersRes, departmentsRes, rolesRes, smrtRes] = await Promise.all([
          fetch(`/api/brief_history?date_from=${dateStringFrom}&date_to=${dateStringTo}&sync=false`),
          fetch("/api/users"),
          fetch("/api/departments"),
          fetch("/api/roles"),
          fetch("/api/users?smrt_employees=true"),
        ]);

        if (!active) return;

        if (!briefsRes.ok) {
          console.error("Failed to load brief history");
          setLoading(false);
          return;
        }
        const briefsData: SavedBrief[] = await briefsRes.json();

        const usersDataRaw: User[] = await usersRes.json();
        const usersData = [...usersDataRaw].sort((a, b) => {
          if (a.archived !== b.archived) return Number(a.archived) - Number(b.archived);
          const aCount = Object.keys(a.permissions).filter(
            (key) => a.permissions[key as keyof typeof a.permissions] === true
          ).length;
          const bCount = Object.keys(b.permissions).filter(
            (key) => b.permissions[key as keyof typeof b.permissions] === true
          ).length;
          return bCount - aCount;
        });

        if (!departmentsRes.ok) {
          console.error("Failed to load departments");
          setLoading(false);
          return;
        }
        const departmentsRaw: Department[] = await departmentsRes.json();
        const departmentsData = departmentsRaw.filter((dep) => dep.is_main === true);

        if (!rolesRes.ok) {
          console.error("Failed to load roles");
          setLoading(false);
          return;
        }
        const rolesRaw: Role[] = await rolesRes.json();
        const rolesData = [...rolesRaw].sort((a, b) => {
          const aCount = Object.keys(a.permissions).filter(
            (key) => a.permissions[key] === true
          ).length;
          const bCount = Object.keys(b.permissions).filter(
            (key) => b.permissions[key] === true
          ).length;
          return bCount - aCount;
        });

        if (!active) return;
        const smrtList: SmrtEmployeeOption[] = smrtRes.ok ? await smrtRes.json() : [];
        if (!active) return;
        setBriefs(briefsData);
        setUsers(usersData);
        setDepartments(departmentsData);
        setRoles(rolesData);
        setSmrtEmployees(Array.isArray(smrtList) ? smrtList : []);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [reload, permissions]);

  useEffect(() => {
    if (loading || !scrollToId || users.length === 0) return;
    const targetUser = users.find((u) => String(u.id) === scrollToId);
    if (!targetUser) return;

    const timerSwitch = setTimeout(() => {
      setActiveTab("team");
      if (targetUser.archived) setStatusFilter("all");
      if (openEditFromQuery && canEditUsers && editQueryHandledRef.current !== scrollToId) {
        editQueryHandledRef.current = scrollToId;
        setShowAddUser(false);
        setUserToEdit({ ...targetUser });
        setUserForm({
          email: targetUser.email ?? "",
          name: targetUser.name ?? "",
          user_role: targetUser.role_id ? String(targetUser.role_id) : "",
          lead_letter: targetUser.lead_letter ?? "",
          phone: targetUser.phone ?? "",
          department_id: targetUser.department_id ?? "",
          smrt_employee_ids: targetUser.smrt_employee_ids ?? [],
        });
      }
    }, 0);

    const timerScroll = setTimeout(() => {
      const userElement = document.getElementById(scrollToId);
      userElement?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 100);

    const timerHighlight = setTimeout(() => {
      setHighlightedUserId(scrollToId);
    }, 600);

    const timerClear = setTimeout(() => {
      setHighlightedUserId(null);
    }, 2200);

    return () => {
      clearTimeout(timerSwitch);
      clearTimeout(timerScroll);
      clearTimeout(timerHighlight);
      clearTimeout(timerClear);
    };
  }, [loading, scrollToId, users, openEditFromQuery, canEditUsers]);

  const openAddUserModal = () => {
    setUserToEdit(null);
    setUserForm({
      email: "",
      name: "",
      user_role: (assignableRoles.find(r=>r.name==="lead") ?? assignableRoles[0])?.id ?? "",
      lead_letter: randomEmployeeID(),
      phone: "",
      department_id: "",
      smrt_employee_ids: [],
    });
    setShowAddUser(true);
  };

  const openEditUserModal = (target: User) => {
    setShowAddUser(false);
    setUserToEdit({ ...target });
    setUserForm({
      email: target.email ?? "",
      name: target.name ?? "",
      user_role: target.role_id ? String(target.role_id) : "",
      lead_letter: target.lead_letter ?? "",
      phone: target.phone ?? "",
      department_id: target.department_id ?? "",
      smrt_employee_ids: target.smrt_employee_ids ?? [],
    });
  };

  const closeUserModal = () => {
    if (userFormBusy) return;
    setShowAddUser(false);
    setUserToEdit(null);
  };

  const archiveUser = (target: User | null) => {
    if (!target) return;
    fetch("/api/user", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...target,
        department: target.department_id ?? null,
        archived: true,
      }),
    }).then((res) => {
      if (res.status === 200) {
        toast.success(t("toasts.archivedUser", { name: target.name }));
        triggerReload();
        setShowConfirmDelete(false);
      } else {
        toast.error(t("toasts.errorEditingUser"));
      }
    });
  };

  const giveUserAccess = (target: User | null) => {
    if (!target) return;
    fetch("/api/user", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...target,
        department: target.department_id ?? null,
        archived: false,
      }),
    }).then((res) => {
      if (res.status === 200) {
        toast.success(t("toasts.userHasAccess", { name: target.name }));
        triggerReload();
        setShowConfirmGiveAccess(false);
      }
    });
  };

  const submitUserForm = async () => {
    if (userFormBusy) return;
    setUserFormBusy(true);
    try {
      const res = await fetch("/api/user", {
        method: userToEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          userToEdit
            ? { ...userForm, id: userToEdit.id, role_id: userForm.user_role }
            : userForm
        ),
      });
      if (res.status === 200) {
        toast.success(
          userToEdit
            ? t("toasts.userSaved")
            : t("toasts.addedUser", { name: userForm.name })
        );
        triggerReload();
        setShowAddUser(false);
        setUserToEdit(null);
      } else {
        const body = await res.json();
        toast.error(t(body.error_translation_key || "toasts.errorSavingUser"));
      }
    } catch {
      toast.error(t("toasts.errorSavingUser"));
    } finally {
      setUserFormBusy(false);
    }
  };

  const resendInvite = async () => {
    if (!userToEdit || userFormBusy) return;
    setUserFormBusy(true);
    try {
      const res = await fetch("/api/user", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: userToEdit.id, resend_invite: true }),
      });
      if (res.ok) toast.success(t("toasts.invitationSent"));
      else toast.error(t("toasts.errorSendingInvitation"));
    } catch {
      toast.error(t("toasts.errorSendingInvitation"));
    } finally {
      setUserFormBusy(false);
    }
  };

  const updateUser = (userToUpdate: User) => {
    const matchedRoleId = roles.find(
      (el) => el.name === userToUpdate.user_role
    )?.id;
    userToUpdate.selectedAnotherRole = userToUpdate.role_id !== matchedRoleId;
    if (userToUpdate.newDepartment !== undefined) {
      if (userToUpdate.newDepartment !== (userToUpdate.department_id ?? "")) {
        userToUpdate.selectedAnotherDepartment = true;
        userToUpdate.department = userToUpdate.newDepartment;
      } else {
        userToUpdate.selectedAnotherDepartment = false;
      }
      userToUpdate.newDepartment = undefined;
    }
    setUsers((prev) =>
      prev.map((item) => (item.id === userToUpdate.id ? userToUpdate : item))
    );
  };

  const saveUser = (target: User) => {
    setLoading(true);
    fetch("/api/user", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...target }),
    }).then((res) => {
      if (res.status === 200) {
        toast.success(t("toasts.userSaved"));
      } else {
        toast.error(t("toasts.errorSavingUser"));
      }
      triggerReload();
    });
  };

  const openAddRoleModal = () => {
    setNewRoleName("");
    setSelectedPermissionsNewRole(
      permissions.map((permission) => ({ ...permission, selected: false }))
    );
    setShowAddRoleForm(true);
  };

  const openEditRoleModal = (role: Role) => {
    setRoleToEdit({ ...role });
    setSelectedPermissionsNewRole(
      permissions.map((permission) => ({
        ...permission,
        selected: role.permissions[permission.js_name],
      }))
    );
    setShowEditRoleForm(true);
  };

  const addRole = () => {
    if (
      selectedPermissionsNewRole.filter((permission) => permission.selected === true)
        .length === 0
    ) {
      toast.error(t("toasts.selectPermission"));
      return;
    }
    const payload = {
      name: newRoleName,
      permissions: selectedPermissionsNewRole,
    };
    fetch("/api/role", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((res) => {
      if (res.status === 200) {
        toast.success(
          t("toasts.addedRole", {
            name: payload.name,
            count: payload.permissions.filter((p) => p.selected === true).length,
          })
        );
        triggerReload();
        setShowAddRoleForm(false);
      }
    });
  };

  const editRole = () => {
    if (!roleToEdit) return;
    const payload = {
      id: roleToEdit.id,
      name: roleToEdit.name,
      permissions: selectedPermissionsNewRole,
    };
    fetch("/api/role", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((res) => {
      if (res.status === 200) {
        toast.success(
          t("toasts.editedRole", {
            name: payload.name ?? "",
            count: payload.permissions.filter((p) => p.selected === true).length,
          })
        );
        triggerReload();
        setShowEditRoleForm(false);
      }
    });
  };

  const deleteRole = (role: Role | null) => {
    if (!role) return;
    fetch("/api/role", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(role),
    }).then((res) => {
      if (res.status === 200) {
        toast.success(t("toasts.deletedRole", { name: role.name }));
        triggerReload();
        setShowConfirmDeleteRole(false);
      } else if (res.status === 409) {
        toast.info(t("toasts.changeRolesBeforeDelete"));
      } else {
        toast.error(t("toasts.errorEditingRole"));
      }
    });
  };

  const changePermissions = (updatedPermission: SelectedPermission) => {
    setSelectedPermissionsNewRole((prev) =>
      prev.map((permission) =>
        permission.id === updatedPermission.id ? updatedPermission : permission
      )
    );
  };

  const activeUsersCount = useMemo(
    () => users.filter((u) => u.archived !== true).length,
    [users]
  );

  const translatableTexts = useMemo(() => {
    const items: string[] = [];
    for (const dep of departments) {
      if (dep.name) items.push(dep.name);
    }
    for (const item of users) {
      if (item.department) items.push(item.department);
    }
    return items;
  }, [departments, users]);
  const tr = useTextTranslations(translatableTexts);

  const filteredUsers = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return users.filter((item) => {
      if (statusFilter === "active" && item.archived === true) return false;
      if (statusFilter === "archived" && item.archived !== true) return false;
      if (departmentFilter !== "all" && (item.department_id ?? "") !== departmentFilter) {
        return false;
      }
      if (!query) return true;
      const haystacks = [
        item.name,
        item.email,
        item.phone,
        item.user_role,
        item.department,
        item.department ? tr(item.department) : undefined,
      ];
      return haystacks.some((val) => val?.toLowerCase().includes(query));
    });
  }, [users, searchQuery, statusFilter, departmentFilter, tr]);

  if (loading) {
    return (
      <div className={styles.page}>
        <Loader block small />
        <Loader block />
        <Loader block />
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader
        title={t("v2.pageTitle")}
        badge={t("v2.activeBadge", { count: activeUsersCount })}
        badgeTone="brand"
        subtitle={t("v2.pageSubtitle")}
        controls={
          <div className={styles.headerControls}>
            {activeTab === "team" && meUser?.permissions.add_users && (
              <Button variant="primary" size="md" onClick={openAddUserModal}>
                + {t("addUser.button")}
              </Button>
            )}
            {activeTab === "roles" && meUser?.permissions.add_roles && (
              <Button variant="primary" size="md" onClick={openAddRoleModal}>
                + {t("rolePermissions.addRole")}
              </Button>
            )}
            {activeTab === "bots" && canManageBots && (
              <Button
                variant="primary"
                size="md"
                onClick={() => setBotCreateSignal((prev) => prev + 1)}
              >
                + {t("botConnect.connectButton")}
              </Button>
            )}
          </div>
        }
      />

      <div className={styles.toolbar}>
        <SegmentedTabs<ActiveTab>
          value={activeTab}
          onChange={setActiveTab}
          options={[
            { value: "team", label: t("v2.tabTeam", { count: users.length }) },
            { value: "roles", label: t("v2.tabRoles", { count: roles.length }) },
            ...(canManageBots ? [{ value: "bots" as ActiveTab, label: t("botConnect.tabLabel") }] : []),
          ]}
        />

        {activeTab === "team" && (
          <div className={styles.filterGroup}>
            <Input
              className={styles.searchInput}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("v2.searchPlaceholder")}
            />
            <Select
              className={styles.filterSelect}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            >
              <option value="active">{t("v2.statusActive")}</option>
              <option value="all">{t("v2.statusAll")}</option>
              <option value="archived">{t("v2.statusArchived")}</option>
            </Select>
            <Select
              className={styles.filterSelect}
              value={departmentFilter}
              onChange={(e) => setDepartmentFilter(e.target.value)}
            >
              <option value="all">{t("v2.allDepartments")}</option>
              {departments.map((dep) => (
                <option key={dep.id} value={dep.id}>
                  {tr(dep.name)}
                </option>
              ))}
            </Select>
          </div>
        )}
      </div>

      {activeTab === "team" && (
        <Card className={styles.tableCard}>
          <div className={styles.tableHeader}>
            <span className={styles.overline}>{t("v2.colMember")}</span>
            <span className={styles.overline}>{t("v2.colRole")}</span>
            <span className={styles.overline}>{t("v2.colDepartment")}</span>
            <span className={styles.overline}>{t("v2.colActivity")}</span>
            <span className={styles.overline}>{t("v2.colActions")}</span>
          </div>

          {filteredUsers.length === 0 ? (
            <div className={styles.emptyState}>{t("v2.emptyMembers")}</div>
          ) : (
            filteredUsers.map((user) => {
              const userBriefs = briefs.filter(
                (brief) =>
                  brief.lead_id === user.id ||
                  brief.duties?.some((d) => d.user_id === user.id)
              );
              const findingsCount = userBriefs.reduce(
                (acc, brief) => acc + (brief.findings ? brief.findings.length : 0),
                0
              );
              const tasksCount = userBriefs.reduce(
                (acc, brief) => acc + (brief.tasks ? brief.tasks.length : 0),
                0
              );
              const isSelfLocked = meUser?.id === user.id && !isOwner;
              const rowClasses = [
                styles.memberRow,
                user.archived === true ? styles.memberRowArchived : "",
                highlightedUserId === String(user.id)
                  ? styles.memberRowHighlighted
                  : "",
              ]
                .filter(Boolean)
                .join(" ");

              return (
                <div key={`user_${user.id}`} id={user.id} className={rowClasses}>
                  <Link href={`/employee?id=${user.id}`} className={styles.memberIdentityLink}>
                    <div className={styles.memberIdentity}>
                      <UserCircle user_name={user.name} size={36} />
                      <div className={styles.memberText}>
                        <div className={styles.memberNameRow}>
                          <span className={styles.memberName}>{user.name}</span>
                          <Badge tone={getRoleBadgeTone(user.user_role)}>
                            {capitalize(user.user_role)}
                          </Badge>
                          {user.archived === true && (
                            <Badge tone="danger">{t("v2.archivedTag")}</Badge>
                          )}
                        </div>
                        <span className={styles.memberMeta}>
                          {user.email}
                          {user.phone?.trim() ? ` · ${user.phone}` : ""}
                        </span>
                      </div>
                    </div>
                  </Link>

                  <div className={styles.inlineEditCell}>
                    <Select
                      className={styles.cellSelect}
                      value={
                        user.role_id ||
                        roles.find((el) => el.name === user.user_role)?.id ||
                        ""
                      }
                      disabled={isSelfLocked || user.user_role === "Owner"}
                      onChange={(e) =>
                        updateUser({ ...user, role_id: e.target.value })
                      }
                    >
                      {(user.user_role === "Owner" ? roles : assignableRoles).map((role) => (
                        <option
                          key={`update_role_${user.id}_${role.id}`}
                          value={role.id}
                        >
                          {capitalize(role.name)}
                        </option>
                      ))}
                    </Select>
                    {user.selectedAnotherRole === true && (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() =>
                          saveUser({
                            ...user,
                            department: user.selectedAnotherDepartment
                              ? user.department || ""
                              : user.department_id ?? "",
                          })
                        }
                      >
                        {t("common.save")}
                      </Button>
                    )}
                  </div>

                  <div className={styles.inlineEditCell}>
                    <Select
                      className={styles.cellSelect}
                      value={
                        user.selectedAnotherDepartment
                          ? user.department ?? ""
                          : user.department_id ?? ""
                      }
                      disabled={isSelfLocked}
                      onChange={(e) =>
                        updateUser({ ...user, newDepartment: e.target.value })
                      }
                    >
                      <option value="">{t("addUser.noDepartment")}</option>
                      {user.department_id &&
                        !departments.some((dep) => dep.id === user.department_id) && (
                          <option value={user.department_id}>{tr(user.department)}</option>
                        )}
                      {departments.map((department) => (
                        <option
                          key={`update_department_${user.id}_${department.id}`}
                          value={department.id}
                        >
                          {tr(department.name)}
                        </option>
                      ))}
                    </Select>
                    {user.selectedAnotherDepartment === true && (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => saveUser(user)}
                      >
                        {t("common.save")}
                      </Button>
                    )}
                  </div>

                  <div className={styles.activityCell}>
                    {user.user_role !== "manager" && user.user_role !== "Owner" ? (
                      <>
                        <span className={styles.metricPill}>
                          <span className={styles.metricPillValue}>
                            {userBriefs.length}
                          </span>{" "}
                          {t("employee.briefs")}
                        </span>
                        <span className={styles.metricPill}>
                          <span className={styles.metricPillValue}>
                            {findingsCount}
                          </span>{" "}
                          {t("employee.findings")}
                        </span>
                        <span className={styles.metricPill}>
                          <span className={styles.metricPillValue}>
                            {tasksCount}
                          </span>{" "}
                          {t("employee.tasks")}
                        </span>
                      </>
                    ) : (
                      <StatusLabel tone="brand">{t("v2.roleManager")}</StatusLabel>
                    )}
                  </div>

                  <div className={styles.rowActions}>
                    {canEditUsers && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => openEditUserModal(user)}
                      >
                        {t("common.edit")}
                      </Button>
                    )}
                    {meUser?.permissions.archive_give_access_users &&
                      user.id !== meUser?.main_admin_id && user.archived !== true && (
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => {
                            setUserToDelete(user);
                            setShowConfirmDelete(true);
                          }}
                        >
                          {t("confirm.archiveButton")}
                        </Button>
                      )}
                    {meUser?.permissions.archive_give_access_users &&
                      user.archived === true && (
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => {
                            setUserToDelete(user);
                            setShowConfirmGiveAccess(true);
                          }}
                        >
                          {t("confirm.giveAccessButton")}
                        </Button>
                      )}
                  </div>
                </div>
              );
            })
          )}
        </Card>
      )}

      {activeTab === "roles" && (
        <>
          <div className={styles.rolesHeader}>
            <div className={styles.rolesTitleBlock}>
              <h2 className={styles.sectionTitle}>{t("rolePermissions.title")}</h2>
              <p className={styles.sectionSubtitle}>
                {t("rolePermissions.description")}
              </p>
            </div>
          </div>

          <div className={styles.rolesGrid}>
            {roles.map((role) => {
              const membersCount = users.filter(
                (u) => u.user_role === role.name
              ).length;
              const enabledPermissions = permissions.filter(
                (permission) => role.permissions[permission.js_name] === true
              );
              return (
                <Card key={`role_${role.id}`} className={styles.roleCard}>
                  <div className={styles.roleCardHeader}>
                    <div className={styles.roleTitleGroup}>
                      <h3 className={styles.roleName}>{role.name}</h3>
                      <div>
                        <Badge tone="neutral">
                          {t("rolePermissions.members", { count: membersCount })}
                        </Badge>
                      </div>
                    </div>
                    {role.name !== "Owner" && <div className={styles.roleCardActions}>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => openEditRoleModal(role)}
                      >
                        {t("common.edit")}
                      </Button>
                      {meUser?.permissions.add_roles && (
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => {
                            setRoleToDelete(role);
                            setShowConfirmDeleteRole(true);
                          }}
                        >
                          {t("common.delete")}
                        </Button>
                      )}
                    </div>}
                  </div>

                  {enabledPermissions.length === 0 ? (
                    <p className={styles.noPermissions}>{t("v2.noPermissions")}</p>
                  ) : (
                    <div className={styles.permissionsList}>
                      {enabledPermissions.map((permission) => (
                        <span
                          key={`role_${role.id}_permission_${permission.id}`}
                          className={styles.permissionChip}
                        >
                          {permissionLabel(permission)}
                        </span>
                      ))}
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        </>
      )}

      {activeTab === "bots" && canManageBots && (
        <BotConnectTab
          departments={departments.map((dep) => ({ ...dep, name: tr(dep.name) }))}
          openCreateSignal={botCreateSignal}
          readOnlyOnly={!isOwner}
          actorName={meUser?.name}
        />
      )}

      <Modal
        open={showConfirmDelete}
        onClose={() => setShowConfirmDelete(false)}
        title={t("confirm.archiveTitle")}
        subtitle={userToDelete?.name}
        footer={
          <div className={styles.footerEnd}>
            <Button
              variant="secondary"
              size="md"
              onClick={() => setShowConfirmDelete(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="danger"
              size="md"
              onClick={() => archiveUser(userToDelete)}
            >
              {t("confirm.archiveButton")}
            </Button>
          </div>
        }
      >
        <div className={styles.dangerBanner}>{t("confirm.archiveText")}</div>
      </Modal>

      <Modal
        open={showConfirmGiveAccess}
        onClose={() => setShowConfirmGiveAccess(false)}
        title={t("confirm.giveAccessTitle")}
        subtitle={userToDelete?.name}
        footer={
          <div className={styles.footerEnd}>
            <Button
              variant="secondary"
              size="md"
              onClick={() => setShowConfirmGiveAccess(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="primary"
              size="md"
              onClick={() => giveUserAccess(userToDelete)}
            >
              {t("confirm.giveAccessButton")}
            </Button>
          </div>
        }
      >
        <div className={styles.infoBanner}>{userToDelete?.email}</div>
      </Modal>

      <Modal
        open={showConfirmDeleteRole}
        onClose={() => setShowConfirmDeleteRole(false)}
        title={t("confirm.deleteRoleTitle")}
        subtitle={roleToDelete?.name}
        footer={
          <div className={styles.footerEnd}>
            <Button
              variant="secondary"
              size="md"
              onClick={() => setShowConfirmDeleteRole(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="danger"
              size="md"
              onClick={() => deleteRole(roleToDelete)}
            >
              {t("confirm.deleteRoleButton")}
            </Button>
          </div>
        }
      >
        <div className={styles.dangerBanner}>
          {t("toasts.changeRolesBeforeDelete")}
        </div>
      </Modal>

      <Modal
        open={Boolean(showAddUser || userToEdit)}
        onClose={closeUserModal}
        title={userToEdit ? t("editUser.title") : t("addUser.title")}
        subtitle={userToEdit?.name}
        footer={
          <div className={styles.footerBetween}>
            <div>
              {userToEdit && (
                <Button
                  variant="secondary"
                  size="md"
                  disabled={userFormBusy || userToEdit.archived}
                  onClick={resendInvite}
                >
                  {t("editUser.resendInvite")}
                </Button>
              )}
            </div>
            <div className={styles.inlineActions}>
              <Button
                variant="secondary"
                size="md"
                disabled={userFormBusy}
                onClick={closeUserModal}
              >
                {t("common.cancel")}
              </Button>
              <Button
                variant="primary"
                size="md"
                type="submit"
                form="add-user-form"
                disabled={userFormBusy}
              >
                {userToEdit ? t("common.save") : t("addUser.submit")}
              </Button>
            </div>
          </div>
        }
      >
        <form
          id="add-user-form"
          className={styles.modalForm}
          onSubmit={(e) => {
            e.preventDefault();
            void submitUserForm();
          }}
        >
          <div className={styles.rowTwo}>
            <Field label={t("addUser.name")}>
              <Input
                type="text"
                required
                value={userForm.name}
                onChange={(e) =>
                  setUserForm((prev) => ({ ...prev, name: e.target.value }))
                }
              />
            </Field>
            <Field label={t("addUser.email")}>
              <Input
                type="email"
                required
                value={userForm.email}
                onChange={(e) =>
                  setUserForm((prev) => ({ ...prev, email: e.target.value }))
                }
              />
            </Field>
          </div>

          <div className={styles.rowTwo}>
            <Field label={t("addUser.phone")}>
              <Input
                type="tel"
                pattern="^\+?[0-9\s\-()]{7,20}$"
                value={userForm.phone}
                onChange={(e) =>
                  setUserForm((prev) => ({
                    ...prev,
                    phone: generatePhoneNumber(e.target.value),
                  }))
                }
              />
            </Field>
            <Field label={t("addUser.employeeId")}>
              <Input
                type="text"
                pattern="[A-Za-z]{1,2}"
                value={userForm.lead_letter}
                onChange={(e) =>
                  setUserForm((prev) => ({
                    ...prev,
                    lead_letter: e.target.value,
                  }))
                }
              />
            </Field>
          </div>

          <div className={styles.rowTwo}>
            <Field label={t("addUser.role")}>
              <Select
                required
                disabled={userToEdit?.user_role === "Owner" || (!!userToEdit && userToEdit.id === meUser?.id && !isOwner)}
                value={userForm.user_role}
                onChange={(e) =>
                  setUserForm((prev) => ({ ...prev, user_role: e.target.value }))
                }
              >
                {(userToEdit?.user_role === "Owner" ? roles : assignableRoles).map((role) => (
                  <option key={`new_user_role_${role.id}`} value={role.id}>
                    {capitalize(role.name)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("addUser.department")}>
              <Select
                disabled={!!userToEdit && userToEdit.id === meUser?.id && !isOwner}
                value={userForm.department_id}
                onChange={(e) =>
                  setUserForm((prev) => ({
                    ...prev,
                    department_id: e.target.value,
                  }))
                }
              >
                <option value="">{t("addUser.noDepartment")}</option>
                {userToEdit?.department_id &&
                  !departments.some((dep) => dep.id === userToEdit.department_id) && (
                    <option value={userToEdit.department_id}>
                      {tr(userToEdit.department)}
                    </option>
                  )}
                {departments.map((dep) => (
                  <option key={`department_${dep.id}`} value={dep.id}>
                    {tr(dep.name)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          {smrtEmployees.length > 0 && (
            <Field label={t("addUser.smrtEmployee")}>
              <div className={styles.smrtLinkWrap}>
                {userForm.smrt_employee_ids.length > 0 && (
                  <div className={styles.smrtChipList}>
                    {userForm.smrt_employee_ids.map((smrtId) => {
                      const matched = smrtEmployees.find((item) => item.id === smrtId);
                      return (
                        <span key={smrtId} className={styles.smrtChip}>
                          <span>{matched ? `${matched.name} (#${matched.id})` : `#${smrtId}`}</span>
                          <button
                            type="button"
                            className={styles.smrtChipRemove}
                            aria-label="Remove"
                            onClick={() =>
                              setUserForm((prev) => ({
                                ...prev,
                                smrt_employee_ids: prev.smrt_employee_ids.filter((item) => item !== smrtId),
                              }))
                            }
                          >
                            ×
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}
                <Select
                  value=""
                  onChange={(e) => {
                    if (!e.target.value) return;
                    const selectedId = Number(e.target.value);
                    if (!Number.isInteger(selectedId) || selectedId <= 0) return;
                    setUserForm((prev) => ({
                      ...prev,
                      smrt_employee_ids: prev.smrt_employee_ids.includes(selectedId)
                        ? prev.smrt_employee_ids
                        : [...prev.smrt_employee_ids, selectedId],
                    }));
                  }}
                >
                  <option value="">{t("addUser.smrtEmployeePlaceholder")}</option>
                  {smrtEmployees
                    .filter((item) => !userForm.smrt_employee_ids.includes(item.id))
                    .map((item) => {
                      const linkedUser =
                        item.user_id && item.user_id !== userToEdit?.id
                          ? users.find((u) => u.id === item.user_id)
                          : null;
                      const suffix = [
                        !item.active ? t("addUser.smrtInactive") : "",
                        linkedUser ? t("addUser.smrtLinkedTo", { name: linkedUser.name }) : "",
                      ]
                        .filter(Boolean)
                        .join(" · ");
                      return (
                        <option key={`smrt_${item.id}`} value={String(item.id)}>
                          {item.name} (#{item.id}){suffix ? ` — ${suffix}` : ""}
                        </option>
                      );
                    })}
                </Select>
              </div>
            </Field>
          )}
        </form>
      </Modal>

      <Modal
        open={showAddRoleForm}
        onClose={() => setShowAddRoleForm(false)}
        title={t("roleForm.createTitle")}
        footer={
          <div className={styles.footerEnd}>
            <Button
              variant="secondary"
              size="md"
              onClick={() => setShowAddRoleForm(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="primary"
              size="md"
              type="submit"
              form="add-role-form"
            >
              {t("roleForm.addSubmit")}
            </Button>
          </div>
        }
      >
        <form
          id="add-role-form"
          className={styles.modalForm}
          onSubmit={(e) => {
            e.preventDefault();
            addRole();
          }}
        >
          <Field label={t("roleForm.name")}>
            <Input
              type="text"
              required
              value={newRoleName}
              onChange={(e) => setNewRoleName(e.target.value)}
            />
          </Field>
          <div className={styles.overline}>{t("roleForm.permissionsIntro")}</div>
          <div className={styles.permissionsChecklist}>
            {selectedPermissionsNewRole.map((permission) => (
              <div
                key={`select_permission_role_${permission.id}`}
                className={styles.permissionToggleRow}
              >
                <span className={styles.permissionToggleLabel}>
                  {permissionLabel(permission)}
                </span>
                <Switch
                  checked={permission.selected ?? false}
                  ariaLabel={permissionLabel(permission)}
                  onChange={(checked) =>
                    changePermissions({ ...permission, selected: checked })
                  }
                />
              </div>
            ))}
          </div>
        </form>
      </Modal>

      <Modal
        open={showEditRoleForm}
        onClose={() => setShowEditRoleForm(false)}
        title={t("roleForm.editTitle")}
        subtitle={roleToEdit?.name}
        footer={
          <div className={styles.footerEnd}>
            <Button
              variant="secondary"
              size="md"
              onClick={() => setShowEditRoleForm(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="primary"
              size="md"
              type="submit"
              form="edit-role-form"
            >
              {t("roleForm.editSubmit")}
            </Button>
          </div>
        }
      >
        <form
          id="edit-role-form"
          className={styles.modalForm}
          onSubmit={(e) => {
            e.preventDefault();
            editRole();
          }}
        >
          <Field label={t("roleForm.name")}>
            <Input
              type="text"
              required
              value={roleToEdit?.name ?? ""}
              onChange={(e) => {
                if (roleToEdit) {
                  setRoleToEdit({ ...roleToEdit, name: e.target.value });
                }
              }}
            />
          </Field>
          <div className={styles.overline}>{t("roleForm.permissionsIntro")}</div>
          <div className={styles.permissionsChecklist}>
            {selectedPermissionsNewRole.map((permission) => (
              <div
                key={`edit_permission_role_${permission.id}`}
                className={styles.permissionToggleRow}
              >
                <span className={styles.permissionToggleLabel}>
                  {permissionLabel(permission)}
                </span>
                <Switch
                  checked={permission.selected ?? false}
                  ariaLabel={permissionLabel(permission)}
                  onChange={(checked) =>
                    changePermissions({ ...permission, selected: checked })
                  }
                />
              </div>
            ))}
          </div>
        </form>
      </Modal>
    </div>
  );
}
