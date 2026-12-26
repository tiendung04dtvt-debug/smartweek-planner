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

export function buildWeekRefVN(daysAhead = 7, anchorIso?: string): string {
  const now = new Date();
  const vnToday = getVNDateKey(now);
  const vnTime = formatVNTime(now);
  const startYmd = anchorIso && !Number.isNaN(Date.parse(anchorIso)) ? getVNDateKey(anchorIso) : vnToday;
  const base = new Date(`${startYmd}T12:00:00+07:00`);
  const todayBase = new Date(`${vnToday}T12:00:00+07:00`);
  const days = ["Chủ Nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
  const list = Array.from({ length: Math.min(21, Math.max(7, daysAhead)) }, (_, i) => {
    const d = new Date(base.getTime() + i * 86_400_000);
    const ymd = getVNDateKey(d);
    const diffFromToday = Math.round((d.getTime() - todayBase.getTime()) / 86_400_000);
    const tag = diffFromToday === 0 ? " (Hôm nay)" : diffFromToday === 1 ? " (Ngày mai)" : "";
    return `- ${days[d.getDay()]}: ${ymd}${tag}`;
  }).join("\n");
  return `Thời điểm hiện tại (giờ Việt Nam UTC+7): ${vnToday} ${vnTime} (${days[todayBase.getDay()]})\nBảng quy đổi ngày (UTC+7):\n${list}`;
}
