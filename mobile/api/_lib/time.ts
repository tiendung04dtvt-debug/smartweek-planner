const VN_TZ = "Asia/Ho_Chi_Minh";

export function getVNDateKey(date: Date | string = new Date()): string {
  const d = date instanceof Date ? date : new Date(date);
  return d.toLocaleDateString("en-CA", { timeZone: VN_TZ });
}

export function formatVNTime(date: Date | string): string {
  const d = date instanceof Date ? date : new Date(date);
  return d.toLocaleTimeString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: VN_TZ,
  });
}

export function makeVNIso(dayOffset: number, hour: number, minute = 0): string {
  const todayYmd = getVNDateKey(new Date());
  const base = new Date(`${todayYmd}T12:00:00+07:00`);
  base.setDate(base.getDate() + dayOffset);
  const targetYmd = getVNDateKey(base);
  const hh = String(hour).padStart(2, "0");
  const mm = String(minute).padStart(2, "0");
  return new Date(`${targetYmd}T${hh}:${mm}:00+07:00`).toISOString();
}

export function buildWeekRefVN(): string {
  const now = new Date();
  const vnToday = getVNDateKey(now);
  const vnTime = formatVNTime(now);
  const base = new Date(`${vnToday}T12:00:00+07:00`);
  const days = ["Chủ Nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
  const list = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(base.getTime() + i * 86_400_000);
    const ymd = getVNDateKey(d);
    return `- ${days[d.getDay()]}: ${ymd}${i === 0 ? " (Hôm nay)" : i === 1 ? " (Ngày mai)" : ""}`;
  }).join("\n");
  return `Thời điểm hiện tại (giờ Việt Nam UTC+7): ${vnToday} ${vnTime} (${days[base.getDay()]})\nBảng quy đổi 7 ngày tới:\n${list}`;
}
