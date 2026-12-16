import { getInlineCode, warn } from "./utils";

const ALL_SCRIPT_REGEX = /(<script\b[\s\S]*?>)[\s\S]*?<\/script>/gi;
const LINK_TAG_REGEX = /<link\b[^>]*>/gi;
const STYLE_TAG_REGEX = /(<style\b[^>]*>)([\s\S]*?)<\/style>/gi;
const HTML_COMMENT_REGEX = /<!--([\s\S]*?)-->/g;

// 仅对 <link> 加载资源有意义的属性，转为内联 <style> 时不复制
export const LINK_ONLY_ATTRS = new Set([
  "rel",
  "href",
  "type",
  "as",
  "crossorigin",
  "integrity",
  "referrerpolicy",
  "fetchpriority",
  "hreflang",
  "sizes",
]);

let inertDocument: Document | null = null;

/**
 * 获取惰性缓存的空文档，用于在无副作用上下文中解析标签和构造序列化节点。
 */
export function getInertDocument(): Document {
  if (!inertDocument) {
    inertDocument = window.document.implementation.createHTMLDocument("");
  }
  return inertDocument;
}

function debugLog(msg: string, data?: any): void {
  if (typeof window !== "undefined" && (window as any).__WUJIE_DEBUG__) {
    console?.debug(`[wujie debug]: ${msg}`, data);
  }
}

/**
 * 提取单个标签的开始标签并交给浏览器解析，避免把大段 style/script 正文送进解析器。
 */
function parseTagElement(tagOuterHTML: string, closingTag?: string): Element | null {
  try {
    const doc = getInertDocument();
    const tpl = doc.createElement("template");
    const openTagMatch = /^<[-\w]+\b[^>]*>/i.exec(tagOuterHTML.trim());
    const fragment = openTagMatch ? openTagMatch[0] + (closingTag || "") : tagOuterHTML;
    tpl.innerHTML = fragment;
    return tpl.content.firstElementChild;
  } catch (e) {
    warn("解析模板标签失败，已降级处理", { tag: tagOuterHTML.slice(0, 120), error: e });
    return null;
  }
}

function getElementAttrs(el: Element): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (let i = 0; i < el.attributes.length; i++) {
    const attr = el.attributes[i];
    attrs[attr.name] = attr.value;
  }
  return attrs;
}

/**
 * 把属性表复制到目标元素上，支持跳过 link 专用属性，遇到非法属性名时跳过并记录告警。
 */
export function applyStyleAttrs(
  element: Element,
  attrs?: Record<string, string | boolean>,
  options?: { stripLinkOnlyAttrs?: boolean; preserveExisting?: boolean }
): void {
  if (!attrs) return;
  const { stripLinkOnlyAttrs = false, preserveExisting = false } = options || {};
  Object.keys(attrs).forEach((name) => {
    const lowerName = name.toLowerCase();
    if (stripLinkOnlyAttrs && LINK_ONLY_ATTRS.has(lowerName)) return;
    if (preserveExisting && element.hasAttribute(name)) return;
    const rawVal = attrs[name];
    if (rawVal === false) return;
    const val = rawVal === true ? "" : String(rawVal);
    try {
      element.setAttribute(name, val);
    } catch (e) {
      warn("复制样式标签属性失败，已跳过该属性", { name, value: rawVal, error: e });
    }
  });
}

export type ScriptAttributes = {
  [key: string]: string | boolean; // 所有属性都可以是字符串或布尔值类型
};
/** 脚本对象 */
export interface ScriptBaseObject {
  /** 脚本地址，内联为空 */
  src?: string;
  /** 脚本是否为async执行 */
  async?: boolean;
  /** 脚本是否为defer执行 */
  defer?: boolean;
  /** 脚本是否为module模块 */
  module?: boolean;
  /** 脚本是否设置crossorigin */
  crossorigin?: boolean;
  /** 脚本crossorigin的类型 */
  crossoriginType?: "anonymous" | "use-credentials" | "";
  /** 脚本正则匹配属性 */
  attrs?: ScriptAttributes;
}
export type ScriptObject = ScriptBaseObject & {
  /** 内联script的代码 */
  content?: string;
  /** 忽略，子应用自行请求 */
  ignore?: boolean;
  /** 子应用加载完毕事件 */
  onload?: Function;
};

/** 样式对象 */
export interface StyleObject {
  /** 样式地址， 内联为空 */
  src?: string;
  /** 样式代码 */
  content?: string;
  /** 忽略，子应用自行请求 */
  ignore?: boolean;
  /** 样式的 media 属性，兼容旧调用方（如插件 cssBeforeLoaders / cssAfterLoaders） */
  media?: string;
  /** 原标签的完整属性表（由浏览器解析获得） */
  attrs?: Record<string, string | boolean>;
}

export interface TemplateResult {
  template: string;
  scripts: ScriptObject[];
  styles: StyleObject[];
  entry: string | ScriptObject;
}

function hasProtocol(url) {
  return url.startsWith("//") || url.startsWith("http://") || url.startsWith("https://");
}

