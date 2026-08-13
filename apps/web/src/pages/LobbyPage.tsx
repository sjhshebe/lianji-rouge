import { useEffect, useMemo, useState, type ChangeEvent, type JSX } from "react";
import "./LobbyPage.css";

/** Supported menu languages. The parent owns the persisted locale. */
export type LobbyLocale = "zh" | "en";

/** Pages in the pre-game flow. Keeping this union exported makes App's state machine explicit. */
export type LobbyView = "home" | "mode" | "multiplayer" | "join" | "settings";

export type LobbyQuality = "low" | "medium" | "high";

export interface LobbySettings {
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  quality: LobbyQuality;
  fullscreen: boolean;
  screenShake: boolean;
  damageNumbers: boolean;
}

export interface RoomActionPayload {
  roomCode: string;
  nickname: string;
}

export interface LobbyPageProps {
  /** Controlled view. When omitted, the component starts on `home` and owns navigation. */
  view?: LobbyView;
  locale?: LobbyLocale;
  /** `initialRoomCode` is useful for an invitation URL; it is never submitted automatically. */
  initialRoomCode?: string;
  /** Optional controlled room code. */
  roomCode?: string;
  initialNickname?: string;
  /** Optional controlled nickname. */
  nickname?: string;
  busy?: boolean;
  error?: string | null;
  settings?: Partial<LobbySettings>;
  onViewChange?: (view: LobbyView) => void;
  onLocaleChange?: (locale: LobbyLocale) => void;
  onRoomCodeChange?: (roomCode: string) => void;
  onNicknameChange?: (nickname: string) => void;
  onStart?: () => void;
  onSolo?: (nickname: string) => void;
  onMultiplayer?: () => void;
  onCreateRoom?: (payload: { nickname: string }) => void;
  onJoinRoom?: (payload: RoomActionPayload) => void;
  onSettings?: () => void;
  onBack?: () => void;
  onSaveSettings?: (settings: LobbySettings) => void;
}

const DEFAULT_SETTINGS: LobbySettings = {
  masterVolume: 80,
  musicVolume: 65,
  sfxVolume: 85,
  quality: "high",
  fullscreen: false,
  screenShake: true,
  damageNumbers: true,
};

const PLAYER_ASSET = "/assets/top-down-shooter/sprite_player_ranger.png";
const GUARDIAN_ASSET = "/assets/top-down-shooter/sprite_player_guardian.png";
const CHASER_ASSET = "/assets/top-down-shooter/sprite_enemy_chaser.png";
const CHARGER_ASSET = "/assets/top-down-shooter/sprite_enemy_charger.png";
const BOSS_ASSET = "/assets/top-down-shooter/sprite_enemy_boss.png";
const PULSE_ASSET = "/assets/top-down-shooter/projectile_pulse.png";

