# POS F&B — MCP server for AI

MCP (stdio) phơi **toàn bộ tính năng POS** cho AI dùng: thu ngân, bếp/quầy,
QR tại bàn, mang về, ship, admin menu/bàn/user, báo cáo, chấm công/lương,
hub multi-store, quản trị server local.

- Tổng: **97 tools** (`pos-*`), auto-login bằng `POS_USERNAME/POS_PASSWORD`
  hoặc dùng sẵn `POS_TOKEN`.
- POS phải đang chạy (`npm start` → http://localhost:8787 hoặc Cloudflare Worker URL).

## Chạy thử

```powershell
cd mcp
npm install
$env:POS_BASE_URL="http://localhost:8787"
$env:POS_USERNAME="admin"; $env:POS_PASSWORD="admin123"
node server.mjs   # stdio — chờ AI kết nối
```

## Cấu hình cho AI

### Claude Desktop (`%APPDATA%\Claude\claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "pos-fnb": {
      "command": "node",
      "args": ["D:\\pos_fnb\\mcp\\server.mjs"],
      "env": {
        "POS_BASE_URL": "http://localhost:8787",
        "POS_USERNAME": "admin",
        "POS_PASSWORD": "admin123"
      }
    }
  }
}
```

### Opencode / VSCode MCP (`mcp.json`)
```json
{
  "mcpServers": {
    "pos-fnb": {
      "command": "node",
      "args": ["D:/pos_fnb/mcp/server.mjs"],
      "env": {
        "POS_BASE_URL": "http://localhost:8787",
        "POS_USERNAME": "admin",
        "POS_PASSWORD": "admin123"
      }
    }
  }
}
```
Repo đã có sẵn `.vscode/mcp.json` — mở là dùng.

### Kết nối bằng API key (khuyên dùng — không hết hạn)

Tạo key 1 lần (cần đăng nhập admin trước, key chỉ hiện **1 lần**):
bảo AI gọi `pos-admin-api-key-create` với `{"name": "MCP-may-ten"}`,
hoặc gọi trực tiếp:
```powershell
$tok = (Invoke-RestMethod http://localhost:8787/api/auth/login -Method POST `
  -ContentType "application/json" `
  -Body '{"username":"admin","password":"admin123"}').access_token
Invoke-RestMethod http://localhost:8787/api/admin/api-keys -Method POST `
  -Headers @{"Authorization"="Bearer $tok"} -ContentType "application/json" `
  -Body '{"name":"MCP-may-ten"}'
```
Rồi dùng key trong config:
```json
{ "env": { "POS_BASE_URL": "http://localhost:8787", "POS_API_KEY": "pos_..." } }
```
Key `pos_...` sống vĩnh viễn, chỉ lưu hash SHA-256 trên server, thu hồi
bằng `pos-admin-api-key-revoke` (hoặc `DELETE /api/admin/api-keys/:id`).
Key role `staff` (tạo với `"role":"staff"`) chỉ dùng được route thu ngân/bếp,
không vào được route admin — dùng cho máy AI ít quyền.

### Dùng token/Cloudflare (ít dùng)
```json
{ "env": { "POS_BASE_URL": "https://pos-demo.<sub>.workers.dev", "POS_TOKEN": "..." } }
```

## Nhóm tools

| Tiền tố | Tính năng |
|---|---|
| `pos-login/verify/health/changes` | Auth + health + realtime polling |
| `pos-menu/products/categories/tables/orders/history` | Thu ngân |
| `pos-kitchen-*/staff-calls-*` | Bếp/quầy + gọi NV |
| `pos-public-*` | Khách QR tại bàn (public) |
| `pos-takeaway-*` | Mang về (public + thu ngân) |
| `pos-ship-*` | Ship + shipper portal + bật/tắt ship |
| `pos-admin-product/category/table/user/api-key/upload` | Quản trị menu/bàn/user/key |
| `pos-settings-*/pos-admin-settings-*/pos-admin-zalo-test` | Cấu hình + Zalo bot |
| `pos-reports-*` | Doanh thu / chart / bán chạy |
| `pos-attendance-*/pos-employees-*/pos-payroll-*` | Chấm công / nhân sự / lương |
| `pos-hub-*` | Multi-store hub |
| `pos-server-*/pos-sync-*` | Server local (update/restart/log/sync/tunnel) |

Chi tiết từng tool: mở `server.mjs` (mỗi `server.tool("pos-...", "...")` là 1 tính năng,
mô tả tiếng Việt, params có type rõ ràng).
