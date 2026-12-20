import type { Shift } from "@/lib/types";

export function sortShifts(shifts: Shift[]): Shift[] {
  return [...shifts].sort((a: Shift, b: Shift) => {
    const toMinutes = (name: string) => {
      const [time, period] = name.split(" ");
      const [hour, minutes] = time.split(":").map(Number);

      let hours = hour;
      if (period === "PM" && hours !== 12) hours += 12;
      if (period === "AM" && hours === 12) hours = 0;

      return hours * 60 + minutes;
    };

    return toMinutes(a.name) - toMinutes(b.name);
  });
}