const COPY = {
  zh: {
    menu: "主菜单",
    version: "开发预览 · v0.3.0",
    title: "RogueLink",
    subtitle: "并肩求生，穿过不断变化的废墟。",
    status: "服务器状态",
    online: "在线",
    start: "开始游戏",
    solo: "单人游戏",
    multiplayer: "多人游戏",
    join: "加入房间",
    settings: "设置",
    modeTitle: "选择游戏模式",
    modeSubtitle: "所有模式都使用服务器权威模拟，随时可以邀请队友。",
    soloDetail: "独自进入一间新房间，熟悉武器与敌人。",
    multiDetail: "创建房间并邀请最多 3 名队友。",
    multiTitle: "多人游戏",
    multiSubtitle: "创建一个房间，或者使用朋友发来的房间码。",
    create: "创建房间",
    createHint: "创建后会显示房间码，你可以复制给队友。",
    joinTitle: "加入房间",
    joinSubtitle: "输入 6–8 位房间码加入朋友的远征。",
    roomCode: "房间码",
    roomCodePlaceholder: "例如 7K4P9X",
    nickname: "你的昵称",
    nicknamePlaceholder: "输入一个昵称",
    continue: "继续",
    back: "返回",
    save: "保存设置",
    cancel: "取消",
    settingsTitle: "设置",
    settingsSubtitle: "调整体验，设置会保存在本机。",
    audio: "音频",
    master: "主音量",
    music: "音乐",
    effects: "音效",
    display: "显示",
    quality: "画质",
    low: "低",
    medium: "中",
    high: "高",
    fullscreen: "全屏",
    accessibility: "辅助功能",
    shake: "屏幕震动",
    damage: "伤害数字",
    requiredName: "请输入昵称。",
    invalidCode: "请输入 6–8 位房间码。",
    working: "处理中…",
    invitation: "检测到邀请房间码，确认后才会加入。",
    language: "语言",
    zh: "中文",
    en: "English",
    ready: "准备就绪",
  },
  en: {
    menu: "MAIN MENU",
    version: "DEV PREVIEW · v0.3.0",
    title: "RogueLink",
    subtitle: "Survive the ruins. Link up. Adapt.",
    status: "SERVER STATUS",
    online: "ONLINE",
    start: "Start game",
    solo: "Solo game",
    multiplayer: "Multiplayer",
    join: "Join room",
    settings: "Settings",
    modeTitle: "Choose a mode",
    modeSubtitle: "Every mode runs on the authoritative server and is ready for an invite.",
    soloDetail: "Open a fresh room alone and learn the weapons and enemies.",
    multiDetail: "Create a room and invite up to three teammates.",
    multiTitle: "Multiplayer",
    multiSubtitle: "Create a room, or use a room code from a friend.",
    create: "Create room",
    createHint: "Your room code appears after creation so you can share it.",
    joinTitle: "Join a room",
    joinSubtitle: "Enter a 6–8 character room code to join an expedition.",
    roomCode: "Room code",
    roomCodePlaceholder: "e.g. 7K4P9X",
    nickname: "Your name",
    nicknamePlaceholder: "Choose a name",
    continue: "Continue",
    back: "Back",
    save: "Save settings",
    cancel: "Cancel",
    settingsTitle: "Settings",
    settingsSubtitle: "Tune your experience. Settings stay on this device.",
    audio: "Audio",
    master: "Master volume",
    music: "Music",
    effects: "Effects",
    display: "Display",
    quality: "Quality",
    low: "Low",
    medium: "Medium",
    high: "High",
    fullscreen: "Fullscreen",
    accessibility: "Accessibility",
    shake: "Screen shake",
    damage: "Damage numbers",
    requiredName: "Enter a name to continue.",
    invalidCode: "Enter a 6–8 character room code.",
    working: "Working…",
    invitation: "An invitation code is ready. You will join only after confirming.",
    language: "Language",
    zh: "中文",
    en: "English",
    ready: "READY",
  },
} as const;

type Copy = (typeof COPY)[LobbyLocale];

function normalizeRoomCode(value: string): string {
  return value
    .toUpperCase()
    .replace(/[^23456789ABCDEFGHJKLMNPQRSTUVWXYZ]/g, "")
    .slice(0, 8);
}

function mergeSettings(settings?: Partial<LobbySettings>): LobbySettings {
  return { ...DEFAULT_SETTINGS, ...settings };
}

function ActionButton({
  children,
  onClick,
  variant = "secondary",
  disabled = false,
  type = "button",
  className = "",
}: {
  children: React.ReactNode;
  onClick?: () => void;
  variant?: "primary" | "secondary" | "quiet";
  disabled?: boolean;
  type?: "button" | "submit";
  className?: string;
}): JSX.Element {
  return (
    <button
      className={`rl-action rl-action--${variant} ${className}`.trim()}
      type={type}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  );
}

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}): JSX.Element {
  return (
    <label className="rl-toggle">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="rl-toggle__track" aria-hidden="true">
        <span className="rl-toggle__thumb" />
      </span>
    </label>
  );
}

