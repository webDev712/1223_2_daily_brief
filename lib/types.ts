export interface Handoff {
  id: number;
  status?: "pending" | "accepted" | "declined";
  from_user_id: string;
  to_user_id: string;
  from_name: string;
  to_name: string;
  from_shift_id?: number | null; 
  from_shift_name?: string | null;
  reason: string | null; 
  notes: string | null;
  requested_at?: string | null;
  responded_at?: string | null;
}

export interface Duty
{ user_id: string; name: string; shift_id: number; shift: string; started_at: string; driving: boolean; ended_at: string | null; handed_to: string | null }

export interface SavedBrief {
  id: number;
  department_id: string;
  department_name: string;
  company_name?: string;
  company_timezone?: string;
  is_department_journal: boolean;
  duty_count: number;
  shift_id: number | null;
  duties: Duty[];
  handoffs: Handoff[];
  date: string;
  updated_at: string | null;
  driving: boolean;
  shift: string | null;
  lead_name: string;
  letter: string;
  reports_reviewed: number | null;
  reports_all_count: number | null;
  notes: string | null;
  lead_id: string;
  original_lead_id: string;
  freezed: boolean;
  findings: Finding[] | null;
  projects: Project[];
  reports: Report[];
  tasks: Task[];
  covered: Covered[];
  created_at?: string;
  started_at?: string | null;
  closed_handoff?: { from_name: string; to_name: string; transferred_by: string | null; transferred_at: string } | null;
}

type Assignment = {
  all: {
    assigned: boolean;
    list: string[];
  };
  person: {
    assigned: boolean;
    list: string[];
  };
  department: {
    assigned: boolean;
    list: string[];
  };
};

export interface ReportSchedule {
  slot_key: string;
  position: number;
  once_per: 'day' | 'week' | 'month';
  weekday_mask: number | null;
  month_day: number | null;
  day_time: string;
  shift_id: number | null;
  holder_id: string | null;
  check_before: string | null;
}

export interface InvenassetMaintenanceStep {
  step_id: number;
  text: string;
  meter_id: number;
  meter_name: string;
  meter_type: number;
  report?: number;
  completed?: boolean;
  value?: string | null;
}

export interface InvenassetMaintenancePayload {
  company_id: number;
  task_id: number;
  request_id: number | null;
  equipment_id: number;
  equipment_name: string;
  warehouse_name?: string;
  task_name: string;
  schedule_date: number;
  status: number;
  target_email?: string;
  steps: InvenassetMaintenanceStep[];
}

export interface Report {
  id: number;
  report_id?: number;
  text: string;
  name: string;
  description?: string | null;
  source: string;
  checked: boolean;
  saved_brief_id: number;
  timestamp: string | null;
  archived: boolean;
  once_per: string | null;
  start_at_day: string | null;
  edit: boolean;
  assigned_to: Assignment;
  day_time: string;
  metric?: string;
  metric_range_from?: number;
  metric_range_to?: number;
  target_from?: number | null;
  target_to?: number | null;
  department_id?: number;
  holder_id?: string | null;
  default_holder_id?: string;
  backup_start_at_day?: string;
  backup_holder_id?: string;
  check_before?: string;
  planned_holder_id?: string | null;
  planned_holder_name?: string | null;
  is_time_off_cover?: boolean;
  holder_name?: string | null;
  completed_by?: string | null;
  completed_by_name?: string | null;
  cancelled_at?: string | null;
  transfer_at?: string | null;
  transferred_from?: string | null;
  schedules?: ReportSchedule[];
  slot_key?: string;
  slot_position?: number | null;
  shift_id?: number | null;
  shift_name?: string | null;
  external_source?: string | null;
  external_id?: string | null;
  external_payload?: InvenassetMaintenancePayload | null;
}

export interface InvenassetSupplyItem {
  request_id: number;
  product_id: number;
  product_name: string;
  custom_id?: string;
  qty: number;
  unit?: string;
  status: string;
  ordered_at?: string;
}

export interface Finding {
  id?: string;
  resolved?: boolean;
  text?: string;
  created_at?: string;
  type: string;
  description: string;
  user_id?: string;
  category?: string;
  assigned_to_user_id?: string | null;
  action_tracker_id?: string | null;
  send_to_action_tracker?: any | null;
  photo?: string[] | null;
  invenasset?: {
    company_id?: number;
    request_id?: number;
    equipment_name?: string;
    equipment?: number;
    type?: number;
    assignee?: string;
    target?: 'equipment' | 'supply';
    warehouse_id?: number;
    warehouse_name?: string;
    requests?: InvenassetSupplyItem[];
    status?: string;
    resolved_at?: string;
    items?: any;
  };
}

export interface Project {
  id: string;
  text: string;
  completed: boolean;
}

export interface Task {
  id: string;
  text: string;
  task_type: string;
  checked: boolean;
  roll_to_next_brief: boolean;
  user_id?: string | null;
  author_name?: string | null;
  assigned_to_user_id?: string | null;
  assigned_to_name?: string | null;
  created_at?: Date | null;
}

export interface TimeOffReport {
  report_id: number;
  date: string;
  slot_key: string;
  department_id: string;
  name?: string;
  department_name?: string;
  day_time?: string;
  shift_name?: string | null;
  check_before?: string | null;
  locked?: boolean;
  replacement_user_id?: string | null;
  replacement_name?: string | null;
}

