# 素材来源与署名（Assets Attribution）

> 状态：M2-01 引入首批 Kenney CC0 素材（角色/敌人/投射物/武器图标）。
>
> - 登记表：`docs/assets/ASSET_LEDGER.csv`
> - 第三方声明：`docs/assets/THIRD_PARTY_NOTICES.md`（引入需署名素材时建立）
> - 许可凭证：`docs/assets/proofs/<asset_id>/`（下载页面/许可证快照、压缩包哈希）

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

| 用途           | 文件                                                         | 原始素材            |
| -------------- | ------------------------------------------------------------ | ------------------- |
| 角色（游侠）   | `assets/processed/top-down-shooter/sprite_player_ranger.png` | Survivor 1（stand） |
| 敌人（追逐者） | `assets/processed/top-down-shooter/sprite_enemy_chaser.png`  | Zombie 1（stand）   |
| 投射物（弩箭） | `assets/processed/top-down-shooter/projectile_bolt.png`      | Gun（武器）         |
| 武器图标       | `assets/processed/top-down-shooter/icon_weapon_crossbow.png` | Gun（武器）         |

### 素材风格说明（文档 10.3 统一风格）

- 本批素材来自同一 Kenney 包，像素风格与色板天然统一；
- 原始素材（PNG 33-43px 俯视角）直接使用，未做缩放/调色处理，避免平滑缩放导致模糊；
- 发布前统一由 `scripts/ci/check-assets.sh` 校验登记。