function CombatBackdrop({ copy }: { copy: Copy }): JSX.Element {
  return (
    <aside className="rl-scene" aria-label={copy.title}>
      <div className="rl-scene__header">
        <span className="rl-eyebrow">SECTOR 07 / NIGHTFALL</span>
        <span className="rl-scene__signal">
          <i /> {copy.ready}
        </span>
      </div>
      <div className="rl-scene__map" aria-hidden="true">
        <span className="rl-map-line rl-map-line--one" />
        <span className="rl-map-line rl-map-line--two" />
        <span className="rl-map-block rl-map-block--one" />
        <span className="rl-map-block rl-map-block--two" />
        <span className="rl-map-block rl-map-block--three" />
        <img className="rl-sprite rl-sprite--player" src={PLAYER_ASSET} alt="" />
        <img className="rl-sprite rl-sprite--guardian" src={GUARDIAN_ASSET} alt="" />
        <img className="rl-sprite rl-sprite--chaser" src={CHASER_ASSET} alt="" />
        <img className="rl-sprite rl-sprite--charger" src={CHARGER_ASSET} alt="" />
        <img className="rl-sprite rl-sprite--boss" src={BOSS_ASSET} alt="" />
        <img className="rl-projectile" src={PULSE_ASSET} alt="" />
        <span className="rl-crosshair" />
      </div>
      <div className="rl-scene__footer">
        <span>
          <b /> 1–4 PLAYERS
        </span>
        <span>WASD / MOUSE</span>
      </div>
    </aside>
  );
}

export function LobbyPage({
  view: controlledView,
  locale = "zh",
  initialRoomCode = "",
  roomCode,
  initialNickname = "",
  nickname,
  busy = false,
  error = null,
  settings,
  onViewChange,
  onLocaleChange,
  onRoomCodeChange,
  onNicknameChange,
  onStart,
  onSolo,
  onMultiplayer,
  onCreateRoom,
  onJoinRoom,
  onSettings,
  onBack,
  onSaveSettings,
}: LobbyPageProps): JSX.Element {
  const copy = COPY[locale];
  const [localView, setLocalView] = useState<LobbyView>(controlledView ?? "home");
  const [localRoomCode, setLocalRoomCode] = useState(() => normalizeRoomCode(initialRoomCode));
  const [localNickname, setLocalNickname] = useState(initialNickname);
  const [draftSettings, setDraftSettings] = useState<LobbySettings>(() => mergeSettings(settings));
  const activeView = controlledView ?? localView;
  const currentRoomCode = roomCode === undefined ? localRoomCode : normalizeRoomCode(roomCode);
  const currentNickname = nickname === undefined ? localNickname : nickname;

  useEffect(() => {
    if (controlledView !== undefined) setLocalView(controlledView);
  }, [controlledView]);

  useEffect(() => {
    if (roomCode === undefined) setLocalRoomCode(normalizeRoomCode(initialRoomCode));
  }, [initialRoomCode, roomCode]);

  useEffect(() => {
    setDraftSettings(mergeSettings(settings));
  }, [settings]);

  const navigate = (next: LobbyView): void => {
    onViewChange?.(next);
    if (controlledView === undefined) setLocalView(next);
  };

  const updateRoomCode = (next: string): void => {
    const normalized = normalizeRoomCode(next);
    if (roomCode === undefined) setLocalRoomCode(normalized);
    onRoomCodeChange?.(normalized);
  };

  const updateNickname = (next: string): void => {
    if (nickname === undefined) setLocalNickname(next);
    onNicknameChange?.(next);
  };

  const goBack = (): void => {
    if (onBack) {
      onBack();
      return;
    }
    navigate(activeView === "settings" || activeView === "mode" ? "home" : "mode");
  };

  const nameIsValid = currentNickname.trim().length > 0;
  const codeIsValid = currentRoomCode.length >= 6;
  const submitJoin = (): void => {
    if (!nameIsValid || !codeIsValid || busy) return;
    onJoinRoom?.({ roomCode: currentRoomCode, nickname: currentNickname.trim() });
  };
  const submitSolo = (): void => {
    if (!nameIsValid || busy) return;
    onSolo?.(currentNickname.trim());
  };

  const panelTitle = useMemo(() => {
    if (activeView === "mode") return copy.modeTitle;
    if (activeView === "multiplayer") return copy.multiTitle;
    if (activeView === "join") return copy.joinTitle;
    if (activeView === "settings") return copy.settingsTitle;
    return copy.menu;
  }, [activeView, copy]);

  return (
    <main className="rl-shell">
      <div className="rl-topbar">
        <button
          className="rl-brand"
          type="button"
          onClick={() => navigate("home")}
          aria-label={copy.title}
        >
          <span className="rl-brand__mark">RL</span>
          <span className="rl-brand__name">{copy.title}</span>
        </button>
        <div className="rl-topbar__meta">
          <span className="rl-version">{copy.version}</span>
          <span className="rl-status">
            <i /> {copy.online}
          </span>
          <div className="rl-locale" role="group" aria-label={copy.language}>
            <button
              type="button"
              className={locale === "zh" ? "is-active" : ""}
              onClick={() => onLocaleChange?.("zh")}
            >
              {copy.zh}
            </button>
            <button
              type="button"
              className={locale === "en" ? "is-active" : ""}
              onClick={() => onLocaleChange?.("en")}
            >
              {copy.en}
            </button>
          </div>
        </div>
      </div>

      <div className="rl-layout">
        <section className="rl-panel" aria-labelledby="rl-panel-title">
          <div className="rl-panel__heading">
            <span className="rl-eyebrow">{copy.menu}</span>
            <h1 id="rl-panel-title">{panelTitle}</h1>
          </div>

          {activeView === "home" && (
            <HomePanel
              copy={copy}
              nickname={currentNickname}
              onNicknameChange={updateNickname}
              onStart={() => {
                onStart?.();
                if (!onStart) navigate("mode");
              }}
              onSolo={() => (onSolo ? submitSolo() : navigate("mode"))}
              onMultiplayer={() => (onMultiplayer ? onMultiplayer() : navigate("multiplayer"))}
              onJoin={() => navigate("join")}
              onSettings={() => (onSettings ? onSettings() : navigate("settings"))}
              busy={busy}
              nameIsValid={nameIsValid}
            />
          )}

          {activeView === "mode" && (
            <ModePanel
              copy={copy}
              busy={busy}
              onBack={goBack}
              onSolo={submitSolo}
              onMultiplayer={() => (onMultiplayer ? onMultiplayer() : navigate("multiplayer"))}
              nameIsValid={nameIsValid}
            />
          )}

          {activeView === "multiplayer" && (
            <MultiplayerPanel
              copy={copy}
              busy={busy}
              nickname={currentNickname}
              onNicknameChange={updateNickname}
              onBack={goBack}
              onCreate={() => nameIsValid && onCreateRoom?.({ nickname: currentNickname.trim() })}
              onJoin={() => navigate("join")}
              nameIsValid={nameIsValid}
            />
          )}

          {activeView === "join" && (
            <JoinPanel
              copy={copy}
              busy={busy}
              error={error}
              roomCode={currentRoomCode}
              nickname={currentNickname}
              onRoomCodeChange={updateRoomCode}
              onNicknameChange={updateNickname}
              onBack={goBack}
              onJoin={submitJoin}
              codeIsValid={codeIsValid}
              nameIsValid={nameIsValid}
              initialRoomCode={initialRoomCode}
            />
          )}

          {activeView === "settings" && (
            <SettingsPanel
              copy={copy}
              settings={draftSettings}
              busy={busy}
              onChange={setDraftSettings}
              onBack={goBack}
              onSave={() => onSaveSettings?.(draftSettings)}
            />
          )}

          {error && activeView !== "join" && (
            <p className="rl-error" role="alert">
              {error}
            </p>
          )}
        </section>
        <CombatBackdrop copy={copy} />
      </div>
    </main>
  );
}

