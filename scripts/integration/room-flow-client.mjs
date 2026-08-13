/**
 * 房间流程集成验证客户端（配合 room-flow.sh 使用）。
 * 用 colyseus.js 真实 WebSocket 连接：
 * 1) joinById 带座位凭证加入；2) 房主等待全员准备；3) 发 lobby.start；4) 发 client.loaded。
 * 通过进程退出码表达结果（0=全部通过）。
 */
import { Client } from "colyseus.js";

const BASE_URL = process.env.ROOM_FLOW_WS_URL ?? "ws://127.0.0.1:3901";
const ROOM_CODE = process.env.ROOM_CODE ?? "";
const SEAT_TOKEN = process.env.SEAT_TOKEN ?? "";
const CONTENT_VERSION = Number(process.env.CONTENT_VERSION ?? "1");

if (!ROOM_CODE || !SEAT_TOKEN) {
  console.error("✖ 缺少 ROOM_CODE 或 SEAT_TOKEN 环境变量");
  process.exit(2);
}

const timeout = setTimeout(() => {
  console.error("✖ 超时：20 秒内未完成流程");
  process.exit(3);
}, 20_000);

const fail = (msg) => {
  console.error(`✖ ${msg}`);
  process.exit(4);
};

const client = new Client(BASE_URL);
const room = await client.joinById(ROOM_CODE, { seatToken: SEAT_TOKEN });
console.log("✓ 已加入房间（seatToken 校验通过），roomId =", room.roomId);

const phases = [];
room.onStateChange((state) => {
  const phase = state.phase;
  if (phases[phases.length - 1] !== phase) {
    phases.push(phase);
    console.log(`  [phase] ${phase}，玩家数=${state.players.size}`);
  }
  if (phase === "LOADING") {
    // 全员 ready 后房主开始，进入 LOADING；加载完成上报
    room.send("client.loaded", { contentVersion: CONTENT_VERSION });
  }
});

await new Promise((resolve) => setTimeout(resolve, 500));

// 房主流程：准备 → 开始
room.send("lobby.set_ready", { ready: true });
await new Promise((resolve) => setTimeout(resolve, 300));
room.send("lobby.start");
console.log("✓ 已发送 lobby.start");

// 等待进入 IN_GAME
await new Promise((resolve) => setTimeout(resolve, 1500));

if (!phases.includes("LOADING")) {
  fail("未观察到 LOADING 阶段");
}
if (!phases.includes("IN_GAME")) {
  fail(`未观察到 IN_GAME 阶段（观察到: ${phases.join(" -> ") || "无"}）`);
}
console.log(`✓ 阶段流转：${phases.join(" → ")}`);

// 加入前座位已消费：第二个客户端用同一 token 应失败（在脚本外验证）

room.leave();
clearTimeout(timeout);
console.log("全部通过 ✅");
process.exit(0);
