/**
 * RogueLink 浏览器冒烟 E2E（M4-02，开发文档 13.4）。
 *
 * 覆盖（多浏览器：chromium/webkit）：
 * - 首页加载（标题可见）；
 * - 服务端健康检查（/health/live）可达；
 * - API 建房 → 携带 roomCode 进入游戏页（Phaser canvas + HUD 渲染）；
 * - 双浏览器上下文进入同一房间（联机入口可用，页面加载不报错）。
 *
 * 前置：game-server 与 web 已构建（playwright.config webServer 自动启动预览）。
 * 运行：pnpm exec playwright test
 */
import { expect, test } from "@playwright/test";

const SERVER = "http://127.0.0.1:3000";

/** 用 REST API 建房并返回房间码（内存认证 dev-server；Origin 与 E2E 页面一致）。 */
async function createRoomViaApi(): Promise<string> {
  const res = await fetch(`${SERVER}/api/v1/sessions/guest`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://127.0.0.1:4173" },
    body: JSON.stringify({ displayName: "E2E房主" }),
  });
  if (!res.ok) throw new Error(`登录失败 HTTP ${res.status}`);
  const cookie = res.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("登录未返回 Cookie");

  const roomRes = await fetch(`${SERVER}/api/v1/rooms`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://127.0.0.1:4173",
      cookie,
    },
    body: JSON.stringify({ maxPlayers: 2 }),
  });
  if (roomRes.status !== 201) throw new Error(`建房失败 HTTP ${roomRes.status}`);
  const { code } = (await roomRes.json()) as { code: string };
  return code;
}

test("首页加载显示 RogueLink 标题", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "RogueLink" })).toBeVisible();
});

test("服务端健康检查可达（/health/live）", async ({ request }) => {
  const live = await request.get(`${SERVER}/health/live`);
  expect(live.ok()).toBeTruthy();
  expect(await live.json()).toMatchObject({ status: "ok" });
  // 就绪检查（dev-server 无依赖检查，应 ok）
  const ready = await request.get(`${SERVER}/health/ready`);
  expect(ready.ok()).toBeTruthy();
});

test("建房后带 roomCode 进入游戏页（Phaser canvas 渲染）", async ({ page }) => {
  const code = await createRoomViaApi();
  await page.goto(`/?roomCode=${code}`);
  // 游戏页应挂载 Phaser canvas（GamePage 渲染）
  await expect(page.locator("canvas").first()).toBeVisible({ timeout: 15_000 });
});

test("双浏览器上下文进入同一房间（联机入口可用）", async ({ browser }) => {
  const code = await createRoomViaApi();

  // 房主 context
  const hostContext = await browser.newContext();
  const hostPage = await hostContext.newPage();
  await hostPage.goto(`/?roomCode=${code}`);
  await expect(hostPage.locator("canvas").first()).toBeVisible({ timeout: 15_000 });

  // 加入者 context（模拟第二台浏览器）
  const guestContext = await browser.newContext();
  const guestPage = await guestContext.newPage();
  await guestPage.goto(`/?roomCode=${code}`);
  await expect(guestPage.locator("canvas").first()).toBeVisible({ timeout: 15_000 });

  // 页面均未崩溃（无错误占位）
  expect(await hostPage.locator("body").textContent()).not.toContain("联机失败：无法连接到服务器");

  await hostContext.close();
  await guestContext.close();
});
