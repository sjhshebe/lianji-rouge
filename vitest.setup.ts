/**
 * Vitest 全局 setup：
 * jsdom 环境没有 canvas 2D 实现，而 Phaser 在模块加载时会检测 canvas 特性
 * （CanvasFeatures.checkInverseAlpha 等）。注入最小 2D context mock 使其通过
 * 检测——测试使用 Phaser.HEADLESS 模式，不产生真实渲染，mock 足够。
 * node 环境（无 HTMLCanvasElement）自动跳过。
 */

function installCanvasMock(): void {
  if (typeof window === "undefined" || typeof HTMLCanvasElement === "undefined") {
    return;
  }
  // jsdom 没有 requestAnimationFrame，Phaser 的 TimeStep 依赖它（HEADLESS 亦用 rAF 驱动 loop）
  if (typeof window.requestAnimationFrame !== "function") {
    window.requestAnimationFrame = (cb: FrameRequestCallback): number =>
      window.setTimeout(() => cb(Date.now()), 16) as unknown as number;
    window.cancelAnimationFrame = (id: number): void => window.clearTimeout(id);
  }

  const proto = HTMLCanvasElement.prototype as HTMLCanvasElement & { __canvasMocked?: boolean };
  if (proto.__canvasMocked) {
    return;
  }

  const contextMock = {
    fillStyle: "",
    globalAlpha: 1,
    fillRect: () => undefined,
    clearRect: () => undefined,
    drawImage: () => undefined,
    getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 0]) }),
    putImageData: () => undefined,
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    createRadialGradient: () => ({ addColorStop: () => undefined }),
  };

  proto.getContext = (() => contextMock) as typeof proto.getContext;
  proto.__canvasMocked = true;
}

installCanvasMock();