function HomePanel({
  copy,
  nickname,
  onNicknameChange,
  onStart,
  onSolo,
  onMultiplayer,
  onJoin,
  onSettings,
  busy,
  nameIsValid,
}: {
  copy: Copy;
  nickname: string;
  onNicknameChange: (value: string) => void;
  onStart: () => void;
  onSolo: () => void;
  onMultiplayer: () => void;
  onJoin: () => void;
  onSettings: () => void;
  busy: boolean;
  nameIsValid: boolean;
}): JSX.Element {
  return (
    <div className="rl-home">
      <p className="rl-lede">{copy.subtitle}</p>
      <label className="rl-field rl-field--name">
        <span>{copy.nickname}</span>
        <input
          value={nickname}
          onChange={(event) => onNicknameChange(event.target.value.slice(0, 20))}
          placeholder={copy.nicknamePlaceholder}
          maxLength={20}
        />
      </label>
      <div className="rl-home__actions">
        <ActionButton variant="primary" onClick={onStart} disabled={busy || !nameIsValid}>
          {busy ? copy.working : copy.start}
          <span aria-hidden="true">↗</span>
        </ActionButton>
        <div className="rl-action-grid">
          <ActionButton onClick={onSolo} disabled={busy || !nameIsValid}>
            <span className="rl-button-icon" aria-hidden="true">
              ◈
            </span>
            {copy.solo}
          </ActionButton>
          <ActionButton onClick={onMultiplayer} disabled={busy}>
            <span className="rl-button-icon" aria-hidden="true">
              ⌘
            </span>
            {copy.multiplayer}
          </ActionButton>
          <ActionButton onClick={onJoin} disabled={busy}>
            <span className="rl-button-icon" aria-hidden="true">
              ↪
            </span>
            {copy.join}
          </ActionButton>
          <ActionButton variant="quiet" onClick={onSettings} disabled={busy}>
            <span className="rl-button-icon" aria-hidden="true">
              ⚙
            </span>
            {copy.settings}
          </ActionButton>
        </div>
      </div>
    </div>
  );
}

