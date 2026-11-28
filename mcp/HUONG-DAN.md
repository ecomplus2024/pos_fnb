# Hướng dẫn sử dụng MCP POS-F&B

MCP `pos-fnb` cho AI thao tác trực tiếp với phần mềm POS qua 97 tools.
Đọc file này từ đầu đến cuối trước khi dùng.

## 1. Nguyên lý (hiểu 30 giây)

```
Bạn chat → AI → MCP (mcp/server.mjs) → HTTP → Server POS (:8787) → SQLite/D1
```

- MCP **không chứa dữ liệu**, chỉ là cầu nối dịch lời bạn thành API calls.
- Server POS ở đâu cũng được: PC (`npm start`), **app APK trên tablet**,
  Cloudflare Workers — chỉ cần AI tới được địa chỉ HTTP của nó.
- Mọi tool tên bắt đầu `pos-`. Tool cần quyền thu ngân/admin sẽ tự login
  bằng `POS_USERNAME/POS_PASSWORD` trong config.

## 2. Kết nối lần đầu

1. `cd mcp && npm install` (1 lần duy nhất).
2. Bảo đảm server POS đang chạy: mở `http://localhost:8787/api/health`
   thấy `{"ok":true}` là được. Nếu dùng tablet: `http://<IP-tablet>:8787`.
3. Khai báo MCP cho client đang dùng (xem `README.md` — Claude Desktop,
   VSCode, Opencode đều có mẫu). Nhớ sửa `POS_BASE_URL` cho đúng máy POS.
4. Kiểm tra: bảo AI gọi `pos-health`. Trả về `ok:true` = thông.

## 3. Nói chuyện với AI thế nào (quan trọng nhất)

Bạn **không cần nhớ tên tool**. Cứ nói tiếng Việt công việc cần làm,
AI tự chọn tool. Ví dụ:

| Bạn nói | AI tự làm |
|---|---|
| "Bàn nào đang có khách?" | `pos-tables-list` |
| "Doanh thu hôm nay bao nhiêu?" | `pos-reports-stats` |
| "Món nào bán chạy tuần này?" | `pos-reports-product-sales` + khoảng ngày |
| "Thêm món Cà phê muối 30k vào danh mục Cà phê" | `pos-categories-list` tìm id → `pos-admin-product-create` |
| "Tăng giá Trà sữa lên 50k" | `pos-products-list` tìm id → `pos-admin-product-update` |
| "Hết món Sinh tố bơ" | `pos-admin-product-update` (`available:false`) |
| "Chuyển Bàn 2 sang Bàn 5" | `pos-tables-transfer` |
| "Bếp đang có mấy món chưa làm?" | `pos-kitchen-orders` / `pos-kitchen-count` |
| "Khách bàn 3 gọi thêm 2 cà phê" | `pos-public-items` xem bill → `pos-orders-create` |
| "Chấm công cho An ca sáng" | `pos-attendance-staff` tìm id → `pos-attendance-check` |
| "Tính lương tháng này cho Bình" | `pos-attendance-list` → `pos-payroll-create` |
| "Có bản code mới không? Cập nhật đi" | `pos-server-check` → `pos-server-update` |
| "Còn ship không, tắt ship đi" | `pos-ship-mode-set` (`enabled:false` + lý do) |

Mẹo đặt câu hỏi hiệu quả:
- Nêu **tên thật** trong quán (tên món, tên bàn, tên NV) — AI tự tra id.
- Nêu **khoảng thời gian** khi hỏi báo cáo ("hôm nay", "tuần này", "tháng 10").
- Việc nguy hiểm (xóa món, xóa user, cập nhật server) — AI sẽ hỏi lại
  trước khi làm; cứ xác nhận rõ "làm đi".

## 4. Quy tắc an toàn

- **Đừng cho AI `POS_API_KEY` của admin vào máy lạ** — key = full quyền,
  không hết hạn. Máy chỉ cần đọc/bán hàng thì tạo key role `staff`.
- Tool `pos-admin-*`, `pos-server-update/restart`, `pos-payroll-*` thay đổi
  dữ liệu thật. Kiểm tra bill/khoảng ngày trước khi xác nhận.
- `pos-server-update` làm server restart ~2s, màn POS gián đoạn — chỉ bấm
  lúc quán vắng khách.
- Backup trước khi nghịch: copy file `data/pos.db` (PC) hoặc theo hướng dẫn
  backup trên tablet.

## 5. Sự cố thường gặp

| Hiện tượng | Nguyên nhân → cách sửa |
|---|---|
| AI báo `fetch failed` | Server POS chưa chạy, hoặc sai `POS_BASE_URL`. Mở URL `/api/health` trên trình duyệt kiểm tra. |
| `401 / Chỉ admin` | Sai user/pass hoặc token hết hạn. Gọi `pos-login` lấy token mới, hoặc sửa env rồi restart client AI. |
| Trỏ tablet mà không tới | Khác mạng WiFi; tablet sleep (mở app lên); IP đổi (xem IP mới trên màn hình app, sửa `POS_BASE_URL`). |
| Không thấy tool `pos-*` | Client AI chưa load MCP: restart client sau khi sửa config; VSCode mở lại cửa sổ. |
| Update code xong POS lỗi | Vào Admin → Hệ thống server → Xem log (`pos-server-logs`), hoặc restart (`pos-server-restart`). |

## 6. Tham khảo nhanh theo vai trò

- **Thu ngân**: `pos-menu`, `pos-tables-list/pay/transfer`, `pos-orders-create/history`,
  `pos-order-item-update/delete`, `pos-takeaway-list/complete`, `pos-staff-calls-list/resolve`.
- **Bếp/quầy**: `pos-kitchen-orders/count/cancellations`, `pos-kitchen-item-status/batch`.
- **Chủ quán**: `pos-reports-*`, `pos-admin-product/category/table/user-*`,
  `pos-settings-*/pos-admin-settings-*`, `pos-admin-zalo-test`, `pos-ship-mode-set`.
- **Chấm công/lương**: `pos-attendance-*`, `pos-employees-*`, `pos-payroll-*`.
- **Kỹ thuật**: `pos-server-info/check/update/restart/logs`, `pos-sync-status/now/test`.
- **Giả lập khách**: `pos-public-*` (QR bàn), `pos-takeaway-*`, `pos-ship-*`.
