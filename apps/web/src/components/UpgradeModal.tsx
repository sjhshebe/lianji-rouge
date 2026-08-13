import { useEffect, useRef, useState, type JSX } from "react";
import type { EventBridge } from "../bridge/event-bridge.js";
import "./UpgradeModal.css";

interface UpgradeModalProps {
  bridge: EventBridge;
  /** 选择升级的回调；始终引用最新网络层（GamePage 用 ref 包装，避免 null）。 */
  chooseUpgrade: (commandId: string, optionId: string) => void;
}

type UpgradeTone = "offense" | "survival" | "support";

interface UpgradePresentation {
  name: string;
  description: string;
  category: string;
  sigil: string;
  tone: UpgradeTone;
  maxLevel: number;
}

const UPGRADE_PRESENTATIONS: Record<string, UpgradePresentation> = {
  up_damage: {
    name: "强弩弦",
    description: "武器伤害提高 3 点。",
    category: "火力强化",
    sigil: "伤",
    tone: "offense",
    maxLevel: 5,
  },
  up_fire_rate: {
    name: "疾速装填",
    description: "射击冷却缩短 40 毫秒。",
    category: "火力强化",
    sigil: "速",
    tone: "offense",
    maxLevel: 5,
  },
  up_pierce: {
    name: "贯穿箭头",
    description: "投射物额外穿透 1 名敌人。",
    category: "火力强化",
    sigil: "穿",
    tone: "offense",
    maxLevel: 3,
  },
  up_projectile_speed: {
    name: "破风弹道",
    description: "投射物飞行速度提高 120。",
    category: "火力强化",
    sigil: "风",
    tone: "offense",
    maxLevel: 3,
  },
  up_extra_projectile: {
    name: "分裂齐射",
    description: "每次攻击额外发射 1 枚投射物。",
    category: "火力强化",
    sigil: "裂",
    tone: "offense",
    maxLevel: 3,
  },
  up_max_hp: {
    name: "坚韧体魄",
    description: "最大生命提高 20 点，并补充等量生命。",
    category: "生存强化",
    sigil: "体",
    tone: "survival",
    maxLevel: 5,
  },
  up_move_speed: {
    name: "迅捷步伐",
    description: "移动速度提高 18。",
    category: "生存强化",
    sigil: "行",
    tone: "survival",
    maxLevel: 3,
  },
  up_kill_heal: {
    name: "猎手汲取",
    description: "每次击杀恢复 2 点生命。",
    category: "续航强化",
    sigil: "愈",
    tone: "support",
    maxLevel: 3,
  },
  up_range: {
    name: "延伸锋芒",
    description: "攻击范围提高 20。",
    category: "火力强化",
    sigil: "远",
    tone: "offense",
    maxLevel: 4,
  },
  up_knockback: {
    name: "震荡冲击",
    description: "命中时的击退强度提高 30。",
    category: "火力强化",
    sigil: "震",
    tone: "offense",
    maxLevel: 3,
  },
  up_slow: {
    name: "寒霜侵袭",
    description: "命中使敌人减速 30%，持续 1.5 秒。",
    category: "火力强化",
    sigil: "霜",
    tone: "offense",
    maxLevel: 3,
  },
  up_revive_speed: {
    name: "战地救援",
    description: "救援队友的速度提高 25%。",
    category: "协作强化",
    sigil: "援",
    tone: "support",
    maxLevel: 3,
  },
  up_revive_heal: {
    name: "复苏之光",
    description: "救起队友时额外恢复其 10% 生命。",
    category: "协作强化",
    sigil: "苏",
    tone: "support",
    maxLevel: 3,
  },
  up_hit_shield: {
    name: "冲击护盾",
    description: "每次受击优先吸收 15 点伤害。",
    category: "生存强化",
    sigil: "盾",
    tone: "survival",
    maxLevel: 3,
  },
  up_crit_chance: {
    name: "致命洞察",
    description: "暴击率提高 4%。",
    category: "火力强化",
    sigil: "暴",
    tone: "offense",
    maxLevel: 5,
  },
  up_crit_multiplier: {
    name: "弱点处决",
    description: "暴击伤害倍率提高 20%。",
    category: "火力强化",
    sigil: "决",
    tone: "offense",
    maxLevel: 3,
  },
  up_pulse_radius: {
    name: "脉冲扩张",
    description: "奥术脉冲的作用范围提高 25。",
    category: "火力强化",
    sigil: "域",
    tone: "offense",
    maxLevel: 4,
  },
  up_pulse_cooldown: {
    name: "奥术回响",
    description: "奥术脉冲冷却缩短 100 毫秒。",
    category: "火力强化",
    sigil: "奥",
    tone: "offense",
    maxLevel: 4,
  },
  up_boomerang_size: {
    name: "巨型回旋刃",
    description: "回旋刃范围提高 30，伤害提高 2 点。",
    category: "火力强化",
    sigil: "旋",
    tone: "offense",
    maxLevel: 3,
  },
  up_team_heal_overflow: {
    name: "生命涌流",
    description: "每次击杀额外恢复 1 点生命，可与其他恢复叠加。",
    category: "续航强化",
    sigil: "生",
    tone: "support",
    maxLevel: 3,
  },
  up_orbit_blade: {
    name: "旋刃护体",
    description: "解锁 1 把持续环绕角色的飞刃，自动切割附近敌人。",
    category: "技能解锁",
    sigil: "刃",
    tone: "offense",
    maxLevel: 1,
  },
  up_orbit_blade_count: {
    name: "多重旋刃",
    description: "额外增加 1 把环绕飞刃，并均匀分布在轨道上。",
    category: "环刃强化",
    sigil: "双",
    tone: "offense",
    maxLevel: 3,
  },
  up_orbit_blade_damage: {
    name: "锋刃淬炼",
    description: "每把环绕飞刃的伤害提高 5 点。",
    category: "环刃强化",
    sigil: "锋",
    tone: "offense",
    maxLevel: 4,
  },
  up_orbit_blade_reach: {
    name: "扩展轨道",
    description: "环刃轨道扩大 14，并提升刀刃的碰撞范围。",
    category: "环刃强化",
    sigil: "环",
    tone: "offense",
    maxLevel: 3,
  },
  up_orbit_blade_haste: {
    name: "疾速回旋",
    description: "环刃旋转更快，并缩短对同一敌人的命中间隔。",
    category: "环刃强化",
    sigil: "旋",
    tone: "offense",
    maxLevel: 3,
  },
};