function ModePanel({
  copy,
  busy,
  onBack,
  onSolo,
  onMultiplayer,
  nameIsValid,
}: {
  copy: Copy;
  busy: boolean;
  onBack: () => void;
  onSolo: () => void;
  onMultiplayer: () => void;
  nameIsValid: boolean;
}): JSX.Element {
  return (
    <div className="rl-subpanel">
      <p className="rl-lede">{copy.modeSubtitle}</p>
      <div className="rl-choice-list">
        <button
          className="rl-choice"
          type="button"
          onClick={onSolo}
          disabled={busy || !nameIsValid}
        >
          <span className="rl-choice__number">01</span>
          <span className="rl-choice__copy">
            <strong>{copy.solo}</strong>
            <small>{copy.soloDetail}</small>
          </span>
          <span aria-hidden="true">→</span>
        </button>
        <button className="rl-choice" type="button" onClick={onMultiplayer} disabled={busy}>
          <span className="rl-choice__number">02</span>
          <span className="rl-choice__copy">
            <strong>{copy.multiplayer}</strong>
            <small>{copy.multiDetail}</small>
          </span>
          <span aria-hidden="true">→</span>
        </button>
      </div>
      <ActionButton variant="quiet" onClick={onBack}>
        ← {copy.back}
      </ActionButton>
    </div>
  );
}

function MultiplayerPanel({
  copy,
  busy,
  nickname,
  onNicknameChange,
  onBack,
  onCreate,
  onJoin,
  nameIsValid,
}: {
  copy: Copy;
  busy: boolean;
  nickname: string;
  onNicknameChange: (value: string) => void;
  onBack: () => void;
  onCreate: () => void;
  onJoin: () => void;
  nameIsValid: boolean;
}): JSX.Element {
  return (
    <div className="rl-subpanel">
      <p className="rl-lede">{copy.multiSubtitle}</p>
      <label className="rl-field">
        <span>{copy.nickname}</span>
        <input
          value={nickname}
          onChange={(event) => onNicknameChange(event.target.value.slice(0, 20))}
          placeholder={copy.nicknamePlaceholder}
          maxLength={20}
        />
      </label>
      <div className="rl-flow-actions">
        <ActionButton variant="primary" onClick={onCreate} disabled={busy || !nameIsValid}>
          {busy ? copy.working : copy.create}
          <span aria-hidden="true">＋</span>
        </ActionButton>
        <ActionButton onClick={onJoin} disabled={busy}>
          {copy.join}
          <span aria-hidden="true">→</span>
        </ActionButton>
      </div>
      <p className="rl-hint">{copy.createHint}</p>
      <ActionButton variant="quiet" onClick={onBack}>
        ← {copy.back}
      </ActionButton>
    </div>
  );
}

