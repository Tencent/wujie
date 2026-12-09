/**
 * 单元测试：入口 HTML 里内联 <style media="print"> 的 media 必须保留。
 *
 * 这是 media 透传的第四个入口：首屏 <link>、插件 loader、动态 <link> 均已覆盖，
 * 内联 <style> 在 processTpl 里被收成 { src: "", content }，media 直接丢了。
 */

export {};

import processTpl from "../../src/template";
import { getExternalStyleSheets, getEmbedHTML, processCssLoader } from "../../src/entry";

const BASE = "https://sub.example.com/app/";
const fetchOk = (() => Promise.resolve({ text: () => Promise.resolve("") })) as any;

describe("内联 <style> 的 media 透传", () => {
  it("processTpl 采集 <style> 上的 media", () => {
    const { styles } = processTpl('<style media="print">body{color:red}</style>', BASE, undefined);

    expect(styles[0].media).toBe("print");
  });

  it("processTpl 采集单引号包裹的 media", () => {
    const { styles } = processTpl("<style media='print'>body{}</style>", BASE, undefined);

    expect(styles[0].media).toBe("print");
  });

  it("processTpl 采集带空格括号的 media", () => {
    const { styles } = processTpl('<style media="(max-width: 600px)">body{}</style>', BASE, undefined);

    expect(styles[0].media).toBe("(max-width: 600px)");
  });

  it("生成的内联 style 带上 media", async () => {
    const { template, styles } = processTpl('<style media="print">body{color:red}</style>', BASE, undefined);

    const html = await getEmbedHTML(
      template,
      getExternalStyleSheets(styles, fetchOk, () => {})
    );

    expect(html).toContain('media="print"');
    expect(html).toContain("body{color:red}");
  });

  it("走 processCssLoader 的真实链路时 media 不被丢掉", async () => {
    // processCssLoader 会把 StyleResultList 重新 map 一遍来套插件 loader。
    // 逐字段挑 src/ignore/contentPromise 会把 media 丢掉，只有走这条链路才测得出来。
    const sandbox = {
      proxyLocation: { href: BASE },
      plugins: [{ cssLoader: (code: string) => code }],
    } as any;
    const { template, styles } = processTpl('<style media="print">body{color:red}</style>', BASE, undefined);

    const html = await processCssLoader(sandbox, template, () =>
      getExternalStyleSheets(styles, fetchOk, () => {})
    );

    expect(html).toContain('media="print"');
    expect(html).toContain("body{color:red}");
  });

  it("没有 media 时不输出该属性", async () => {
    const { template, styles } = processTpl("<style>body{margin:0}</style>", BASE, undefined);

    const html = await getEmbedHTML(
      template,
      getExternalStyleSheets(styles, fetchOk, () => {})
    );

    expect(html).toContain("body{margin:0}");
    expect(html).not.toContain("media=");
  });
});
