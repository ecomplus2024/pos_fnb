#!/usr/bin/env node
/**
 * POS F&B — MCP server for AI.
 * Exposes TAT CA tinh nang cua phan mem qua MCP tools (stdio).
 *
 * Config (env):
 *   POS_BASE_URL  default http://localhost:8787
 *   POS_API_KEY   API key dai han pos_... (uu tien nhat — tao bang pos-admin-api-key-create)
 *   POS_TOKEN     Bearer token admin/staff
 *   POS_USERNAME / POS_PASSWORD  tu dong login lay token neu khong co key/token
 *
 * Chay:  node mcp/server.mjs   (stdio)
 * Test:  POS_BASE_URL=http://localhost:8787 node mcp/server.mjs
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({ name: "pos-fnb", version: "1.0.0" });

// ---------- HTTP helper ----------
let cachedToken = process.env.POS_API_KEY || process.env.POS_TOKEN || null;
const baseUrl = () => (process.env.POS_BASE_URL || "http://localhost:8787").replace(/\/$/, "");

async function loginAuto() {
  if (cachedToken) return cachedToken;
  const u = process.env.POS_USERNAME || "admin";
  const p = process.env.POS_PASSWORD || process.env.ADMIN_PASSWORD || "admin123";
  const r = await fetch(`${baseUrl()}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: u, password: p }),
  });
  if (!r.ok) throw new Error(`Auto-login failed ${r.status}: ${await r.text()}`);
  const j = await r.json();
  cachedToken = j.access_token || j.token;
  if (!cachedToken) throw new Error("Login OK but no access_token");
  return cachedToken;
}

async function posFetch(path, { method = "GET", body, query, auth = true, token } = {}) {
  let tok = token || cachedToken;
  if (auth && !tok) tok = await loginAuto();
  let url = baseUrl() + path;
  if (query) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    const s = qs.toString();
    if (s) url += "?" + s;
  }
  const res = await fetch(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(tok ? { Authorization: `Bearer ${tok}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = { _raw: text }; }
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 500)}`);
  return data;
}

const out = (d) => ({ content: [{ type: "text", text: typeof d === "string" ? d : JSON.stringify(d, null, 2) }] });

// zod helpers
const ItemInput = z.object({
  product_id: z.number(),
  quantity: z.number().default(1),
  size_id: z.number().optional(),
  note: z.string().optional(),
  notes: z.string().optional(),
  toppings: z.array(z.any()).optional(),
});
const DateStr = z.string().optional().describe("YYYY-MM-DD");

// ---------- AUTH / HEALTH ----------
server.tool("pos-login", "Dang nhap thu ngan/admin, tra ve access_token", {
  username: z.string(), password: z.string(),
  baseUrl: z.string().optional(),
}, async ({ username, password, baseUrl: b }) => {
  const base = (b || process.env.POS_BASE_URL || "http://localhost:8787").replace(/\/$/, "");
  const r = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Login failed ${r.status}: ${JSON.stringify(j)}`);
  if (j.access_token) cachedToken = j.access_token;
  return out(j);
});

server.tool("pos-verify", "Kiem tra token hien tai", { token: z.string().optional() }, async ({ token }) =>
  out(await posFetch("/api/auth/verify", { auth: true, token })));
server.tool("pos-health", "Health check server POS (khong can auth)", {}, async () =>
  out(await posFetch("/api/health", { auth: false })));
server.tool("pos-changes", "Polling thay doi de realtime (ctx=all|kitchen, unit=kitchen|counter)", {
  ctx: z.string().optional(), unit: z.string().optional(),
}, async ({ ctx, unit }) => out(await posFetch("/api/changes", { query: { ctx, unit } })));

// ---------- THU NGAN ----------
server.tool("pos-menu", "Lay menu thu ngan: categories + products + sizes + toppings", {}, async () => out(await posFetch("/api/menu")));
server.tool("pos-products-list", "Danh sach san pham (loc available=true/false)", { available: z.string().optional() }, async ({ available }) => out(await posFetch("/api/products", { query: { available } })));
server.tool("pos-categories-list", "Danh sach danh muc", {}, async () => out(await posFetch("/api/products/categories")));
server.tool("pos-tables-list", "So do ban realtime + doanh thu + order pending", {}, async () => out(await posFetch("/api/tables")));
server.tool("pos-tables-pay", "Thanh toan ban: dong order pending", {
  table_id: z.number(), payment_method: z.enum(["cash", "transfer"]).default("cash"), table_position: z.string().optional(),
}, async ({ table_id, payment_method, table_position }) => out(await posFetch(`/api/tables/${table_id}/pay`, { method: "POST", body: { payment_method, table_position } })));
server.tool("pos-tables-transfer", "Chuyen ban (gop/tach bill)", {
  old_table_id: z.number(), new_table_id: z.number(),
}, async ({ old_table_id, new_table_id }) => out(await posFetch("/api/tables/transfer", { method: "POST", body: { old_table_id, new_table_id } })));
server.tool("pos-orders-list", "50 don moi nhat (thu ngan)", {}, async () => out(await posFetch("/api/orders")));
server.tool("pos-orders-create", "Tao order thu ngan tai ban / mang ve / ship noi bo", {
  table_id: z.number().optional(), table_position: z.string().optional(),
  order_type: z.enum(["dine_in", "takeaway", "ship"]).optional(),
  payment_method: z.string().optional(), customer_name: z.string().optional(),
  customer_phone: z.string().optional(), ship_address: z.string().optional(),
  latitude: z.number().optional(), longitude: z.number().optional(),
  items: z.array(ItemInput),
}, async (a) => out(await posFetch("/api/orders", { method: "POST", body: a })));
server.tool("pos-orders-history", "Lich su don completed (loc theo table_id)", { table_id: z.number().optional() }, async ({ table_id }) => out(await posFetch("/api/orders/history", { query: { table_id } })));
server.tool("pos-order-item-update", "Sua so luong mon (thu ngan). qty<=0 se xoa", {
  order_id: z.number(), item_id: z.number(), quantity: z.number(),
}, async ({ order_id, item_id, quantity }) => out(await posFetch(`/api/orders/${order_id}/items/${item_id}`, { method: "PUT", body: { quantity } })));
server.tool("pos-order-item-delete", "Xoa mon khoi order (thu ngan)", {
  order_id: z.number(), item_id: z.number(),
}, async ({ order_id, item_id }) => out(await posFetch(`/api/orders/${order_id}/items/${item_id}`, { method: "DELETE" })));

// ---------- BEP / QUAY ----------
server.tool("pos-kitchen-orders", "Mon cho bep/quay (unit=kitchen|counter)", { unit: z.string().optional() }, async ({ unit }) => out(await posFetch("/api/orders/kitchen", { query: { unit } })));
server.tool("pos-kitchen-count", "Dem so don pending theo unit", { unit: z.string().optional() }, async ({ unit }) => out(await posFetch("/api/orders/kitchen/count", { query: { unit } })));
server.tool("pos-kitchen-cancellations", "Su kien huy/giam mon (hours 1-72, default 12)", {
  unit: z.string().optional(), hours: z.number().optional(),
}, async ({ unit, hours }) => out(await posFetch("/api/orders/kitchen/cancellation-events", { query: { unit, hours } })));
server.tool("pos-kitchen-item-status", "Cap nhat trang thai mon: pending|processing|completed", {
  item_id: z.number(), status: z.enum(["pending", "processing", "completed"]),
}, async ({ item_id, status }) => out(await posFetch(`/api/admin/order-items/${item_id}/status`, { method: "PUT", body: { status } })));
server.tool("pos-kitchen-batch", "Dong bo batch offline (changes JSON string)", {
  changes: z.string().describe('JSON: [{"itemId":1,"status":"completed"}]'),
}, async ({ changes }) => out(await posFetch("/api/sync/kitchen-batch", { method: "POST", body: { changes: JSON.parse(changes) } })));
server.tool("pos-staff-calls-list", "Danh sach khach goi nhan vien hom nay", {}, async () => out(await posFetch("/api/staff-calls")));
server.tool("pos-staff-calls-resolve", "Xu ly xong cuoc goi nhan vien", { call_id: z.number() }, async ({ call_id }) => out(await posFetch(`/api/staff-calls/${call_id}/resolve`, { method: "POST" })));

// ---------- KHACH QR TAI BAN (public) ----------
server.tool("pos-public-menu", "Menu QR tai ban (public, khong can auth)", { table_id: z.number() }, async ({ table_id }) => out(await posFetch(`/api/public/menu/${table_id}`, { auth: false })));
server.tool("pos-public-table-state", "Trang thai ban (co pending khong)", { table_id: z.number() }, async ({ table_id }) => out(await posFetch(`/api/public/table-state/${table_id}`, { auth: false })));
server.tool("pos-public-items", "Mon khach da goi tai ban", { table_id: z.number() }, async ({ table_id }) => out(await posFetch(`/api/public/items/${table_id}`, { auth: false })));
server.tool("pos-public-order-create", "Khach goi mon qua QR", {
  table_id: z.number(), table_position: z.string().optional(), customer_session_id: z.string().optional(),
  request_token: z.string().optional(), items: z.array(ItemInput),
}, async (a) => out(await posFetch("/api/public/orders", { method: "POST", body: a, auth: false })));
server.tool("pos-public-order-item-update", "Khach sua so luong mon", {
  order_id: z.number(), item_id: z.number(), quantity: z.number(),
}, async ({ order_id, item_id, quantity }) => out(await posFetch(`/api/public/orders/${order_id}/items/${item_id}`, { method: "PUT", body: { quantity }, auth: false })));
server.tool("pos-public-order-item-delete", "Khach xoa mon (chan mon completed)", {
  order_id: z.number(), item_id: z.number(),
}, async ({ order_id, item_id }) => out(await posFetch(`/api/public/orders/${order_id}/items/${item_id}`, { method: "DELETE", auth: false })));
server.tool("pos-public-call-staff", "Khach goi nhan vien", {
  table_id: z.number(), reason: z.string().optional(),
}, async (a) => out(await posFetch("/api/public/call-staff", { method: "POST", body: a, auth: false })));

// ---------- MANG VE ----------
server.tool("pos-takeaway-menu", "Menu mang ve (public)", {}, async () => out(await posFetch("/api/public/takeaway/menu", { auth: false })));
server.tool("pos-takeaway-order-create", "Khach dat mang ve (gop don theo client_id trong ngay, ma mvN)", {
  client_id: z.string(), customer_name: z.string().optional(), items: z.array(ItemInput),
}, async (a) => out(await posFetch("/api/public/takeaway/orders", { method: "POST", body: a, auth: false })));
server.tool("pos-takeaway-items", "Xem mon mang ve cua khach trong ngay", { client_id: z.string() }, async ({ client_id }) => out(await posFetch(`/api/public/takeaway/items/${client_id}`, { auth: false })));
server.tool("pos-takeaway-item-update", "Sua SL mon mang ve", {
  order_id: z.number(), item_id: z.number(), client_id: z.string(), quantity: z.number(),
}, async ({ order_id, item_id, client_id, quantity }) => out(await posFetch(`/api/public/takeaway/orders/${order_id}/items/${item_id}`, { method: "PUT", query: { client_id }, body: { quantity }, auth: false })));
server.tool("pos-takeaway-item-delete", "Xoa mon mang ve", {
  order_id: z.number(), item_id: z.number(), client_id: z.string(),
}, async ({ order_id, item_id, client_id }) => out(await posFetch(`/api/public/takeaway/orders/${order_id}/items/${item_id}`, { method: "DELETE", query: { client_id }, auth: false })));
server.tool("pos-takeaway-list", "Danh sach don mang ve (thu ngan, status=pending|completed)", { status: z.string().optional() }, async ({ status }) => out(await posFetch("/api/takeaway", { query: { status } })));
server.tool("pos-takeaway-complete", "Hoan tat don mang ve", {
  order_id: z.number(), payment_method: z.enum(["cash", "transfer"]).optional(),
}, async ({ order_id, payment_method }) => out(await posFetch(`/api/takeaway/${order_id}/complete`, { method: "POST", body: { payment_method } })));

// ---------- SHIP ----------
server.tool("pos-ship-menu", "Menu ship (public, 403 neu quan tat ship)", {}, async () => out(await posFetch("/api/public/ship/menu", { auth: false })));
server.tool("pos-ship-order-create", "Khach dat ship (ma shipN, can SDT + dia chi)", {
  client_id: z.string(), customer_phone: z.string(), ship_address: z.string(),
  customer_name: z.string().optional(), latitude: z.number().optional(), longitude: z.number().optional(),
  ship_notes: z.string().optional(), items: z.array(ItemInput),
}, async (a) => out(await posFetch("/api/public/ship/orders", { method: "POST", body: a, auth: false })));
server.tool("pos-ship-items", "Xem mon ship cua khach trong ngay", { client_id: z.string() }, async ({ client_id }) => out(await posFetch(`/api/public/ship/items/${client_id}`, { auth: false })));
server.tool("pos-ship-item-update", "Sua SL mon ship", {
  order_id: z.number(), item_id: z.number(), client_id: z.string(), quantity: z.number(),
}, async ({ order_id, item_id, client_id, quantity }) => out(await posFetch(`/api/public/ship/orders/${order_id}/items/${item_id}`, { method: "PUT", query: { client_id }, body: { quantity }, auth: false })));
server.tool("pos-ship-item-delete", "Xoa mon ship", {
  order_id: z.number(), item_id: z.number(), client_id: z.string(),
}, async ({ order_id, item_id, client_id }) => out(await posFetch(`/api/public/ship/orders/${order_id}/items/${item_id}`, { method: "DELETE", query: { client_id }, auth: false })));
server.tool("pos-ship-pending-list", "Don ship pending (shipper portal, public)", {}, async () => out(await posFetch("/api/public/ship-orders", { auth: false })));
server.tool("pos-ship-transfer-list", "Don ship cho xac nhan chuyen khoan", {}, async () => out(await posFetch("/api/public/ship-orders/transfer", { auth: false })));
server.tool("pos-ship-pay-cash", "Ship thu tien mat -> completed", { order_id: z.number() }, async ({ order_id }) => out(await posFetch(`/api/public/ship-orders/${order_id}/pay-cash`, { method: "POST", auth: false })));
server.tool("pos-ship-pay-transfer", "Ship chuyen sang cho xac nhan CK", { order_id: z.number() }, async ({ order_id }) => out(await posFetch(`/api/public/ship-orders/${order_id}/pay-transfer`, { method: "POST", auth: false })));
server.tool("pos-ship-confirm-transfer", "Xac nhan CK ship -> completed", { order_id: z.number() }, async ({ order_id }) => out(await posFetch(`/api/public/ship-orders/${order_id}/confirm-transfer`, { method: "POST", auth: false })));
server.tool("pos-ship-mode-set", "Bat/tat che do ship (can auth)", {
  enabled: z.boolean(), reason: z.string().optional(),
}, async (a) => out(await posFetch("/api/admin/ship-mode", { method: "POST", body: a })));

// ---------- ADMIN: MENU / BAN ----------
server.tool("pos-admin-product-create", "Tao san pham", {
  name: z.string(), price: z.number(), category_id: z.number(),
  image_url: z.string().optional(), available: z.boolean().optional(),
  production_unit: z.enum(["counter", "kitchen"]).optional(), is_topping: z.boolean().optional(),
}, async (a) => out(await posFetch("/api/admin/products", { method: "POST", body: a })));
server.tool("pos-admin-product-update", "Sua san pham", {
  id: z.number(), name: z.string().optional(), price: z.number().optional(),
  category_id: z.number().optional(), image_url: z.string().optional(),
  available: z.boolean().optional(), production_unit: z.string().optional(), is_topping: z.boolean().optional(),
}, async ({ id, ...rest }) => out(await posFetch(`/api/admin/products/${id}`, { method: "PUT", body: rest })));
server.tool("pos-admin-product-delete", "Xoa san pham (chan neu da co order)", { id: z.number() }, async ({ id }) => out(await posFetch(`/api/admin/products/${id}`, { method: "DELETE" })));
server.tool("pos-admin-product-size-add", "Them size cho san pham", {
  product_id: z.number(), name: z.string(), price: z.number(),
}, async ({ product_id, name, price }) => out(await posFetch(`/api/admin/products/${product_id}/sizes`, { method: "POST", body: { name, price } })));
server.tool("pos-admin-product-size-delete", "Xoa size", { size_id: z.number() }, async ({ size_id }) => out(await posFetch(`/api/admin/products/sizes/${size_id}`, { method: "DELETE" })));
server.tool("pos-admin-category-create", "Tao danh muc", {
  name: z.string(), production_unit: z.string().optional(), sort_order: z.number().optional(),
  allow_all_toppings: z.boolean().optional(), topping_ids: z.array(z.number()).optional(),
}, async (a) => out(await posFetch("/api/admin/categories", { method: "POST", body: a })));
server.tool("pos-admin-category-update", "Sua danh muc", {
  id: z.number(), name: z.string().optional(), sort_order: z.number().optional(),
  production_unit: z.string().optional(), allow_all_toppings: z.boolean().optional(),
  topping_ids: z.array(z.number()).optional(),
}, async ({ id, ...rest }) => out(await posFetch(`/api/admin/categories/${id}`, { method: "PUT", body: rest })));
server.tool("pos-admin-category-delete", "Xoa danh muc (chan neu con san pham)", { id: z.number() }, async ({ id }) => out(await posFetch(`/api/admin/categories/${id}`, { method: "DELETE" })));
server.tool("pos-admin-categories-reorder", "Sap xep thu tu danh muc", { category_ids: z.array(z.number()) }, async (a) => out(await posFetch("/api/admin/categories/reorder", { method: "PUT", body: a })));
server.tool("pos-admin-table-create", "Tao ban (giữ id de QR on dinh)", { name: z.string(), id: z.number().optional() }, async (a) => out(await posFetch("/api/admin/tables", { method: "POST", body: a })));
server.tool("pos-admin-table-update", "Sua ban / doi id", {
  id: z.number(), name: z.string().optional(), status: z.string().optional(), new_id: z.number().optional(),
}, async ({ id, ...rest }) => out(await posFetch(`/api/admin/tables/${id}`, { method: "PUT", body: rest })));
server.tool("pos-admin-table-delete", "Xoa ban", { id: z.number() }, async ({ id }) => out(await posFetch(`/api/admin/tables/${id}`, { method: "DELETE" })));

// ---------- ADMIN: USER / UPLOAD / SETTINGS / ZALO ----------
server.tool("pos-admin-users-list", "Danh sach user", {}, async () => out(await posFetch("/api/admin/users")));
server.tool("pos-admin-user-create", "Tao user thu ngan/bep/admin", {
  username: z.string(), password: z.string(), full_name: z.string().optional(),
  role: z.string().optional(), pin: z.string().optional(), hourly_rate: z.number().optional(),
}, async (a) => out(await posFetch("/api/admin/users", { method: "POST", body: a })));
server.tool("pos-admin-user-update", "Sua user (pin=null de xoa)", {
  id: z.number(), full_name: z.string().optional(), role: z.string().optional(),
  pin: z.string().nullable().optional(), hourly_rate: z.number().optional(), password: z.string().optional(),
}, async ({ id, ...rest }) => out(await posFetch(`/api/admin/users/${id}`, { method: "PUT", body: rest })));
server.tool("pos-admin-user-delete", "Xoa user (cam xoa admin)", { id: z.number() }, async ({ id }) => out(await posFetch(`/api/admin/users/${id}`, { method: "DELETE" })));
server.tool("pos-admin-api-key-create", "Tao API key dai han cho AI/tich hop (hien key 1 lan duy nhat — luu ngay)", {
  name: z.string().describe("Ten goi nho, vd MCP-quan-1"), role: z.enum(["admin", "staff"]).optional(),
}, async (a) => out(await posFetch("/api/admin/api-keys", { method: "POST", body: a })));
server.tool("pos-admin-api-key-list", "DS API key (chi hien prefix, khong hien key)", {}, async () => out(await posFetch("/api/admin/api-keys")));
server.tool("pos-admin-api-key-revoke", "Thu hoi API key (key cu lap tuc het hieu luc)", { id: z.number() }, async ({ id }) => out(await posFetch(`/api/admin/api-keys/${id}`, { method: "DELETE" })));
server.tool("pos-admin-upload", "Upload anh mon (base64 hoac dataURL, <=5MB)", {
  image: z.string().describe("base64 hoac data:image/...;base64,..."),
}, async ({ image }) => out(await posFetch("/api/admin/upload", { method: "POST", body: { image } })));
server.tool("pos-settings-get", "Cau hinh quan public (tru zalo_bot)", {}, async () => out(await posFetch("/api/settings", { auth: false })));
server.tool("pos-settings-update", "Cap nhat cau hinh (admin, upsert key-value)", {
  settings: z.string().describe('JSON object, vd {"store_name":"Quan A"}'),
}, async ({ settings }) => out(await posFetch("/api/settings", { method: "POST", body: JSON.parse(settings) })));
server.tool("pos-admin-settings-get", "Xem full settings (mask secret)", {}, async () => out(await posFetch("/api/admin/settings")));
server.tool("pos-admin-settings-update", "Sua settings nang cao (zalo_bot/hub/cf JSON string)", {
  patch: z.string().describe('JSON, vd {"zalo_bot":{"enabled":true}}'),
}, async ({ patch }) => out(await posFetch("/api/admin/settings", { method: "PUT", body: JSON.parse(patch) })));
server.tool("pos-admin-zalo-test", "Gui tin Zalo test", {}, async () => out(await posFetch("/api/admin/zalo-bot/test", { method: "POST" })));

// ---------- BAO CAO ----------
server.tool("pos-reports-stats", "Tong doanh thu + so don + tong mon", { start_date: DateStr, end_date: DateStr }, async (a) => out(await posFetch("/api/reports/stats", { query: a })));
server.tool("pos-reports-chart", "Doanh thu theo ngay", { start_date: DateStr, end_date: DateStr }, async (a) => out(await posFetch("/api/reports/chart-data", { query: a })));
server.tool("pos-reports-product-sales", "Top ban chay theo mon", { start_date: DateStr, end_date: DateStr }, async (a) => out(await posFetch("/api/reports/product-sales", { query: a })));
server.tool("pos-reports-category-sales", "Doanh thu theo danh muc", { start_date: DateStr, end_date: DateStr }, async (a) => out(await posFetch("/api/reports/category-sales", { query: a })));

// ---------- CHAM CONG / NHAN SU / LUONG ----------
server.tool("pos-attendance-staff", "DS nhan vien + trang thai check-in hom nay (public)", {}, async () => out(await posFetch("/api/attendance/staff", { auth: false })));
server.tool("pos-attendance-check", "Check-in/out (public)", {
  user_id: z.number(), action: z.enum(["in", "out"]), note: z.string().optional(),
}, async (a) => out(await posFetch("/api/attendance/check", { method: "POST", body: a, auth: false })));
server.tool("pos-attendance-list", "Bang cham cong admin (from/to YYYY-MM-DD)", { from: DateStr, to: DateStr }, async (a) => out(await posFetch("/api/admin/attendance", { query: a })));
server.tool("pos-attendance-create", "Nhap ca tay", {
  user_id: z.number(), check_in_at: z.string(), check_out_at: z.string().optional(), note: z.string().optional(),
}, async (a) => out(await posFetch("/api/admin/attendance", { method: "POST", body: a })));
server.tool("pos-attendance-update", "Sua ca (check_out_at rong = mo lai ca)", {
  id: z.number(), check_in_at: z.string().optional(), check_out_at: z.string().nullable().optional(), note: z.string().optional(),
}, async ({ id, ...rest }) => out(await posFetch(`/api/admin/attendance/${id}`, { method: "PUT", body: rest })));
server.tool("pos-attendance-delete", "Xoa ca", { id: z.number() }, async ({ id }) => out(await posFetch(`/api/admin/attendance/${id}`, { method: "DELETE" })));
server.tool("pos-employees-list", "DS nhan vien cham cong", {}, async () => out(await posFetch("/api/admin/employees")));
server.tool("pos-employees-create", "Them nhan vien", { name: z.string(), hourly_rate: z.number().optional() }, async (a) => out(await posFetch("/api/admin/employees", { method: "POST", body: a })));
server.tool("pos-employees-update", "Sua nhan vien", {
  id: z.number(), name: z.string().optional(), hourly_rate: z.number().optional(), active: z.number().optional(),
}, async ({ id, ...rest }) => out(await posFetch(`/api/admin/employees/${id}`, { method: "PUT", body: rest })));
server.tool("pos-employees-delete", "Xoa/an nhan vien", { id: z.number() }, async ({ id }) => out(await posFetch(`/api/admin/employees/${id}`, { method: "DELETE" })));
server.tool("pos-payroll-list", "DS phieu luong (period=YYYY-MM)", { period: z.string().optional() }, async ({ period }) => out(await posFetch("/api/admin/payroll", { query: { period } })));
server.tool("pos-payroll-create", "Tao phieu luong", {
  user_name: z.string(), period: z.string(), hours: z.number().optional(), rate: z.number().optional(),
  bonus: z.number().optional(), penalty: z.number().optional(), total: z.number().optional(),
  note: z.string().optional(), shifts: z.string().optional().describe("JSON array chi tiet ca"),
}, async ({ shifts, ...rest }) => out(await posFetch("/api/admin/payroll", { method: "POST", body: { ...rest, shifts: shifts ? JSON.parse(shifts) : undefined } })));
server.tool("pos-payroll-delete", "Xoa phieu luong", { id: z.number() }, async ({ id }) => out(await posFetch(`/api/admin/payroll/${id}`, { method: "DELETE" })));

// ---------- HUB MULTI-STORE ----------
server.tool("pos-hub-store-register", "Dang ky/xoay key cua hang (hub trung tam)", {
  store_id: z.string(), name: z.string().optional(),
}, async (a) => out(await posFetch("/api/hub/stores", { method: "POST", body: a })));
server.tool("pos-hub-stores-list", "DS cua hang hub", {}, async () => out(await posFetch("/api/hub/stores")));
server.tool("pos-hub-report", "Bao cao hub theo ngay (date=YYYY-MM-DD)", { date: z.string().optional() }, async ({ date }) => out(await posFetch("/api/hub/report", { query: { date } })));

// ---------- SERVER LOCAL (chi co khi chay node server/) ----------
server.tool("pos-server-info", "Commit/branch dang chay", {}, async () => out(await posFetch("/api/admin/server-info")));
server.tool("pos-server-check", "Kiem tra ban moi (git fetch)", {}, async () => out(await posFetch("/api/admin/server-check", { method: "POST" })));
server.tool("pos-server-update", "Cap nhat & khoi dong lai (giam doan ~2s)", {}, async () => out(await posFetch("/api/admin/server-update", { method: "POST" })));
server.tool("pos-server-restart", "Khoi dong lai server", {}, async () => out(await posFetch("/api/admin/server-restart", { method: "POST" })));
server.tool("pos-server-logs", "Xem pos.log + watchdog", {}, async () => out(await posFetch("/api/admin/server-logs")));
server.tool("pos-sync-status", "Trang thai dong bo hub", {}, async () => out(await posFetch("/api/admin/sync-status")));
server.tool("pos-sync-now", "Dong bo hub ngay", {}, async () => out(await posFetch("/api/admin/sync-now", { method: "POST" })));
server.tool("pos-sync-test", "Test ket noi hub (ping)", {}, async () => out(await posFetch("/api/admin/sync-test", { method: "POST" })));

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[pos-fnb-mcp] ready, POS=${baseUrl()}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
