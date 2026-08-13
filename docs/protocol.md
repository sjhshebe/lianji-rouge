# 协议文档（Protocol）

> 维护：`packages/protocol`（`@roguelink/protocol`）是前后端共享协议层的**唯一实现**。
> 本文件记录协议约定；权威 Schema 以代码为准（`packages/protocol/src/`）。
> 相关章节：开发文档 6.2、7.1、7.2、11.1。

## 协议版本

- `PROTOCOL_VERSION = 1`（`src/protocol-version.ts`）
- 协议不兼容变更（新增必需字段、字段语义变化）时递增；仅新增可选字段可保持版本不变。

## 稳定错误码（`src/errors.ts`）

| 错误码                 | 默认文案                       | 典型场景                  |
| ---------------------- | ------------------------------ | ------------------------- |
| `ROOM_NOT_FOUND`       | 房间不存在或已关闭             | 加入/查询不存在的房间     |
| `ROOM_FULL`            | 房间已满                       | 满员时申请座位            |
| `GAME_ALREADY_STARTED` | 对局已经开始，无法加入         | 局中申请加入              |
| `SESSION_EXPIRED`      | 会话已过期，请刷新页面重新进入 | 令牌失效/过期             |
| `VERSION_MISMATCH`     | 客户端与服务端版本不兼容       | 协议/内容版本不匹配       |
| `RATE_LIMITED`         | 请求过于频繁，请稍后再试       | 触发限流                  |
| `INVALID_REQUEST`      | 请求参数无效                   | Schema 校验失败、未知字段 |

约定：

- 客户端**分支逻辑只使用错误码**，不解析服务端自然语言文案；
- 错误码一经发布不得修改或复用，新增追加到 `ERROR_CODES` 末尾；
- 错误响应格式统一为 `{ error: { code, message, requestId?, detail? } }`。

## 校验规则（全部 Schema）

- 请求与消息 Schema 使用 `.strict()`：**未知字段一律拒绝**（文档 11.1）；
- 数值拒绝 `NaN` / `Infinity` 与越界（`FiniteNumberSchema` / `AxisValueSchema`）；
- 输入序号（`seq`）与位掩码（`buttons`）为非负 32 位整数；
- 昵称 1-20 个可见字符，拒绝控制字符；渲染按纯文本（不允许 HTML）；
- 房间码 6-8 位，字符集 `[2-9A-HJ-NP-Z]`（排除 0/O/1/I，文档 4.2）。

## REST API Schema（`src/schema/rest.ts`，统一前缀 `/api/v1`）

| 方法 | 路径                             | 请求 Schema                 | 响应 Schema                                            |
| ---- | -------------------------------- | --------------------------- | ------------------------------------------------------ |
| POST | `/sessions/guest`                | `GuestSessionRequestSchema` | `GuestSessionResponseSchema`（令牌仅 HttpOnly Cookie） |
| GET  | `/me`                            | —                           | 复用 `GuestSessionResponseSchema`                      |
| GET  | `/catalog`                       | —                           | `CatalogResponseSchema`                                |
| POST | `/rooms`                         | `CreateRoomRequestSchema`   | `CreateRoomResponseSchema`                             |
| GET  | `/rooms/{code}`                  | —                           | `RoomInfoResponseSchema`（不泄露成员隐私）             |
| POST | `/rooms/{code}/reservations`     | `ReserveSeatRequestSchema`  | `ReserveSeatResponseSchema`                            |
| GET  | `/health/live` / `/health/ready` | —                           | 服务端直接响应（见 game-server）                       |

## Socket 消息 Schema（`src/schema/socket.ts`）

客户端 → 服务端（均需校验阶段、身份、频率；一次性命令带 `commandId` 幂等）：

| 事件                     | 关键字段                                                          |
| ------------------------ | ----------------------------------------------------------------- |
| `client.loaded`          | `contentVersion`                                                  |
| `lobby.set_ready`        | `ready`                                                           |
| `lobby.select_character` | `characterId`                                                     |
| `lobby.start`            | 无                                                                |
| `input.frame`            | `seq, moveX, moveY, aimX, aimY, buttons`（见 `InputFrameSchema`） |
| `client.ping`            | `ts`（客户端时间戳，延迟探测；服务端回显 `server.pong`）          |
| `upgrade.choose`         | `commandId, optionId`                                             |
| `active_skill`           | 无（M3：Space 触发主动技能；服务端判定冷却与角色技能）             |
| `game.interact`          | `commandId, targetId`（M3：E 救援倒地队友；targetId 可为自身=就近救援） |
| `social.emote`           | `emoteId`                                                         |

服务端 → 客户端：

| 事件                 | 关键字段                                                                                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `room.notice`        | `type, playerId?, displayName?`；`type` 含 `phase_changed`                                                                                                   |
| `game.started`       | `seed, serverTickRate, players[]`（≤4）；M3 增加 `obstacles[]`（半随机地图障碍，种子驱动）                                                                  |
| `game.fx`            | `fxId, kind, position, payload?`（非关键表现，不承载权威事实）                                                                                               |
| `game.combat_event`  | `eventId, type, actorId?, targetId?, position?, damage?`；`type ∈ hit/kill/down/revive/player_hit`（M3 增加 `down`、`revive`）                                |
| `game.upgrade_offer` | 空对象（M2-02：通知该玩家三选一；权威选项在 Schema `players[].pendingUpgradeOptions`）                                                                       |
| `game.error`         | `code, message, commandId?`                                                                                                                                  |
| `run.ended`          | `outcome, durationMs, stats`（M2-03：`stats` 含团队 kills/damageDealt/damageTaken/levels/playersAlive 及每人明细；幂等只发一次）                             |
| `session.replaced`   | 无                                                                                                                                                           |
| `server.notice`      | `type, message`                                                                                                                                              |
| `server.pong`        | `ts`（回显客户端 ping 时间戳，供其计算 RTT；`serverTs?` 可选）                                                                                               |

## 延迟探测（客户端 → 服务端 → 客户端）

- 客户端每 2 秒发送 `client.ping { ts }`（本地毫秒时间戳）；
- 服务端校验通过后回 `server.pong { ts, serverTs }`（`serverTs` 可选，当前未使用）；
- 客户端以 `Date.now() - ts` 计算往返延迟，通过事件桥 `net:latency { latencyMs }` 通知 UI；
- 无效样本（无 `ts`、非有限数、负延迟、超过 10s）一律丢弃；**延迟数据不承载任何权威事实**（文档 7.2）。

## 战斗状态同步（M2-01，Schema 权威事实）

`MatchRoomState` 除玩家外新增敌人与投射物映射，客户端只渲染、不判定：

- `players`：新增 `characterId / weaponId / hp / maxHp / level / exp / xpToNext / kills`（服务端权威）；
- `enemies`（`MapSchema<EnemySchema>`）：`id, typeId, x, y, hp, maxHp, radius`；
- `projectiles`（`MapSchema<ProjectileSchema>`）：`id, ownerId, x, y, radius`。

`game.combat_event` 只承载表现事件（`position`/`damage` 为表现用），权威结果一律以 Schema 状态为准（文档 6.5）。

## 约束

- 共享包**只含协议与校验定义**，不含战斗、掉落、奖励等权威逻辑（开发文档 5.3）；
- 所有输入必须在服务端入口经对应 Schema 校验（`safeParse`），客户端校验仅用于交互反馈。
