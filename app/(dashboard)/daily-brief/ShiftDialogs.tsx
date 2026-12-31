import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button, Field, Input, Modal, Select } from "@/app/src/ui";
import type { Shift } from "@/lib/types";
import modalStyles from "./dailyBriefModals.module.css";

type Props = {
  open: boolean;
  shifts: Shift[];
  selectedShift: string;
  setSelectedShift: (value: string) => void;
  onClose: () => void;
  onConfirm: () => void;
  onAdd?: (from: string, to: string) => Promise<boolean>;
  autoMatchedDepartments?: string[];
  unmatchedDepartments?: { departmentId: string; departmentName: string; options: Shift[] }[];
  extraShifts?: Record<string, string>;
  onExtraShiftChange?: (departmentId: string, shiftId: string) => void;
};

export default function ShiftDialogs({
  open,
  shifts,
  selectedShift,
  setSelectedShift,
  onClose,
  onConfirm,
  onAdd,
  autoMatchedDepartments = [],
  unmatchedDepartments = [],
  extraShifts = {},
  onExtraShiftChange,
}: Props) {
  const translation = useTranslations("DailyBrief");
  const [showAddShift, setShowAddShift] = useState(false);
  const [shiftFrom, setShiftFrom] = useState('08:00');
  const [shiftTo, setShiftTo] = useState('16:00');
  const missingExtraShift = Boolean(selectedShift) && unmatchedDepartments.some(
    dept => dept.options.length > 0 && !extraShifts[dept.departmentId]
  );

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={translation('join_shift_title')}
        subtitle={translation('selecting_shift_is')}
        footer={
          <div className={modalStyles.footerBetween}>
            {onAdd ? (
              <Button variant="ghost" size="sm" onClick={() => {setShowAddShift(true)}}>+ {translation('add_shift')}</Button>
            ) : <span />}
            <div className={modalStyles.inlineActions}>
              <Button variant="secondary" size="md" onClick={onClose}>{translation('cancel')}</Button>
              <Button
                variant="primary"
                size="md"
                disabled={!selectedShift || missingExtraShift}
                onClick={onConfirm}
              >
                {translation('confirm')}
              </Button>
            </div>
          </div>
        }
      >
        <div className={modalStyles.stack}>
          <div className={modalStyles.shiftList}>
            {shifts.map((s: Shift) => {
              const selected = String(s.id) === String(selectedShift);
              return (
                <button
                  type="button"
                  key={s.id}
                  onClick={() => setSelectedShift(String(s.id))}
                  className={`${modalStyles.shiftOption} ${selected ? modalStyles.shiftOptionSelected : ''}`}
                >
                  <span className={modalStyles.shiftRadio} />
                  <span className={modalStyles.shiftMeta}>
                    <span className={modalStyles.shiftName}>{s.name}</span>
                  </span>
                </button>
              );
            })}
          </div>
          {selectedShift && autoMatchedDepartments.length > 0 && (
            <div className={modalStyles.infoBanner}>
              <span>{translation('join_shift_auto_departments', { departments: autoMatchedDepartments.join(', ') })}</span>
            </div>
          )}
          {selectedShift && unmatchedDepartments.map(dept => (
            dept.options.length > 0 ? (
              <Field key={dept.departmentId} label={translation('join_shift_for_department', { department: dept.departmentName })}>
                <Select
                  value={extraShifts[dept.departmentId] ?? ''}
                  onChange={e => onExtraShiftChange?.(dept.departmentId, e.target.value)}
                >
                  <option value="">{translation('select_shift')}</option>
                  {dept.options.map(s => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </Select>
              </Field>
            ) : null
          ))}
          <div className={modalStyles.infoBanner}>
            <span>{translation('join_shift_note')}</span>
          </div>
        </div>
      </Modal>
      <Modal
        open={showAddShift}
        onClose={() => setShowAddShift(false)}
        title={translation('addTitle')}
        footer={
          <div className={modalStyles.footerEnd}>
            <Button variant="secondary" size="md" onClick={() => setShowAddShift(false)}>{translation('cancel')}</Button>
            <Button variant="primary" size="md" disabled={!shiftFrom || !shiftTo} onClick={async () => {
                if (await onAdd?.(shiftFrom, shiftTo)) setShowAddShift(false);
              }}>{translation('confirm')}</Button>
          </div>
        }
      >
        <div className={modalStyles.rowTwo}>
          <Field label={translation('from')}>
            <Input type="time" value={shiftFrom} onChange={(e) => setShiftFrom(e.target.value)} required />
          </Field>
          <Field label={translation('to')}>
            <Input type="time" value={shiftTo} onChange={(e) => setShiftTo(e.target.value)} required />
          </Field>
        </div>
      </Modal>
    </>
  );
}
