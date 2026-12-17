import starterLibraryData from "./starterLibrary.json";

export interface StarterScheduleTemplate {
  once_per: "day" | "week" | "month";
  weekday_mask: number | null;
  month_day: number | null;
  day_time: "opening" | "midday" | "closing" | "ongoing";
  check_before: string | null;
}

export interface StarterReportTemplate {
  key: string;
  name: string;
  source: string;
  metric: string;
  metric_range_from: number;
  metric_range_to: number;
  schedules: StarterScheduleTemplate[];
}

export interface StarterDepartmentTemplate {
  key: string;
  name: string;
  description: string;
  reports: StarterReportTemplate[];
}

export interface StarterLibraryPayload {
  departments: StarterDepartmentTemplate[];
}

export function getStarterLibrary(): StarterLibraryPayload {
  return starterLibraryData as StarterLibraryPayload;
}
