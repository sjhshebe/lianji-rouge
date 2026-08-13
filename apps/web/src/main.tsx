import { createRoot } from "react-dom/client";
import { App } from "./App.js";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("root element #root not found");
}

// 注意：不使用 StrictMode。开发模式下 StrictMode 会双挂载组件（mount→cleanup→mount），
// 导致 GamePage 的 join 流程执行两次：第一次成功并消费座位令牌，第二次用已消费令牌
// join 被拒（400）。联机一次性凭证流程与 StrictMode 的副作用检测不兼容。
createRoot(rootEl).render(<App />);