function JoinPanel({
  copy,
  busy,
  error,
  roomCode,
  nickname,
  onRoomCodeChange,
  onNicknameChange,
  onBack,
  onJoin,
  codeIsValid,
  nameIsValid,
  initialRoomCode,
}: {
  copy: Copy;
  busy: boolean;
  error: string | null;
  roomCode: string;
  nickname: string;
  onRoomCodeChange: (value: string) => void;
  onNicknameChange: (value: string) => void;
  onBack: () => void;
  onJoin: () => void;
  codeIsValid: boolean;
  nameIsValid: boolean;
  initialRoomCode: string;
}): JSX.Element {
  return (
    <form
      className="rl-subpanel"
      onSubmit={(event) => {
        event.preventDefault();
        onJoin();
      }}
    >
      <p className="rl-lede">{copy.joinSubtitle}</p>
      {initialRoomCode && (
        <p className="rl-invite">
          <span aria-hidden="true">↗</span>
          {copy.invitation}
        </p>
      )}
      <label className="rl-field">
        <span>{copy.roomCode}</span>
        <input
          autoFocus
          value={roomCode}
          onChange={(event) => onRoomCodeChange(event.target.value)}
          placeholder={copy.roomCodePlaceholder}
          inputMode="text"
          autoComplete="off"
          maxLength={8}
          aria-invalid={Boolean(error) || (roomCode.length > 0 && !codeIsValid)}
        />
      </label>
      <label className="rl-field">
        <span>{copy.nickname}</span>
        <input
          value={nickname}
          onChange={(event) => onNicknameChange(event.target.value.slice(0, 20))}
          placeholder={copy.nicknamePlaceholder}
          maxLength={20}
        />
      </label>
      {error && (
        <p className="rl-error" role="alert">
          {error}
        </p>
      )}
      <div className="rl-flow-actions">
        <ActionButton
          type="submit"
          variant="primary"
          disabled={busy || !codeIsValid || !nameIsValid}
        >
          {busy ? copy.working : copy.continue}
          <span aria-hidden="true">→</span>
        </ActionButton>
        <ActionButton variant="quiet" onClick={onBack}>
          {copy.back}
        </ActionButton>
      </div>
    </form>
  );
}

function SettingsPanel({
  copy,
  settings,
  busy,
  onChange,
  onBack,
  onSave,
}: {
  copy: Copy;
  settings: LobbySettings;
  busy: boolean;
  onChange: (settings: LobbySettings) => void;
  onBack: () => void;
  onSave: () => void;
}): JSX.Element {
  const setNumber =
    (key: "masterVolume" | "musicVolume" | "sfxVolume") =>
    (event: ChangeEvent<HTMLInputElement>): void =>
      onChange({ ...settings, [key]: Number(event.target.value) });
  return (
    <div className="rl-subpanel rl-settings">
      <p className="rl-lede">{copy.settingsSubtitle}</p>
      <fieldset>
        <legend>{copy.audio}</legend>
        <Slider
          label={copy.master}
          value={settings.masterVolume}
          onChange={setNumber("masterVolume")}
        />
        <Slider
          label={copy.music}
          value={settings.musicVolume}
          onChange={setNumber("musicVolume")}
        />
        <Slider label={copy.effects} value={settings.sfxVolume} onChange={setNumber("sfxVolume")} />
      </fieldset>
      <fieldset>
        <legend>{copy.display}</legend>
        <label className="rl-select">
          <span>{copy.quality}</span>
          <select
            value={settings.quality}
            onChange={(event) =>
              onChange({ ...settings, quality: event.target.value as LobbyQuality })
            }
          >
            <option value="low">{copy.low}</option>
            <option value="medium">{copy.medium}</option>
            <option value="high">{copy.high}</option>
          </select>
        </label>
        <Toggle
          label={copy.fullscreen}
          checked={settings.fullscreen}
          onChange={(checked) => onChange({ ...settings, fullscreen: checked })}
        />
      </fieldset>
      <fieldset>
        <legend>{copy.accessibility}</legend>
        <Toggle
          label={copy.shake}
          checked={settings.screenShake}
          onChange={(checked) => onChange({ ...settings, screenShake: checked })}
        />
        <Toggle
          label={copy.damage}
          checked={settings.damageNumbers}
          onChange={(checked) => onChange({ ...settings, damageNumbers: checked })}
        />
      </fieldset>
      <div className="rl-flow-actions">
        <ActionButton variant="primary" onClick={onSave} disabled={busy}>
          {busy ? copy.working : copy.save}
          <span aria-hidden="true">✓</span>
        </ActionButton>
        <ActionButton variant="quiet" onClick={onBack}>
          {copy.cancel}
        </ActionButton>
      </div>
    </div>
  );
}

function Slider({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
}): JSX.Element {
  return (
    <label className="rl-slider">
      <span>{label}</span>
      <input type="range" min={0} max={100} step={1} value={value} onChange={onChange} />
      <output>{value}</output>
    </label>
  );
}
