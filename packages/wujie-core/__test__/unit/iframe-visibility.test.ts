/**
 * 逻辑沙箱 iframe 的隐藏方式回归测试（#1191）：
 * 1. 不能使用 display: none，避免 Firefox 不建立 PresShell 导致原生 getSelection() 返回 null 破坏右键菜单；
 * 2. 需不占位、不拦截事件、不参与 Tab 焦点和无障碍朗读；
 * 3. 内部空 body 需清零默认 margin，保证 shadow.ts 借用的原生 html.getBoundingClientRect() 维持全零基准。
 */

export {};

const { iframeGenerator } = require("../../src/iframe");

describe("iframeGenerator 逻辑沙箱隐藏样式", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  function createSandbox(id = "firefox-ctx-test") {
    return {
      id,
      url: "http://child.test/",
      degrade: false,
      plugins: [],
      proxyLocation: new URL("http://child.test/"),
      eventCleanupTracker: {
        trackMainDocumentListener: jest.fn(),
        untrackMainDocumentListener: jest.fn(),
        trackMainWindowListener: jest.fn(),
        untrackMainWindowListener: jest.fn(),
      },
    };
  }

  it("不使用 display: none，而是 visibility: hidden + 0 尺寸并隔离焦点与无障碍", () => {
    const sandbox = createSandbox();
    const iframe: HTMLIFrameElement = iframeGenerator(sandbox, {}, "http://host.test/", "http://child.test/", "/");

    expect(iframe.style.display).not.toBe("none");
    expect(iframe.style.visibility).toBe("hidden");
    expect(iframe.style.position).toBe("fixed");
    expect(iframe.style.width).toBe("0px");
    expect(iframe.style.height).toBe("0px");
    expect(iframe.style.pointerEvents).toBe("none");
    expect(iframe.getAttribute("tabindex")).toBe("-1");
    expect(iframe.getAttribute("aria-hidden")).toBe("true");
    expect(iframe.getAttribute("srcdoc")).toContain('style="margin:0"');
  });

  it("允许通过 attrs 自定义其他属性而不影响必需标识", () => {
    const sandbox = createSandbox("custom-attrs-test");
    const iframe: HTMLIFrameElement = iframeGenerator(
      sandbox,
      { "data-custom": "1", tabindex: "0" },
      "http://host.test/",
      "http://child.test/",
      "/"
    );

    expect(iframe.getAttribute("data-custom")).toBe("1");
    expect(iframe.getAttribute("tabindex")).toBe("0");
    expect(iframe.getAttribute("name")).toBe("custom-attrs-test");
  });
});