const UNKNOWN_UPGRADE: UpgradePresentation = {
  name: "未知强化",
  description: "选择后获得一项新的战斗强化。",
  category: "战斗强化",
  sigil: "强",
  tone: "offense",
  maxLevel: 5,
};

/**
 * 升级三选一弹窗（M2-02，文档 5.4：升级选择在 React 层）。
 *
 * 数据来源：场景从服务端 Schema 快照提取本地玩家待选选项，
 * 经 `player:upgrade_options` 事件驱动显示（重连后仍显示，文档 3.7）。
 * 选择通过 chooseUpgrade 回调发送 `upgrade.choose`（commandId 幂等，服务端判定合法性）。
 */
export function UpgradeModal({ bridge, chooseUpgrade }: UpgradeModalProps): JSX.Element | null {
  const [options, setOptions] = useState<string[]>([]);
  const [upgrades, setUpgrades] = useState<Record<string, number>>({});
  const commandSeq = useRef(0);
  const chooseRef = useRef<((id: string) => void) | null>(null);

  const choose = (optionId: string): void => {
    commandSeq.current += 1;
    const commandId = `up_${Date.now()}_${commandSeq.current}`;
    chooseUpgrade(commandId, optionId);
  };
  chooseRef.current = choose;

  useEffect(() => {
    const unsubscribe = bridge.on("player:upgrade_options", ({ options: opts, upgrades: ups }) => {
      setOptions(opts);
      setUpgrades(ups);
    });
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "1" || event.key === "2" || event.key === "3") {
        const index = Number(event.key) - 1;
        setOptions((current) => {
          const option = current[index];
          if (option) {
            chooseRef.current?.(option);
          }
          return current;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      unsubscribe();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [bridge]);

  if (options.length === 0) {
    return null;
  }

  return (
    <div
      className="upgrade-modal"
      data-testid="upgrade-modal"
      role="dialog"
      aria-label="升级选择"
      aria-modal="true"
    >
      <section className="upgrade-modal__panel">
        <header className="upgrade-modal__header">
          <div>
            <span className="upgrade-modal__eyebrow">等级提升</span>
            <h2>选择一项升级</h2>
          </div>
          <div className="upgrade-modal__status">
            <i aria-hidden="true" />
            战斗仍在继续
          </div>
        </header>

        <div className="upgrade-modal__options">
          {options.map((id, index) => {
            const presentation = UPGRADE_PRESENTATIONS[id] ?? UNKNOWN_UPGRADE;
            const currentLevel = upgrades[id] ?? 0;
            const nextLevel = Math.min(currentLevel + 1, presentation.maxLevel);
            return (
              <button
                key={id}
                type="button"
                className="upgrade-option"
                data-tone={presentation.tone}
                data-testid={`upgrade-option-${index}`}
                aria-label={`${presentation.name}，${presentation.description}，当前 ${currentLevel} 级，选择后 ${nextLevel} 级`}
                onClick={() => choose(id)}
              >
                <span className="upgrade-option__topline">
                  <span className="upgrade-option__shortcut" aria-hidden="true">
                    {index + 1}
                  </span>
                  <span className="upgrade-option__category">{presentation.category}</span>
                  <span className="upgrade-option__sigil" aria-hidden="true">
                    {presentation.sigil}
                  </span>
                </span>

                <span className="upgrade-option__body">
                  <strong>{presentation.name}</strong>
                  <span className="upgrade-option__description">{presentation.description}</span>
                </span>

                <span className="upgrade-option__footer">
                  <span className="upgrade-option__level-copy">
                    <span>当前等级</span>
                    <strong>
                      {currentLevel} <small>/ {presentation.maxLevel}</small>
                    </strong>
                  </span>
                  <span className="upgrade-option__pips" aria-hidden="true">
                    {Array.from({ length: presentation.maxLevel }, (_, levelIndex) => (
                      <i
                        key={levelIndex}
                        className={
                          levelIndex < currentLevel
                            ? "is-active"
                            : levelIndex === currentLevel
                              ? "is-next"
                              : undefined
                        }
                      />
                    ))}
                  </span>
                  <span className="upgrade-option__next">升级至 Lv.{nextLevel}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
