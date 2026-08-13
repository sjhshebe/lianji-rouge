/** 应用版本，构建时展示用（正式版本号管理后续任务卡建立）。 */
export const APP_VERSION = "0.0.0" as const;

export function formatAppTitle(version: string = APP_VERSION): string {
  return `RogueLink v${version}`;
}
