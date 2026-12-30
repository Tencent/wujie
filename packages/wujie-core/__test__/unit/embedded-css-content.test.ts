import processTpl from "../../src/template";
import { clearAssetsCache, getEmbedHTML, getExternalStyleSheets } from "../../src/entry";

describe("embedded CSS content", () => {
  afterEach(() => clearAssetsCache());

  it.each(["$&", "$$", "$\u0060", "$'"])("preserves the literal token %s", async (token) => {
    const css = '.example::before { content: "' + token + '"; }';
    const { template, styles } = processTpl(
      '<link rel="stylesheet" href="app.css"><style>' + css + "</style>",
      "https://sub.example.com/",
      undefined
    );
    const fetched = jest.fn().mockResolvedValue({ status: 200, text: () => Promise.resolve(css) });
    const html = await getEmbedHTML(template, getExternalStyleSheets(styles, fetched, () => {}));

    expect(html.split(css)).toHaveLength(3);
  });
});
