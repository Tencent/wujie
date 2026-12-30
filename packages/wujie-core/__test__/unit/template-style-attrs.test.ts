/**
 * 单元测试：基于浏览器原生解析的模板标签属性提取、通用透传与封闭边界原生 link 保留。
 */

import processTpl, { parseTagAttributes } from "../../src/template";
import { clearAssetsCache, getEmbedHTML, getExternalStyleSheets, processCssLoader } from "../../src/entry";
import { processCssLoaderForTemplate } from "../../src/shadow";

const BASE = "https://sub.example.com/app/";

const makeFetch = (cssMap: Record<string, string> | string) =>
  jest.fn((url: string) => {
    const text = typeof cssMap === "string" ? cssMap : cssMap[url] ?? "";
    return Promise.resolve({ status: 200, text: () => Promise.resolve(text) }) as any;
  });

function makeSandbox(plugins: any[] = [], fetchFn: any = makeFetch("body{color:red}")) {
  return {
    proxyLocation: new URL(BASE),
    plugins,
    replace: null,
    fetch: fetchFn,
    lifecycles: { loadError: jest.fn() },
    iframe: { contentDocument: document },
  } as any;
}

describe("模板标签浏览器解析与样式属性透传", () => {
  afterEach(() => {
    clearAssetsCache();
  });

  it("外链 link 转内联 style 时透传通用属性，且不复制 link 专用加载属性", async () => {
    const tpl =
      '<link rel="stylesheet" href="theme.css" media="(min-width: 600px)" title="Main" nonce="abc123" id="s1" data-theme="dark" crossorigin="anonymous" integrity="sha384-xxx" referrerpolicy="no-referrer" fetchpriority="high">';
    const { template, styles } = processTpl(tpl, BASE);
    const results = getExternalStyleSheets(styles, makeFetch("body{color:red}"), () => {});
    const html = await getEmbedHTML(template, results);

    const doc = new DOMParser().parseFromString(html, "text/html");
    const style = doc.querySelector("style");
    expect(style).not.toBeNull();
    expect(style.getAttribute("data-wujie-css-href")).toBe("https://sub.example.com/app/theme.css");
    expect(style.getAttribute("media")).toBe("(min-width: 600px)");
    expect(style.getAttribute("title")).toBe("Main");
    expect(style.getAttribute("nonce")).toBe("abc123");
    expect(style.getAttribute("id")).toBe("s1");
    expect(style.getAttribute("data-theme")).toBe("dark");
    // link 专用属性不复制到 <style>
    expect(style.hasAttribute("rel")).toBe(false);
    expect(style.hasAttribute("href")).toBe(false);
    expect(style.hasAttribute("crossorigin")).toBe(false);
    expect(style.hasAttribute("integrity")).toBe(false);
    expect(style.hasAttribute("referrerpolicy")).toBe(false);
    expect(style.hasAttribute("fetchpriority")).toBe(false);
  });

  it("processCssLoader 完整透传外链、内联与 cssIgnores 样式的 media 和其他属性", async () => {
    const tpl =
      '<link rel="stylesheet" href="print.css" media="print" data-kind="ext">' +
      '<link rel="stylesheet" href="ignored.css" media="print" title="Ignored" crossorigin="anonymous" data-kind="ign">' +
      '<style media="print" nonce="n1" data-vite-dev-id="/src/a.css">.a{color:blue}</style>';
    const { template, styles } = processTpl(tpl, BASE);
    const fetchFn = makeFetch("body{color:red}");
    const sandbox = makeSandbox([{ cssLoader: (code: string) => code }], fetchFn);

    const html = await processCssLoader(sandbox, template, () =>
      getExternalStyleSheets(
        styles.map((s) => ({ ...s, ignore: Boolean(s.src && s.src.includes("ignored.css")) })),
        fetchFn,
        () => {}
      )
    );

    const doc = new DOMParser().parseFromString(html, "text/html");
    const extStyle = doc.querySelector('style[data-kind="ext"]');
    expect(extStyle?.getAttribute("media")).toBe("print");
    expect(extStyle?.textContent).toContain("body{color:red}");

    const ignoredLink = doc.querySelector('link[data-kind="ign"]');
    expect(ignoredLink?.getAttribute("rel")).toBe("stylesheet");
    expect(ignoredLink?.getAttribute("href")).toBe("https://sub.example.com/app/ignored.css");
    expect(ignoredLink?.getAttribute("media")).toBe("print");
    expect(ignoredLink?.getAttribute("title")).toBe("Ignored");
    expect(ignoredLink?.getAttribute("crossorigin")).toBe("anonymous");

    const inlineStyle = doc.querySelector('style[data-vite-dev-id="/src/a.css"]');
    expect(inlineStyle?.getAttribute("media")).toBe("print");
    expect(inlineStyle?.getAttribute("nonce")).toBe("n1");
    expect(inlineStyle?.textContent).toContain(".a{color:blue}");
  });

  it("内联 style 正文里出现 media= 或 ignore 不会被误判为标签属性", async () => {
    const css = '.demo::after { content: " media=print ignore "; }';
    const { template, styles } = processTpl(`<style data-ok="1">${css}</style>`, BASE);

    expect(styles).toHaveLength(1);
    expect(styles[0].media).toBeUndefined();
    const html = await getEmbedHTML(
      template,
      getExternalStyleSheets(styles, makeFetch(""), () => {})
    );
    const doc = new DOMParser().parseFromString(html, "text/html");
    const style = doc.querySelector('style[data-ok="1"]');
    expect(style?.hasAttribute("media")).toBe(false);
    expect(style?.textContent).toContain(css);
  });

  it("disabled 样式表保留为原生 link 并补全 href，引号里的 disabled 不误判", () => {
    const tpl =
      '<link rel="stylesheet" href="off.css" disabled="false" title="Off" data-x="1">' +
      '<link rel="stylesheet" href="on.css" title="a disabled example">';
    const { template, styles } = processTpl(tpl, BASE);

    expect(styles.map((s) => s.src)).toEqual(["https://sub.example.com/app/on.css"]);
    const doc = new DOMParser().parseFromString(template, "text/html");
    const link = doc.querySelector("link[disabled]");
    expect(link).not.toBeNull();
    expect(link.getAttribute("href")).toBe("https://sub.example.com/app/off.css");
    expect(link.getAttribute("title")).toBe("Off");
    expect(link.getAttribute("data-x")).toBe("1");
  });

  it("alternate stylesheet 备用样式表保留为原生 link 并补全 href", () => {
    const tpl = '<link rel="alternate stylesheet" href="dark.css" title="Dark Theme">';
    const { template, styles } = processTpl(tpl, BASE);

    expect(styles).toHaveLength(0);
    const doc = new DOMParser().parseFromString(template, "text/html");
    const link = doc.querySelector("link");
    expect(link?.getAttribute("rel")).toBe("alternate stylesheet");
    expect(link?.getAttribute("href")).toBe("https://sub.example.com/app/dark.css");
    expect(link?.getAttribute("title")).toBe("Dark Theme");
  });

  it.each(["$&", "$$", "$`", "$'"])("CSS 正文包含替换标记 %s 时外链与内联均按字面保留", async (token) => {
    const css = `.example::before { content: "${token}"; }`;
    const tpl = `<link rel="stylesheet" href="app.css"><style>${css}</style>`;
    const { template, styles } = processTpl(tpl, BASE);
    const html = await getEmbedHTML(
      template,
      getExternalStyleSheets(styles, makeFetch(css), () => {})
    );

    expect(html.split(css)).toHaveLength(3);
  });

  it("插件 cssBeforeLoaders 与 cssAfterLoaders 透传 media 与 attrs", async () => {
    const sandbox = makeSandbox([
      {
        cssBeforeLoaders: [{ content: ".before{color:red}", media: "print", attrs: { "data-pos": "before" } }],
        cssAfterLoaders: [{ content: ".after{color:blue}", media: "screen", attrs: { nonce: "n2" } }],
      },
    ]);
    const htmlEl = document.createElement("html");
    htmlEl.innerHTML = "<head></head><body></body>";

    await processCssLoaderForTemplate(sandbox, htmlEl);

    const before = htmlEl.querySelector('style[data-pos="before"]');
    expect(before?.getAttribute("media")).toBe("print");
    expect(before?.textContent).toContain(".before{color:red}");

    const after = htmlEl.querySelector('style[nonce="n2"]');
    expect(after?.getAttribute("media")).toBe("screen");
    expect(after?.textContent).toContain(".after{color:blue}");
  });

  it("parseTagAttributes 与 script 解析支持无引号、布尔属性且不被引号值误导", () => {
    expect(parseTagAttributes('<link rel=stylesheet href=a.css disabled data-v="1">')).toEqual({
      rel: "stylesheet",
      href: "a.css",
      disabled: "",
      "data-v": "1",
    });

    const { scripts } = processTpl('<script src="main.js" data-note="async defer type=module"></script>', BASE);
    expect(scripts).toHaveLength(1);
    expect(scripts[0].async).toBeUndefined();
    expect(scripts[0].defer).toBeUndefined();
    expect(scripts[0].module).toBe(false);
    expect(scripts[0].attrs["data-note"]).toBe("async defer type=module");
  });
});
