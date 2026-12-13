BEGIN;

ALTER TABLE report ADD COLUMN IF NOT EXISTS description text;
ALTER TABLE saved_report ADD COLUMN IF NOT EXISTS description text;

ALTER TABLE smrt_employee ADD COLUMN IF NOT EXISTS ppoh_targets jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS time_off_period (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid NOT NULL REFERENCES company(id),
    employee_id uuid NOT NULL REFERENCES website_user(id),
    start_date date NOT NULL,
    end_date date NOT NULL,
    created_by uuid NOT NULL REFERENCES website_user(id),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS time_off_report (
    period_id uuid NOT NULL REFERENCES time_off_period(id) ON DELETE CASCADE,
    report_id integer NOT NULL REFERENCES report(id),
    replacement_user_id uuid REFERENCES website_user(id),
    PRIMARY KEY (period_id, report_id)
);

ALTER TABLE saved_report ADD COLUMN IF NOT EXISTS is_time_off_cover boolean NOT NULL DEFAULT false;

ALTER TABLE time_off_report ADD COLUMN IF NOT EXISTS coverage_date date;
ALTER TABLE time_off_report ADD COLUMN IF NOT EXISTS slot_key uuid;
ALTER TABLE time_off_report ADD COLUMN IF NOT EXISTS department_id uuid REFERENCES department(id);
ALTER TABLE time_off_report DROP CONSTRAINT IF EXISTS time_off_report_pkey;

WITH previous AS (
    DELETE FROM time_off_report WHERE coverage_date IS NULL RETURNING *
)
INSERT INTO time_off_report (period_id, report_id, replacement_user_id, coverage_date, slot_key, department_id)
SELECT previous.period_id, previous.report_id, previous.replacement_user_id, day.date::date, s.slot_key, d.id
FROM previous
JOIN time_off_period tp ON tp.id = previous.period_id
JOIN report r ON r.id = previous.report_id AND r.company_id = tp.company_id
JOIN report_schedule s ON s.report_id = r.id AND s.company_id = tp.company_id AND s.holder_id = tp.employee_id
JOIN department d ON d.company_id = tp.company_id AND d.is_main
    AND (r.assigned_to->'all'->>'assigned' = 'true'
        OR (r.assigned_to->'department'->>'assigned' = 'true'
            AND r.assigned_to->'department'->'list' @> jsonb_build_array(d.id::text)))
CROSS JOIN LATERAL generate_series(tp.start_date::timestamp, tp.end_date::timestamp, interval '1 day') day(date)
WHERE s.once_per = 'day'
    OR (s.once_per = 'month' AND s.month_day = EXTRACT(DAY FROM day.date)::int)
    OR (s.once_per = 'week' AND (s.weekday_mask & (1 << EXTRACT(DOW FROM day.date)::int)) <> 0);

ALTER TABLE time_off_report ALTER COLUMN coverage_date SET NOT NULL;
ALTER TABLE time_off_report ALTER COLUMN slot_key SET NOT NULL;
ALTER TABLE time_off_report ALTER COLUMN department_id SET NOT NULL;
ALTER TABLE time_off_report ADD PRIMARY KEY (period_id, report_id, coverage_date, slot_key, department_id);

ALTER TABLE ppoh_master ADD COLUMN IF NOT EXISTS below_excused boolean;

COMMIT;