function getEntirePath(path, baseURI) {
  try {
    return new URL(path, baseURI).toString();
  } catch {
    // baseURI 不是合法的绝对地址时（defaultGetPublicPath 的 catch 分支就会返回 ""），
    // 保留原始地址，让子应用按自己的 location 去解析，
    // 而不是让整份模板解析直接抛 TypeError 导致子应用加载失败
    return path;
  }
}

function isValidJavaScriptType(type) {
  const handleTypes = [
    "text/javascript",
    "module",
    "application/javascript",
    "text/ecmascript",
    "application/ecmascript",
    "importmap",
  ];
  return !type || handleTypes.indexOf(type) !== -1;
}

/**
 * 解析标签的属性
 * 优先交给浏览器 inert <template> 解析，支持无引号属性、布尔属性与含特殊字符的值；
 * 解析失败时回退到正则提取。
 * @param tagOuterHTML 标签的 outerHTML 或开始标签
 * @returns 返回一个对象，包含标签的所有属性
 */
export function parseTagAttributes(tagOuterHTML: string): Record<string, string> {
  if (!tagOuterHTML) return {};
  const el = parseTagElement(tagOuterHTML);
  if (el) {
    return getElementAttrs(el);
  }

  const pattern = /<[-\w]+\s+([^>]*)>/i;
  const matches = pattern.exec(tagOuterHTML);

  if (!matches) {
    return {};
  }

  const attributesString = matches[1];
  const attributesPattern = /([^\s=]+)\s*=\s*(['"])(.*?)\2/g;
  const attributesObject: Record<string, string> = {};

  let attributeMatches;
  while ((attributeMatches = attributesPattern.exec(attributesString)) !== null) {
    const attributeName = attributeMatches[1];
    const attributeValue = attributeMatches[3];
    attributesObject[attributeName] = attributeValue;
  }

  return attributesObject;
}

function isModuleScriptSupported() {
  const s = window.document.createElement("script");
  return "noModule" in s;
}

export const genLinkReplaceSymbol = (linkHref, preloadOrPrefetch = false) =>
  `<!-- ${preloadOrPrefetch ? "prefetch/preload/modulepreload" : ""} link ${linkHref} replaced by wujie -->`;
export const getInlineStyleReplaceSymbol = (index) => `<!-- inline-style-${index} replaced by wujie -->`;
export const genScriptReplaceSymbol = (scriptSrc, type = "") =>
  `<!-- ${type} script ${scriptSrc} replaced by wujie -->`;
export const inlineScriptReplaceSymbol = "<!-- inline scripts replaced by wujie -->";
export const genIgnoreAssetReplaceSymbol = (url) => `<!-- ignore asset ${url || "file"} replaced by wujie -->`;
export const genModuleScriptReplaceSymbol = (scriptSrc, moduleSupport) =>
  `<!-- ${moduleSupport ? "nomodule" : "module"} script ${scriptSrc} ignored by wujie -->`;

/**
 * parse the script link from the template
 * 1. collect stylesheets
 * 2. use global eval to evaluate the inline scripts
 *    see https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Function#Difference_between_Function_constructor_and_function_declaration
 *    see https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/eval#Do_not_ever_use_eval!
 * @param tpl
 * @param baseURI
 * @stripStyles whether to strip the css links
 * @returns {{template: void | string | *, scripts: *[], entry: *}}
 */
export default function processTpl(tpl: String, baseURI: String, postProcessTemplate?: Function): TemplateResult {
  const scripts: ScriptObject[] = [];
  const styles: StyleObject[] = [];
  let entry = null;
  const moduleSupport = isModuleScriptSupported();
  const template = tpl

    /*
     remove html comment first
     */
    .replace(HTML_COMMENT_REGEX, "")

    .replace(LINK_TAG_REGEX, (match) => {
      const linkEl = parseTagElement(match);
      if (!linkEl) return match;

      const relTokens = (linkEl.getAttribute("rel") || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
      const href = linkEl.getAttribute("href");
      const attrs = getElementAttrs(linkEl);

      /*
       change the css link
       */
      if (relTokens.includes("stylesheet") && href) {
        const newHref = hasProtocol(href) ? href : getEntirePath(href, baseURI);

        if (linkEl.hasAttribute("ignore")) {
          debugLog("样式 link 命中 ignore 属性，交给子应用自行处理", { href: newHref });
          return genIgnoreAssetReplaceSymbol(newHref);
        }

        // <style> 无法忠实表达 disabled 与 alternate 备用样式表语义，保留原生 <link> 并补全 href
        const keepNativeReason = linkEl.hasAttribute("disabled")
          ? "disabled"
          : relTokens.includes("alternate")
          ? "alternate"
          : "";
        if (keepNativeReason) {
          linkEl.setAttribute("href", newHref);
          debugLog("保留原生样式 link，不转内联 style", { href: newHref, reason: keepNativeReason });
          return linkEl.outerHTML;
        }

        const media = linkEl.getAttribute("media") ?? undefined;
        styles.push({ src: newHref, media, attrs });
        debugLog("采集外链样式 link，准备转内联 style", { href: newHref, media });
        return genLinkReplaceSymbol(newHref);
      }

      const isPreloadOrPrefetch = relTokens.some(
        (token) => token === "preload" || token === "prefetch" || token === "modulepreload"
      );
      const asAttr = (linkEl.getAttribute("as") || "").toLowerCase();
      if (isPreloadOrPrefetch && href && asAttr !== "font") {
        return genLinkReplaceSymbol(href, true);
      }

      return match;
    })
    .replace(STYLE_TAG_REGEX, (_match, openTag, code) => {
      const styleEl = parseTagElement(openTag, "</style>");
      if (styleEl?.hasAttribute("ignore")) {
        debugLog("内联 style 命中 ignore 属性，交给子应用自行处理");
        return genIgnoreAssetReplaceSymbol("style file");
      }

      const attrs = styleEl ? getElementAttrs(styleEl) : {};
      const media = styleEl?.getAttribute("media") ?? undefined;
      styles.push({ src: "", content: code, media, attrs });
      return getInlineStyleReplaceSymbol(styles.length - 1);
    })
    .replace(ALL_SCRIPT_REGEX, (match, scriptTag) => {
      const scriptEl = parseTagElement(scriptTag, "</script>");
      if (!scriptEl) return match;

      const scriptIgnore = scriptEl.hasAttribute("ignore");
      const rawScriptType = (scriptEl.getAttribute("type") || "").trim().toLowerCase();
      const isModuleScript = rawScriptType === "module";
      const isCrossOriginScript = scriptEl.hasAttribute("crossorigin");
      const rawCrossOrigin = (scriptEl.getAttribute("crossorigin") || "").trim().toLowerCase();
      const crossoriginType: "anonymous" | "use-credentials" | "" =
        rawCrossOrigin === "anonymous" || rawCrossOrigin === "use-credentials" ? rawCrossOrigin : "";
      const moduleScriptIgnore =
        (moduleSupport && scriptEl.hasAttribute("nomodule")) || (!moduleSupport && isModuleScript);
      // in order to keep the exec order of all javascripts

      if (!isValidJavaScriptType(rawScriptType)) {
        return match;
      }

      const rawScriptSrc = scriptEl.getAttribute("src");
      const attrs = getElementAttrs(scriptEl);

      // if it is a external script
      if (rawScriptSrc) {
        /*
         collect scripts and replace the ref
         */
        const matchedScriptEntry = scriptEl.hasAttribute("entry");
        let matchedScriptSrc = rawScriptSrc;

        if (entry && matchedScriptEntry) {
          throw new SyntaxError("You should not set multiply entry script!");
        } else {
          // append the domain while the script not have an protocol prefix
          if (!hasProtocol(matchedScriptSrc)) {
            matchedScriptSrc = getEntirePath(matchedScriptSrc, baseURI);
          }

          entry = entry || (matchedScriptEntry && matchedScriptSrc);
        }

        if (scriptIgnore) {
          return genIgnoreAssetReplaceSymbol(matchedScriptSrc || "js file");
        }

        if (moduleScriptIgnore) {
          return genModuleScriptReplaceSymbol(matchedScriptSrc || "js file", moduleSupport);
        }

        const isAsyncScript = scriptEl.hasAttribute("async");
        const isDeferScript = scriptEl.hasAttribute("defer");
        scripts.push(
          isAsyncScript || isDeferScript
            ? {
                async: isAsyncScript,
                defer: isDeferScript,
                src: matchedScriptSrc,
                module: isModuleScript,
                crossorigin: isCrossOriginScript,
                crossoriginType,
                attrs,
              }
            : {
                src: matchedScriptSrc,
                module: isModuleScript,
                crossorigin: isCrossOriginScript,
                crossoriginType,
                attrs,
              }
        );
        return genScriptReplaceSymbol(matchedScriptSrc, (isAsyncScript && "async") || (isDeferScript && "defer") || "");
      } else {
        if (scriptIgnore) {
          return genIgnoreAssetReplaceSymbol("js file");
        }

        if (moduleScriptIgnore) {
          return genModuleScriptReplaceSymbol("js file", moduleSupport);
        }

        // if it is an inline script
        const code = getInlineCode(match);

        // remove script blocks when all of these lines are comments.
        const isPureCommentBlock = code.split(/[\r\n]+/).every((line) => !line.trim() || line.trim().startsWith("//"));

        if (!isPureCommentBlock && code) {
          scripts.push({
            src: "",
            content: code,
            module: isModuleScript,
            crossorigin: isCrossOriginScript,
            crossoriginType,
            attrs,
          });
        }

        return inlineScriptReplaceSymbol;
      }
    });

  // 内联事件处理器的编译统一在运行时进行（见 iframe.ts compileInlineEvents / patchSetAttribute），
  // 那里能拿到 appId 且按实例编译，避免模板层正则脆弱与按 url 缓存导致的串实例问题。
  let tplResult = {
    template,
    scripts,
    styles,
    // set the last script as entry if have not set
    entry: entry || scripts[scripts.length - 1],
  };
  if (typeof postProcessTemplate === "function") {
    tplResult = postProcessTemplate(tplResult);
  }

  return tplResult;
}
