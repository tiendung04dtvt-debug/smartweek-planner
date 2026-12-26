# SmartWeek — iOS Safari PWA + Vercel Serverless + Neon Postgres

Ứng dụng quản lý lịch tuần thông minh tích hợp Trợ lý AI (Gemini / Groq fallback), quản lý Nhóm phân quyền 3 cấp, thống kê Pomodoro & xuất file lịch `.ics`.

- **Production URL:** https://smartweek-vn.vercel.app
- **Mã nguồn chính:** `mobile/`
  - Frontend iOS Safari PWA: `mobile/App.tsx`, `mobile/src/`, `mobile/public/`, `mobile/scripts/patch-ios-pwa.mjs`
  - Backend Vercel Functions: `mobile/api/index.ts`, `mobile/api/_lib/`, `mobile/api/_routes/`
  - Cấu hình deploy: `mobile/vercel.json`

## Lệnh phát triển & Deploy

```bash
cd mobile
npm install
npm run build:web       # Build PWA + patch iOS Safari meta & safe-area
npx vercel deploy --prod # Deploy bản Production lên Vercel
```

## Quy trình Git Flow & CI/CD (GitHub Actions)

Dự án áp dụng mô hình phân nhánh chuẩn gồm:
- `main`: Nhánh Production ổn định đang chạy tại https://smartweek-vn.vercel.app
- `dev`: Nhánh tích hợp các tính năng đã hoàn thiện trước khi phát hành
- `feature/*`: Các nhánh phát triển tính năng theo phân công thành viên:
  - `feature/backend-auth-workspace` — CSDL 9 bảng PostgreSQL, REST API, Scrypt + JWT, phân quyền Workspace 3 cấp
  - `feature/frontend-calendar-ui` — Giao diện lịch tuần PWA, cảnh báo trùng lịch, nhắc lịch, thống kê, xuất `.ics`, Local Fallback
  - `feature/ai-voice-search` — Trợ lý AI Gemini/Groq, Voice Chat (Groq Whisper STT + TTS), tra cứu tin tức/Wiki thời gian thực
  - `feature/ci-cd-pipeline` — Pipeline tự động kiểm thử TypeScript, kiểm tra rò rỉ `.env`, build PWA và triển khai Vercel (`.github/workflows/ci-cd.yml`)
  - `feature/offline-sync` — Hàng đợi đồng bộ ngoại tuyến (`Offline Sync Queue`) tự động đẩy lịch tạo/sửa/xóa lúc Offline lên Neon PostgreSQL khi có mạng lại
  - `feature/ai-smart-import` — Nhập lịch đa phương thức bằng AI (Ảnh chụp TKB, PDF, Excel `.xlsx`, `.ics`, `.csv`, văn bản mục tiêu) + tự tính khung giờ trống, phát hiện trùng lịch, tự dời giờ & lưu hàng loạt + xuất Excel `.csv`

