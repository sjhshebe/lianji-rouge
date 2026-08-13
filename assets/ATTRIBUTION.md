# 素材来源与署名（Assets Attribution）

> 状态：M3-02 完成首批完整内容素材落地（2 角色/5 敌人/Boss/3 武器图标/3 投射物，共 14 项）。
>
> - 登记表：`docs/assets/ASSET_LEDGER.csv`
> - 第三方声明：`docs/assets/THIRD_PARTY_NOTICES.md`
> - 许可凭证：`docs/assets/proofs/<asset_id>/`（下载页面/许可证快照、压缩包哈希）
> - 处理管线：`scripts/process-assets.mjs`（从原始压缩包提取、统一命名、sha256、同步 Web 目录）

## 素材使用原则

1. 优先使用 CC0 / 公有领域素材；CC BY / OFL 需履行署名义务。
2. 禁止使用 CC BY-NC、CC BY-ND、来源不明或从其他游戏/影视作品提取的素材。
3. 每项正式素材必须先登记到 `ASSET_LEDGER.csv` 并通过 `scripts/ci/check-assets.sh` 检查。
4. 临时占位图必须带 `placeholder_` 前缀，正式发布前清零。
5. 需要署名的素材同步更新本文件与 THIRD_PARTY_NOTICES.md。

## 当前素材

### Kenney Top-down Shooter（CC0 1.0）

- 来源：<https://www.kenney.nl/assets/top-down-shooter>
- 作者：Kenney Vleugels（Kenney.nl）
- 许可：Creative Commons Zero 1.0（可商用、可修改、无需署名；署名 Kenney 属于礼貌而非义务）
- 下载日期：2026-08-13
- 原始压缩包：`assets/raw/top-down-shooter/kenney_top-down-shooter.zip`
- 许可凭证：`assets/proofs/top-down-shooter/LICENSE.txt`
- 处理管线：`node scripts/process-assets.mjs`（幂等，可重复运行）

| 用途                 | 文件                                                             | 原始素材            | 渲染差异（tint/缩放，不修改原图） |
| -------------------- | ---------------------------------------------------------------- | ------------------- | --------------------------------- |
| 角色（游侠）         | `assets/processed/top-down-shooter/sprite_player_ranger.png`     | Survivor 1（stand） | 无（默认色）                      |
| 角色（守卫）         | `assets/processed/top-down-shooter/sprite_player_guardian.png`   | Soldier 1（stand）  | 守卫蓝 tint                       |
| 敌人（追逐者）       | `assets/processed/top-down-shooter/sprite_enemy_chaser.png`      | Zombie 1（stand）   | 无（默认色）                      |
| 敌人（冲锋者）       | `assets/processed/top-down-shooter/sprite_enemy_charger.png`     | Hitman 1（stand）   | 橙红 tint                         |
| 敌人（投射者）       | `assets/processed/top-down-shooter/sprite_enemy_shooter.png`     | Man Brown（stand）  | 紫色 tint                         |
| 敌人（坦克）         | `assets/processed/top-down-shooter/sprite_enemy_tank.png`        | Man Blue（stand）   | 蓝灰 tint + 1.35x                 |
| 敌人（辅助者）       | `assets/processed/top-down-shooter/sprite_enemy_support.png`     | Man Old（stand）    | 青绿 tint                         |
| 敌人（Boss）         | `assets/processed/top-down-shooter/sprite_enemy_boss.png`        | Robot 1（stand）    | 暗红 tint + 2.2x + 金边           |
| 投射物（弩箭）       | `assets/processed/top-down-shooter/projectile_bolt.png`          | Gun（武器）         | 无（默认色）                      |
| 投射物（回旋刃）     | `assets/processed/top-down-shooter/projectile_boomerang.png`     | Machine gun         | 青色 tint + 旋转                  |
| 投射物（奥术脉冲）   | `assets/processed/top-down-shooter/projectile_pulse.png`         | Silencer gun        | 紫色 tint + 旋转                  |
| 武器图标（连发弩）   | `assets/processed/top-down-shooter/icon_weapon_crossbow.png`     | Gun（武器）         | 无                                |
| 武器图标（回旋刃）   | `assets/processed/top-down-shooter/icon_weapon_boomerang.png`    | Machine gun         | 无                                |
| 武器图标（奥术脉冲） | `assets/processed/top-down-shooter/icon_weapon_arcane_pulse.png` | Silencer gun        | 无                                |

### 素材风格说明（文档 10.3 统一风格）

- 全部 14 项来自同一 Kenney 包，像素风格与色板天然统一；
- 原始素材（PNG 33-43px 俯视角）直接使用，未做缩放/调色处理，避免平滑缩放导致模糊；
- 角色/敌人差异通过渲染期 tint（色相染色）与缩放区分，不修改原始素材文件；
- 锚点统一为图片中心（Phaser image 默认），与服务端实体 position 一致；
- 命名统一为 `sprite_<entity> / projectile_<weapon> / icon_weapon_<weapon>`，全部小写下划线；
- MVP 共 14 张小图，客户端 `load.image` 直接加载，暂无纹理图集需求（素材量增长后再评估）；
- 发布前统一由 `scripts/ci/check-assets.sh` 校验登记。
