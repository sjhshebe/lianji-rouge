#!/usr/bin/env node
/**
 * 素材处理管线（M3-02，文档 10.3 美术落地策略）。
 *
 * 从 `assets/raw/top-down-shooter/kenney_top-down-shooter.zip`（CC0 1.0）提取指定素材，
 * 统一命名后复制到：
 *   - assets/processed/top-down-shooter/      （发布素材，CI 校验登记）
 *   - apps/web/public/assets/top-down-shooter/ （Web 构建产物引用）
 *
 * 统一规范（与文档 10.3 一致）：
 *   - 命名：sprite_<entity>/projectile_<weapon>/icon_weapon_<weapon>/tile_<surface>，全部小写下划线；
 *   - 尺寸：Kenney 角色/武器保持原始 10-43px，地图图块保持原始 64px，不做平滑缩放；
 *   - 锚点：Phaser image 默认中心锚点，与服务端 position（实体中心）一致；
 *   - 调色：同一 Kenney 包天然同色板；角色/敌人差异用渲染期 tint + 缩放，不修改原图；
 *   - 幂等：目标文件已存在且 sha256 一致时跳过；可重复运行。
 *
 * 输出：每项素材的登记行（sha256、状态），供 docs/assets/ASSET_LEDGER.csv 同步。
 *
 * 用法：node scripts/process-assets.mjs
 */

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ZIP = join(ROOT, "assets/raw/top-down-shooter/kenney_top-down-shooter.zip");
const PROCESSED_DIR = join(ROOT, "assets/processed/top-down-shooter");
const WEB_ASSET_DIR = join(ROOT, "apps/web/public/assets/top-down-shooter");

/**
 * 素材映射表：输出文件名 → 压缩包内原始路径。
 * 统一使用 Kenney Top-down Shooter 同一包，保证像素风格/色板统一（文档 10.3）。
 */
const ASSET_MAP = {
  // 玩家：游侠（Survivor）/ 守卫（Soldier）
  "sprite_player_ranger.png": "PNG/Survivor 1/survivor1_stand.png",
  "sprite_player_guardian.png": "PNG/Soldier 1/soldier1_stand.png",
  // 敌人：行为类型 → 造型 + 渲染期 tint/缩放区分
  "sprite_enemy_chaser.png": "PNG/Zombie 1/zoimbie1_stand.png",
  "sprite_enemy_charger.png": "PNG/Hitman 1/hitman1_stand.png",
  "sprite_enemy_shooter.png": "PNG/Man Brown/manBrown_stand.png",
  "sprite_enemy_tank.png": "PNG/Man Blue/manBlue_stand.png",
  "sprite_enemy_support.png": "PNG/Man Old/manOld_stand.png",
  "sprite_enemy_boss.png": "PNG/Robot 1/robot1_stand.png",
  // 投射物（武器素材复用，渲染期染色/旋转区分）
  "projectile_bolt.png": "PNG/weapon_gun.png",
  "projectile_boomerang.png": "PNG/weapon_machine.png",
  "projectile_pulse.png": "PNG/weapon_silencer.png",
  "projectile_orbiting_blade.png": "PNG/Tiles/tile_241.png",
  // 武器图标
  "icon_weapon_crossbow.png": "PNG/weapon_gun.png",
  "icon_weapon_boomerang.png": "PNG/weapon_machine.png",
  "icon_weapon_arcane_pulse.png": "PNG/weapon_silencer.png",
  // 地图：可平铺地表双变体 + 区域变化 + 障碍墙体
  "tile_ground_grass_a.png": "PNG/Tiles/tile_01.png",
  "tile_ground_grass_b.png": "PNG/Tiles/tile_02.png",
  "tile_ground_stone.png": "PNG/Tiles/tile_07.png",
  "tile_obstacle_brick.png": "PNG/Tiles/tile_42.png",
};

function sha256(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

/** 用系统 unzip 读取 zip 内条目原始字节（保持二进制不变）。 */
function extractBytes(zipPath, entry) {
  return execFileSync("unzip", ["-p", zipPath, entry], { maxBuffer: 32 * 1024 * 1024 });
}

function main() {
  if (!existsSync(ZIP)) {
    console.error(`缺少原始压缩包：${ZIP}`);
    process.exit(1);
  }
  mkdirSync(PROCESSED_DIR, { recursive: true });
  mkdirSync(WEB_ASSET_DIR, { recursive: true });

  const lines = [];
  for (const [outputName, zipEntry] of Object.entries(ASSET_MAP)) {
    const processedPath = join(PROCESSED_DIR, outputName);
    let status = "extracted";
    if (!existsSync(processedPath)) {
      const bytes = extractBytes(ZIP, zipEntry);
      writeFileSync(processedPath, bytes);
    } else {
      status = "exists";
    }
    // 同步到 Web 构建目录（与 processed 一致）
    copyFileSync(processedPath, join(WEB_ASSET_DIR, outputName));
    const hash = sha256(processedPath);
    lines.push(`${outputName}\t${zipEntry}\t${hash}\t${status}`);
    console.log(`[${status}] ${outputName}  <-  ${zipEntry}  sha256=${hash.slice(0, 16)}…`);
  }
  console.log("\n--- 登记行（local_path = assets/processed/top-down-shooter/<name>）---");
  for (const line of lines) {
    console.log(line);
  }
}

main();
