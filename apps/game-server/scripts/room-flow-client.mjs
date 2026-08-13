/**
 * 房间链路集成验证客户端（配合 room-flow.sh 使用）。
 * 覆盖已验证链路：登录 → 建房 → 订座 → matchmake joinById（座位校验、非法/复用 token 拒绝）。
 * WebSocket 握手端到端（onJoin 触发/状态同步）由 M1-05（客户端 SDK 接入）验证，
 * 见任务卡 M1-04 完成记录中的已知风险。
 */
const base = process.env.BASE_URL ?? "http://127.0.0.1:3901";

async function postJson(path, body, cookie) {
  const headers = { "content-type": "application/json", origin: "http://localhost:5173" };
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

// 1. 登录 + 建房 + 订座
const loginRes = await fetch(`${base}/api/v1/sessions/guest`, {
  method: "POST",
  headers: { "content-type": "application/json", origin: "http://localhost:5173" },
  body: JSON.stringify({ displayName: "集成玩家" }),
});
const cookie = loginRes.headers.get("set-cookie")?.split(";")[0];
if (!cookie) throw new Error("登录失败");

const created = await postJson("/api/v1/rooms", {}, cookie);
if (created.status !== 201) throw new Error(`建房失败: ${JSON.stringify(created.body)}`);
const code = created.body.code;
console.log(`✓ 建房成功：${code}`);

const seat = await postJson(`/api/v1/rooms/${code}/reservations`, {}, cookie);
if (seat.status !== 201) throw new Error(`订座失败: ${JSON.stringify(seat.body)}`);
console.log("✓ 订座成功");

// 2. 房间查询
const info = await (await fetch(`${base}/api/v1/rooms/${code}`)).json();
console.log(
  `✓ 房间查询：phase=${info.phase} playerCount=${info.playerCount} maxPlayers=${info.maxPlayers}`,
);

// 3. matchmake joinById（合法 token → 200 + 座位预留）
const mm = await postJson(`/matchmake/joinById/${code}`, { seatToken: seat.body.reservationToken });
if (mm.status !== 200) throw new Error(`joinById 失败: ${JSON.stringify(mm.body)}`);
const { sessionId, roomId } = mm.body;
if (roomId !== code) throw new Error(`roomId 不匹配: ${roomId}`);
console.log(`✓ matchmake joinById 成功，sessionId=${sessionId}`);

// 4. 非法 seatToken 应被拒绝
const bad = await postJson(`/matchmake/joinById/${code}`, { seatToken: "bad-token" });
if (bad.status === 200) throw new Error("非法 token 不应成功");
console.log(`✓ 非法 seatToken 被拒绝（HTTP ${bad.status}）`);

// 5. 房间码重复加入被拒（座位已消费）
const reuse = await postJson(`/matchmake/joinById/${code}`, {
  seatToken: seat.body.reservationToken,
});
if (reuse.status === 200) throw new Error("重复使用 token 不应成功");
console.log(`✓ 已消费的座位 token 复用被拒绝（HTTP ${reuse.status}）`);

console.log("全部通过 ✅");
process.exit(0);