export interface TimeOffPeriod {
  id: string;
  employee_id: string;
  employee_name: string;
  start_date: string;
  end_date: string;
  reports: TimeOffReport[];
}

export type DemoMember = { id: string; name: string; role: string };

export interface User {
  demoUsers?: DemoMember[];
  id: string,
  email: string,
  name: string,
  role: string,
  user_role: string,
  lead_letter: string,
  phone: string,
  archived: boolean,
  department: string | null,
  department_id?: string | null,
  permissions: DBPermissions,
  selectedAnotherRole: boolean,
  selectedAnotherDepartment: boolean,
  newDepartment: string | undefined,
  role_id: string,
  company_id: string,
  main_admin_id: string | null,
  timezone: string,
  created_at?: Date | string | null,
  smrt_employee_ids?: number[],
}

export interface UserForChat extends User {
  open: boolean,
  sendMessageToGroupSelected: boolean,
}

export interface Shift {
  id: string,
  name: string,
  archived: boolean,
  company_id: string,
  department_id?: string | null,
  working_days_mask?: number,
  working_days?: boolean[],
}

export interface Covered {
  id: string,
  driver_id?: string,
  driver_name?: string,
  covering_user_id?: string | null,
  covering_for: string,
  route_zone: string,
  van: string,
  stops: number,
  windows: string,
}

export interface Department {
  id: string,
  name: string,
  is_main: boolean,
  working_days_mask?: number,
  working_days?: boolean[],
  finish_time?: string | null,
  users?: User[],
}

export interface Permission {
  id: number,
  name: string,
  js_name: keyof DBPermissions,
}

export interface SelectedPermission extends Permission {
  selected: boolean
}

export interface DBPermissions {
  [key: string]: boolean;
  
  add_users: boolean;
  add_roles: boolean,
  see_brief: boolean;
  edit_reports: boolean;
  update_brief: boolean;
  handoff_brief: boolean;
  see_dashboard: boolean;
  see_all_briefs: boolean;
  see_team_roles: boolean;
  see_app_settings: boolean;
  see_reports_page: boolean;
  edit_app_settings: boolean;
  see_briefs_history: boolean;
  see_profile_settings: boolean;
  edit_profile_settings: boolean;
  archive_give_access_users: boolean;
  see_production_dashboard: boolean;
  send_messages_to_all: boolean;
  see_other_employees_messages: boolean;
  see_action_tracker: boolean;
  edit_action_tracker: boolean;
  add_actions_to_io: boolean;
}

export interface Role {
  id: string,
  name: string,
  permissions: DBPermissions
}

export interface ProductionRow {
  id: string,
  external_id: number,
  date: string,
  employee_name: string,
  department: string,
  pieces: number,
  value: number,
  ppoh: number,
  hours: number,
  target_ppoh: number,
  delta_ppoh: number,
  efficiency: number,
  notes: string,
  waitingForEndEdit: boolean,
  user_id?: string | null,
}

export interface Message {
  id: string,
  from_user: string,
  to_user: string,
  text: string,
  read: boolean,
  timestamp: string,
}

export interface NewMessage {
  text: string;
  from_user: string;
  to_user: string;
  timestamp: Date;
};

export interface Action {
  id: string;
  text: string;
  date: string;
  user_id: string;
}

export interface DailyLogRow {
  id?: string;
  date: string;
  user_id: string;
  u_name?: string;
  assigned_to_user_id?: string | null;
  assigned_to_name?: string | null;
  department_id: string;
  d_name?: string;
  shift: string;
  category: string;
  text: string;
  date_resolved: string | null;
  status: string;
  severity: string;
  actions: Action[] | null;
  saved_brief_id?: number | null;
  finding_id?: string | null;
  brief_date?: string | null;
  brief_department_id?: string | null;
}

export interface IdName {
  id: string | number,
  name: string,
} 

export interface FiltersData {
  statuses: string[],
  employees: IdName[],
  departments: IdName[],
  severities: string[],
  categories: string[],
}

export type DayOffScope = "company" | "departments" | "shifts";
export type DayOffRepeat = "none" | "yearly" | "monthly";

export interface CompanyDayOff {
  id: string;
  date: string;
  name: string;
  repeats: DayOffRepeat;
  scope: DayOffScope;
  departmentIds: string[];
  shiftIds: string[];
}

export interface Company {
  has_reports?: boolean,
  id: string,
  timezone: string,
  name: string,
  main_admin_id: string,
  logo: string,
  plan_id: string,
  stripe_customer_id: string,
  created_at: string,
  leads_can_edit_schedule?: boolean,
  // colors: string,
  invenasset_connected?: boolean,
}

export interface CompanyToDisplay extends Company {
  admin_name: string | undefined;
  plan_name: string | undefined;
}

export interface Plan {
  id: string,
  name: string,
  price: number,
  max_users: number,
  additional_features: string[],
}

export interface Billing {
  id: string,
  company_id: string,
  plan_id: string,
  date_from: string,
  date_to: string,
  stripe_subscription_id: string,
  stripe_price_id: string,
}

export interface PrivacyPageTopicInterface {
  id?: number,
  header: string,
  description: string,
}
