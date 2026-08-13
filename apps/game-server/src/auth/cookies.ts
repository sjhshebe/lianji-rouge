/**
 * 解析 HTTP Cookie 头（零依赖，避免引入 cookie-parser）。
 * 支持 RFC 6265 基本格式：name=value; name2=value2
 */
export function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) {
    return result;
  }
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) {
      continue;
    }
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (name.length > 0) {
      result[name] = value;
    }
  }
  return result;
}
