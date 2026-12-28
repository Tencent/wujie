import { patchIframeHistory } from "../../src/iframe";

const appHostPath = "http://localhost:7600";

describe("子应用 history 支持 URL 对象", () => {
  const mainHostPath = window.location.origin;

  beforeEach(() => {
    window.history.replaceState(null, "", "/app/home");
    (window as any).__WUJIE = { sync: false, id: "app" };
    patchIframeHistory(window, appHostPath, mainHostPath);
  });

  afterEach(() => {
    delete (window.history as any).pushState;
    delete (window.history as any).replaceState;
    delete (window as any).__WUJIE;
    window.history.replaceState(null, "", "/");
  });

  (["pushState", "replaceState"] as const).forEach((method) => {
    it(`${method} 传入 URL 对象与传入字符串结果一致`, () => {
      const url = new URL("/app/about?id=1#top", appHostPath);

      window.history[method]({ from: "string" }, "", url.href);
      const expected = window.location.href;
      window.history.replaceState(null, "", "/app/home");
      window.history[method]({ from: "url" }, "", url);

      expect(expected).toBe(`${mainHostPath}/app/about?id=1#top`);
      expect(window.location.href).toBe(expected);
      expect(window.history.state).toEqual({ from: "url" });
    });
  });
});
