import type { Pool } from "pg";

export interface SmrtCompanyConfig {
  companyId: string;
  smrtUrl: string;
  apiKey: string;
}

export interface SmrtSyncOptions {
  dates?: string[];
  daysBack?: number;
}

export interface SmrtCompanySyncResult {
  ok: boolean;
  companyId: string;
  status?: "synced" | "skipped_locked";
  timeZone?: string;
  dates?: string[];
  inserted?: number;
  error?: string;
}

export interface EmployeePerformance {
  timeZone: string;
  external_id: number;
  date: string;
  department: string;
  pieces: number;
  value: number;
  hours: number;
  ppoh: number;
  timeline: { timestamp: number; pieces: number }[];
}

export function fetchEmployeePerformance(smrtUrl: string, apiKey: string, date: string, employeeId: string, department: string): Promise<EmployeePerformance>;
export interface EmployeeDayPerformance {
  timeZone: string;
  operations: Omit<EmployeePerformance, 'timeZone'>[];
  events: { timestamp: number; operation: string }[];
}

export function fetchEmployeePerformance(smrtUrl: string, apiKey: string, date: string, employeeId: string): Promise<EmployeeDayPerformance>;
export function fetchPressGoal(smrtUrl: string, apiKey: string, staffId: string): Promise<number>;
export function extractGraphqlFromJwt(token: string): string | null;
export function resolveCompanies(pool: Pool): Promise<SmrtCompanyConfig[]>;
export function syncCompanyPpoh(pool: Pool, companyConfig: SmrtCompanyConfig, options?: SmrtSyncOptions): Promise<Omit<SmrtCompanySyncResult, "ok">>;
export function syncAllCompanies(pool: Pool, options?: SmrtSyncOptions): Promise<SmrtCompanySyncResult[]>;
