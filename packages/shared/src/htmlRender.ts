import {
  T3_CODE_DARK_THEME_COLORS,
  T3_CODE_LIGHT_THEME_COLORS,
  type ThemeAppearance,
  type ThemeColors,
} from "./themePalettes.ts";
import { GENERIC_MIME_TYPES } from "./image.ts";
import {
  HOST_CONTEXT_CHANGED_METHOD,
  OPEN_LINK_METHOD,
  SIZE_CHANGED_METHOD,
  SHORTCUTS_METHOD,
  KEY_DOWN_METHOD,
  OPEN_IMAGE_METHOD,
  SELECTION_METHOD,
  THEME_FRAGMENT_KEY,
  CONTAIN_SCROLL_FRAGMENT_KEY,
  INERT_LINKS_FRAGMENT_KEY,
  FILE_PREVIEW_SCROLL_METHOD,
  FILE_PREVIEW_RESTORE_SCROLL_METHOD,
  FILE_PREVIEW_SCROLL_RESTORED_METHOD,
} from "./htmlRender/protocol.ts";
import {
  base as baseCss,
  bootstrap,
  escape,
  nativeOpenImage,
  selection,
  filePreviewScroll,
} from "./htmlRender/assets.generated.ts";
import { graphemeCutIndex } from "./String.ts";

export const HTML_RENDER_TOOL_NAME = "html_render";
export const HTML_RENDER_MIN_HEIGHT = 80;
export const HTML_RENDER_MAX_HEIGHT = 2000;
// A client fits the frame to the live page up to this height. It only stops a
// page that grows with its frame, since vh units are rejected at publish.
export const HTML_RENDER_MAX_FIT_HEIGHT = 20_000;
export const HTML_RENDER_MAX_TITLE_LENGTH = 200;

export interface HtmlRenderReference {
  readonly attachmentId: string;
  readonly title: string;
  readonly height: number;
  readonly heights?: ReadonlyArray<readonly [width: number, height: number]>;
}

export const HTML_RENDER_MEASURE_WIDTHS = [320, 375, 430, 520, 640, 728, 860, 1000, 1144] as const;

export const HTML_RENDER_COLUMN_WIDTH = 728;

const MAX_MEASURED_HEIGHTS = 24;

function readMeasuredHeights(value: unknown) {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_MEASURED_HEIGHTS) {
    return undefined;
  }
  const heights = value.flatMap((entry) =>
    Array.isArray(entry) &&
    entry.length === 2 &&
    Number.isInteger(entry[0]) &&
    entry[0] >= 1 &&
    entry[0] <= 10_000 &&
    typeof entry[1] === "number" &&
    Number.isFinite(entry[1])
      ? [[entry[0] as number, clampHtmlRenderFitHeight(Math.round(entry[1]))] as const]
      : [],
  );
  return heights.length === value.length
    ? [...heights].sort((left, right) => left[0] - right[0])
    : undefined;
}

export function readHtmlRenderReference(value: unknown): HtmlRenderReference | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { attachmentId, title, height, heights } = value as Record<string, unknown>;
  if (
    typeof attachmentId !== "string" ||
    attachmentId.length === 0 ||
    attachmentId.length > 256 ||
    typeof title !== "string" ||
    typeof height !== "number" ||
    !Number.isFinite(height)
  ) {
    return undefined;
  }
  const measured = readMeasuredHeights(heights);
  return {
    attachmentId,
    title: title.trim().slice(0, HTML_RENDER_MAX_TITLE_LENGTH) || "HTML",
    height: clampHtmlRenderHeight(height),
    ...(measured === undefined ? {} : { heights: measured }),
  };
}

export function htmlRenderReferencesEqual(left: HtmlRenderReference, right: HtmlRenderReference) {
  return (
    left.attachmentId === right.attachmentId &&
    left.title === right.title &&
    left.height === right.height &&
    (left.heights ?? []).length === (right.heights ?? []).length &&
    (left.heights ?? []).every(
      ([width, height], index) =>
        right.heights?.[index]?.[0] === width && right.heights[index][1] === height,
    )
  );
}

// Use the taller neighboring measurement because breakpoints can select either height.
function measuredHeight(heights: NonNullable<HtmlRenderReference["heights"]>, width: number) {
  const above = heights.findIndex(([measuredWidth]) => measuredWidth >= width);
  if (above === -1) return heights[heights.length - 1]![1];
  const low = heights[above]![0] === width ? above : Math.max(0, above - 1);
  return Math.max(heights[low]![1], heights[above]![1]);
}

/** Mobile frames scroll internally and retain the smaller height limit. */
export function htmlRenderFrameHeight(reference: HtmlRenderReference, width: number) {
  const heights = reference.heights;
  if (heights === undefined || heights.length === 0) {
    return clampHtmlRenderHeight(reference.height);
  }
  const cap =
    measuredHeight(heights, HTML_RENDER_COLUMN_WIDTH) > reference.height
      ? reference.height
      : HTML_RENDER_MAX_HEIGHT;
  return clampHtmlRenderHeight(Math.min(cap, measuredHeight(heights, width)));
}

export const clampHtmlRenderFitHeight = (contentHeight: number) =>
  Math.min(HTML_RENDER_MAX_FIT_HEIGHT, Math.max(HTML_RENDER_MIN_HEIGHT, Math.ceil(contentHeight)));

/** A fitted frame starts at the closest sampled width until the page reports its actual size. */
export function htmlRenderFitHeight(
  reference: HtmlRenderReference,
  width: number,
  contentHeight?: number,
) {
  if (contentHeight !== undefined) return clampHtmlRenderFitHeight(contentHeight);
  const heights = reference.heights;
  if (!heights?.length || width < heights[0]![0] || width > heights[heights.length - 1]![0]) {
    return htmlRenderFrameHeight(reference, width);
  }
  const nearest = heights.reduce((best, sample) =>
    Math.abs(sample[0] - width) < Math.abs(best[0] - width) ? sample : best,
  );
  return clampHtmlRenderFitHeight(nearest[1]);
}

export function htmlRenderFileName(title: string) {
  const name = title
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
    .replace(/\p{Surrogate}$/u, "")
    .trim();
  return `${name || "Page"}.html`;
}

export function clampHtmlRenderHeight(height: number): number {
  return Math.min(HTML_RENDER_MAX_HEIGHT, Math.max(HTML_RENDER_MIN_HEIGHT, Math.round(height)));
}

export interface HtmlRenderFonts {
  readonly sans: string;
  readonly mono: string;
}

export const HTML_RENDER_DEFAULT_FONTS: HtmlRenderFonts = {
  sans: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
  // Concrete names only: some engines alias `ui-monospace` to the proportional UI font.
  mono: '"SF Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace',
};

/** Arial-metric substitutes keep measured wrapping close to client system fonts. */
export const HTML_RENDER_MEASURE_FONTS: HtmlRenderFonts = {
  sans: '"Liberation Sans", Arimo, Arial, Helvetica, sans-serif',
  mono: '"Liberation Mono", Cousine, Menlo, Consolas, monospace',
};

export interface HtmlRenderTheme {
  readonly appearance: ThemeAppearance;
  readonly variables: Readonly<Record<string, string>>;
}

const FIXED_COLORS = {
  light: {
    success: "#10b981",
    successForeground: "#047857",
    info: "#3b82f6",
    infoForeground: "#1d4ed8",
    chart: ["#0d9488", "#d97706", "#9333ea", "#e11d48", "#65a30d"],
  },
  dark: {
    success: "#10b981",
    successForeground: "#34d399",
    info: "#3b82f6",
    infoForeground: "#60a5fa",
    chart: ["#2dd4bf", "#fbbf24", "#c084fc", "#fb7185", "#a3e635"],
  },
} as const;

type Rgb = readonly [number, number, number];

function parseHexColor(color: string): Rgb | undefined {
  if (!/^#[0-9a-f]{6}$/iu.test(color)) return undefined;
  const channel = (offset: number) => Number.parseInt(color.slice(offset, offset + 2), 16);
  return [channel(1), channel(3), channel(5)];
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((value) => {
    const scaled = value / 255;
    return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const [first, second] = [luminance(a), luminance(b)];
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

/** Moves `color` toward white or black until lines drawn with it reach WCAG's 3:1 on `background`. */
function graphicColorOn(color: string, background: string): string {
  const ink = parseHexColor(color);
  const paper = parseHexColor(background);
  if (ink === undefined || paper === undefined || contrastRatio(ink, paper) >= 3) return color;
  const target = contrastRatio([255, 255, 255], paper) >= contrastRatio([0, 0, 0], paper) ? 255 : 0;
  let mixed = ink;
  for (let step = 1; step <= 20 && contrastRatio(mixed, paper) < 3; step += 1) {
    const toward = (value: number) => Math.round(value + ((target - value) * step) / 20);
    mixed = [toward(ink[0]), toward(ink[1]), toward(ink[2])];
  }
  return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

/** Uses app tokens, except --accent is the brand color rather than a neutral hover surface. */
export function htmlRenderTheme(
  colors: ThemeColors,
  appearance: ThemeAppearance,
  fonts: HtmlRenderFonts = HTML_RENDER_DEFAULT_FONTS,
): HtmlRenderTheme {
  const fixed = FIXED_COLORS[appearance];
  const accent = graphicColorOn(colors.accent, colors.canvas);
  return {
    appearance,
    variables: {
      "--background": colors.canvas,
      "--foreground": colors.text,
      "--muted": colors.muted,
      "--muted-foreground": colors.mutedForeground,
      "--card": colors.surface,
      "--card-foreground": colors.text,
      "--popover": colors.surfaceOverlay,
      "--popover-foreground": colors.text,
      "--secondary": colors.secondary,
      "--secondary-foreground": colors.secondaryForeground,
      "--border": colors.border,
      "--input": colors.input,
      "--ring": colors.focus,
      "--primary": colors.messageAction,
      "--primary-foreground": colors.messageActionForeground,
      "--accent": accent,
      "--accent-foreground": colors.accentForeground,
      "--accent-surface": colors.accentSurface,
      "--accent-surface-foreground": colors.accentSurfaceForeground,
      "--destructive": colors.error,
      "--destructive-foreground": colors.errorForeground,
      "--destructive-surface": colors.errorSurface,
      "--warning": colors.warning,
      "--warning-foreground": colors.warningForeground,
      "--warning-surface": colors.warningSurface,
      "--success": fixed.success,
      "--success-foreground": fixed.successForeground,
      "--info": fixed.info,
      "--info-foreground": fixed.infoForeground,
      "--code-background": colors.codeBackground,
      "--code-foreground": colors.codeForeground,
      "--chart-1": accent,
      ...Object.fromEntries(fixed.chart.map((color, index) => [`--chart-${index + 2}`, color])),
      "--radius": "0.625rem",
      "--font-sans": fonts.sans,
      "--font-mono": fonts.mono,
    },
  };
}

export const HTML_RENDER_THEME_GUIDE = [
  "Use theme CSS variables on :root, not fixed colors:",
  "--background, --foreground, --muted, --card, --popover, --secondary, --border, --ring, --primary, --accent, --destructive, --warning, --success, --info, --code-background",
  "(most have a matching -foreground; accent, destructive, and warning also have -surface),",
  "--chart-1 to --chart-6, --radius, --font-sans, --font-mono.",
  "The base sheet sets background, text, and font.",
].join(" ");

export const HTML_RENDER_LAYOUT_GUIDE = [
  `Frame width is reply width (${HTML_RENDER_COLUMN_WIDTH}px desktop, ~360px phones), on the thread background.`,
  "Leave html, body, and the outer element with no background color, no outer card, border, banner title, or side padding. This wins over any rule that sets a page background.",
  "T3 adds an overridable 8px html gutter for selection rings and shadows. Use fluid widths; wrap wide tables in overflow-x:auto divs.",
  "A box that needs its own background gets 16px padding and var(--radius) corners. Give charts fixed pixel heights.",
  "Let content set height; vh or height:100% on html/body is rejected or loops.",
  "T3 keeps typed form values and scroll positions between visits; for other page state call t3.saveState(object) and restore it in t3.onRestore(function (object) {...}).",
].join(" ");

const STATE_CHANGED_METHOD = "t3/notifications/state-changed";
const STATE_RESTORE_METHOD = "t3/notifications/state-restore";

export const HTML_RENDER_FULLSCREEN_PARAM = "t3-fullscreen";

// Served with the fullscreen document so previously published pages get the bridge too.
export const HTML_RENDER_ESCAPE_SCRIPT = `<script>${escape}</script>`;

export function readHtmlRenderContentSize(data: unknown) {
  if (typeof data !== "object" || data === null) return undefined;
  const { jsonrpc, method, params } = data as Record<string, unknown>;
  if (jsonrpc !== "2.0" || method !== SIZE_CHANGED_METHOD) return undefined;
  if (typeof params !== "object" || params === null) return undefined;
  const { height, width } = params as Record<string, unknown>;
  if (typeof height !== "number" || !Number.isFinite(height) || height <= 0) return undefined;
  return {
    height,
    width:
      typeof width === "number" && Number.isSafeInteger(width) && width > 0 ? width : undefined,
  };
}

export function readHtmlRenderContentHeight(data: unknown) {
  return readHtmlRenderContentSize(data)?.height;
}

const GROWTH_PAUSE_MS = 300;

/**
 * Holds the frame of a page that chases its height: for good once it keeps changing direction, or
 * until it shrinks or changes width once it keeps growing. A chasing page is quiet while the frame
 * pauses and grows right after; the second pause is longer, so steady growth cannot match both.
 */
export function htmlRenderHeightFollower() {
  let previous: number | undefined;
  let previousWidth: number | undefined;
  let direction = 0;
  let flips: number[] = [];
  let flipHeld = false;
  let grows: number[] = [];
  let chases = 0;
  let resumedAt = -Infinity;
  let pause: ReturnType<typeof setTimeout> | undefined;
  return (reported: number, width: number, apply: (height: number) => void) => {
    const now = performance.now();
    const paused = pause !== undefined;
    clearTimeout(pause);
    pause = undefined;
    if (flipHeld) return apply(previous!);
    // Changes count as the frame shows them, so a page past the fit cap is never held.
    const height = clampHtmlRenderFitHeight(reported);
    const shown = previous ?? height;
    const next = Math.sign(height - shown);
    const resized = width !== previousWidth;
    previousWidth = width;
    if (next !== 0 && next === -direction) {
      flips = [...flips.filter((at) => now - at < 1000), now];
      flipHeld = flips.length >= 4;
    }
    if (next !== 0) direction = next;
    if (flipHeld) {
      previous = Math.max(height, shown);
      return apply(previous);
    }
    if (resized || next < 0 || paused) {
      grows = [];
      chases = 0;
    } else if (next > 0) {
      if (chases === 2) return apply(shown);
      grows = [...grows.filter((at) => now - at < 2000), now];
      chases = now - resumedAt <= GROWTH_PAUSE_MS ? chases + 1 : 0;
      if (chases > 0 || grows.length >= 8) {
        if (chases < 2) {
          // oxlint-disable-next-line effecttsgo/global-timers -- runs in the browser, outside Effect
          pause = setTimeout(
            () => {
              pause = undefined;
              grows = [];
              resumedAt = performance.now();
              previous = height;
              apply(height);
            },
            GROWTH_PAUSE_MS * (chases + 1),
          );
        }
        return apply(shown);
      }
    }
    previous = height;
    apply(height);
  };
}

export function readHtmlRenderLinkRequest(data: unknown):
  | {
      readonly id: string | number;
      readonly url: string;
      readonly metaKey: boolean;
      readonly ctrlKey: boolean;
    }
  | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { jsonrpc, id, method, params } = data as Record<string, unknown>;
  if (jsonrpc !== "2.0" || method !== OPEN_LINK_METHOD) return undefined;
  if (typeof id !== "string" && typeof id !== "number") return undefined;
  if (typeof params !== "object" || params === null) return undefined;
  const { url, metaKey, ctrlKey } = params as Record<string, unknown>;
  return typeof url === "string" && /^https?:\/\//i.test(url)
    ? { id, url, metaKey: metaKey === true, ctrlKey: ctrlKey === true }
    : undefined;
}

interface HtmlRenderImage {
  readonly src: string;
  readonly name: string;
}

function isHtmlRenderImageSource(src: string): boolean {
  if (/^https?:\/\//i.test(src)) return true;
  if (!/^data:/i.test(src)) return false;
  const end = src.search(/[;,]/);
  if (end < 0) return false;
  // Browsers sniff the bytes of untyped or generic data URLs, so the page renders them.
  const mimeType = src.slice(5, end).trim().toLowerCase();
  return mimeType.startsWith("image/") || mimeType === "" || GENERIC_MIME_TYPES.has(mimeType);
}

function readHtmlRenderImage(src: unknown, name: unknown): HtmlRenderImage | undefined {
  if (typeof src !== "string" || !isHtmlRenderImageSource(src)) return undefined;
  const trimmed = typeof name === "string" ? name.trim() : "";
  // The page sends any alt text; never end the label inside a grapheme cluster.
  const characters = Array.from(trimmed);
  let end = 0;
  for (let units = 0; end < characters.length; end++) {
    units += characters[end]!.length;
    if (units > HTML_RENDER_MAX_TITLE_LENGTH) break;
  }
  const label = characters.slice(0, graphemeCutIndex(characters, end)).join("");
  return { src, name: label || "Image" };
}

/**
 * Published local images arrive as `data:image/` URLs. `images` and `index` carry the
 * page's other images; a page bootstrapped by an older server sends only `src` and `name`.
 */
export function readHtmlRenderImageRequest(
  data: unknown,
): { readonly images: ReadonlyArray<HtmlRenderImage>; readonly index: number } | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { jsonrpc, method, params } = data as Record<string, unknown>;
  if (jsonrpc !== "2.0" || method !== OPEN_IMAGE_METHOD) return undefined;
  if (typeof params !== "object" || params === null) return undefined;
  const { src, name, images, index } = params as Record<string, unknown>;
  const clicked = readHtmlRenderImage(src, name);
  if (clicked === undefined) return undefined;
  const gallery: HtmlRenderImage[] = [];
  let at = -1;
  if (Array.isArray(images)) {
    images.forEach((entry: unknown, position) => {
      if (typeof entry !== "object" || entry === null) return;
      const image = readHtmlRenderImage(
        (entry as Record<string, unknown>).src,
        (entry as Record<string, unknown>).name,
      );
      if (image === undefined) return;
      if (position === index) at = gallery.length;
      gallery.push(image);
    });
  }
  return at >= 0 && gallery[at]?.src === clicked.src
    ? { images: gallery, index: at }
    : { images: [clicked], index: 0 };
}

export function readHtmlRenderKeyDown(data: unknown):
  | {
      readonly key: string;
      readonly code: string;
      readonly metaKey: boolean;
      readonly ctrlKey: boolean;
      readonly shiftKey: boolean;
      readonly altKey: boolean;
      readonly repeat: boolean;
    }
  | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { jsonrpc, method, params } = data as Record<string, unknown>;
  if (jsonrpc !== "2.0" || method !== KEY_DOWN_METHOD) return undefined;
  if (typeof params !== "object" || params === null) return undefined;
  const { key, code, metaKey, ctrlKey, shiftKey, altKey, repeat } = params as Record<
    string,
    unknown
  >;
  if (typeof key !== "string" || typeof code !== "string") return undefined;
  return {
    key,
    code,
    metaKey: metaKey === true,
    ctrlKey: ctrlKey === true,
    shiftKey: shiftKey === true,
    altKey: altKey === true,
    repeat: repeat === true,
  };
}

export interface HtmlRenderShortcut {
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
}

export function htmlRenderShortcutsMessage(
  shortcuts: ReadonlyArray<HtmlRenderShortcut>,
  blocked: ReadonlyArray<HtmlRenderShortcut>,
) {
  return { jsonrpc: "2.0", method: SHORTCUTS_METHOD, params: { shortcuts, blocked } } as const;
}

/** What the page keeps between visits: changed fields, scroll positions, and page-owned data. */
export interface HtmlRenderPageState {
  readonly f: Readonly<Record<string, unknown>>;
  readonly s: Readonly<Record<string, unknown>>;
  readonly c?: unknown;
  /** Content hash of the file the state was saved against, for workspace files that can change. */
  readonly h?: string;
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function readHtmlRenderPageState(data: unknown): HtmlRenderPageState | undefined {
  if (!isPlainRecord(data)) return undefined;
  const { jsonrpc, method, params } = data;
  if (jsonrpc !== "2.0" || method !== STATE_CHANGED_METHOD || !isPlainRecord(params)) {
    return undefined;
  }
  const { v, state } = params;
  if (v !== 1 || !isPlainRecord(state)) return undefined;
  const { f, s, c, h } = state;
  if (!isPlainRecord(f) || !isPlainRecord(s)) return undefined;
  return {
    f,
    s,
    ...(c === undefined ? {} : { c }),
    ...(typeof h === "string" ? { h } : {}),
  };
}

export function htmlRenderPageStateRestoreMessage(state: HtmlRenderPageState) {
  return { jsonrpc: "2.0", method: STATE_RESTORE_METHOD, params: { v: 1, state } } as const;
}

export function htmlRenderResult(id: string | number) {
  return { jsonrpc: "2.0", id, result: {} } as const;
}

export function htmlRenderThemeFragment(theme: HtmlRenderTheme): string {
  return `#${THEME_FRAGMENT_KEY}=${encodeURIComponent(JSON.stringify(theme))}`;
}

/** Appended after the theme fragment for a frame whose page must not scroll the host. */
export const HTML_RENDER_CONTAIN_SCROLL_FRAGMENT = `&${CONTAIN_SCROLL_FRAGMENT_KEY}`;

/** For a frame whose sandbox cannot open links such as `mailto:`; clicking one does nothing. */
export const HTML_RENDER_INERT_LINKS_FRAGMENT = `&${INERT_LINKS_FRAGMENT_KEY}`;

export function htmlRenderThemeMessage(theme: HtmlRenderTheme) {
  return {
    jsonrpc: "2.0",
    method: HOST_CONTEXT_CHANGED_METHOD,
    params: { theme: theme.appearance, styles: { variables: theme.variables } },
  } as const;
}

function rootRule(theme: HtmlRenderTheme): string {
  const declarations = Object.entries(theme.variables)
    .map(([name, value]) => `${name}:${value};`)
    .join("");
  return `:root{color-scheme:${theme.appearance};${declarations}}`;
}

/**
 * A native WebView loads the render as its top page, where the bootstrap's frame bridge stays off.
 * Inject this there and read its messages with `readHtmlRenderImageRequest`.
 */
export const HTML_RENDER_NATIVE_OPEN_IMAGE_SCRIPT = `${nativeOpenImage}true;`;

// The tag patterns below stop at the next `<` outside a quoted value, so matching stays linear in
// the length of the document.
function hasViewportMeta(markup: string): boolean {
  for (const [, attrs = ""] of markup.matchAll(/<meta(?=[\s/])((?:[^"'<>]|"[^"]*"|'[^']*')*)>/gi)) {
    for (const [, attrName, doubleQuoted, singleQuoted, unquoted] of attrs.matchAll(
      /([^\s"'/<=>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,
    )) {
      if (attrName?.toLowerCase() === "name") {
        const value = doubleQuoted ?? singleQuoted ?? unquoted;
        if (value?.toLowerCase() === "viewport") return true;
        break;
      }
    }
  }
  return false;
}

// Page-side state: record what the reader changed and re-apply it when the host sends it back.
// Fields are keyed by id, then name, then DOM path; secrets and <meta name="t3-state" content="off"> are skipped.
const stateScript = (
  fileHash?: string,
) => `(function(FH){if(window.parent===window)return;var M=${JSON.stringify(STATE_CHANGED_METHOD)},R=${JSON.stringify(STATE_RESTORE_METHOD)},FIELD=/^(INPUT|TEXTAREA|SELECT)$/,tm,last='{"f":{},"s":{}}',dirty=false,apply_=false,quiet=true,got=false,sc={},cu,cb=[],ed=[],rs,dn={};
function off(){var m=document.querySelector('meta[name="t3-state"]');return!!m&&/^off$/i.test(m.getAttribute("content")||"");}
function skip(e){var t=e.type||"";return t==="password"||t==="file"||t==="hidden"||(e.getAttribute("autocomplete")||"").toLowerCase().split(" ").some(function(x){return x==="off"||x==="one-time-code"||x.indexOf("cc-")===0;});}
function key(e){var p=[],n,t=e.type;if(e.id)return"#"+e.id;n=e.getAttribute("name");if(n&&FIELD.test(e.tagName)&&(t==="radio"||t==="checkbox"||document.getElementsByName(n).length===1))return"n"+JSON.stringify([n,t==="radio"||t==="checkbox"?e.value:null]);for(;e&&e!==document.body&&e!==document.documentElement&&e.parentElement;e=e.parentElement)p.unshift(e.localName+":"+Array.prototype.indexOf.call(e.parentElement.children,e));return"p"+p.join(">");}
function find(k){var h=k.charAt(0),e,l,i,a,s;try{if(h==="#")return document.getElementById(k.slice(1));if(h==="n"){a=JSON.parse(k.slice(1));l=document.getElementsByName(a[0]);for(i=0;i<l.length;i++)if(FIELD.test(l[i].tagName)&&(a[1]===null||l[i].value===a[1]))return l[i];return null;}if(h==="p"){e=document.body;s=k.slice(1).split(">");for(i=0;e&&i<s.length;i++){a=s[i].split(":");e=e.children[+a[1]];if(!e||e.localName!==a[0])return null;}return e;}}catch(x){}return null;}
function snap(){var f={},l=document.querySelectorAll("input,textarea,select"),c=0,i,e,v,d,j;for(i=0;i<l.length&&c<500;i++){e=l[i];if(skip(e))continue;if(e.type==="checkbox"||e.type==="radio"){if(e.checked!==e.defaultChecked){f[key(e)]=e.checked;c++;}}else if(e.localName==="select"){d=-1;for(j=0;j<e.options.length;j++)if(e.options[j].defaultSelected&&d<0)d=j;if(!e.multiple&&d<0)d=0;if(e.multiple?Array.prototype.some.call(e.options,function(o){return o.selected!==o.defaultSelected;}):e.selectedIndex!==d){f[key(e)]=Array.prototype.filter.call(e.options,function(o){return o.selected;}).map(function(o){return o.value;});c++;}}else if(e.value!==e.defaultValue){f[key(e)]=e.value;c++;}}for(i=0;i<ed.length&&c<500;i++)if(ed[i].isConnected&&ed[i].isContentEditable){f[key(ed[i])]=ed[i].innerHTML;c++;}return{f:f,s:sc,c:cu};}
function send(){var st,j;clearTimeout(tm);if(off())return;try{st=snap();j=JSON.stringify(st);}catch(x){return;}if(j===last)return;last=j;if(FH!==undefined)st.h=FH;window.parent.postMessage({jsonrpc:"2.0",method:M,params:{v:1,state:st}},"*");}
function sched(){clearTimeout(tm);tm=setTimeout(send,300);}
function fire(e,n){e.dispatchEvent(new Event("input",{bubbles:true}));if(n)e.dispatchEvent(new Event("change",{bubbles:true}));}
function put(e,v){if(FIELD.test(e.tagName)){if(skip(e))return;if(e.type==="checkbox"||e.type==="radio"){if(typeof v!=="boolean")return;e.checked=v;}else if(e.localName==="select"){if(!Array.isArray(v)||!Array.prototype.some.call(e.options,function(o){return v.indexOf(o.value)>-1;}))return;Array.prototype.forEach.call(e.options,function(o){o.selected=v.indexOf(o.value)>-1;});}else if(typeof v==="string"&&e.value!==v)e.value=v;else return;}else if(e.isContentEditable&&typeof v==="string"&&e.innerHTML!==v)e.innerHTML=v;else return;fire(e,true);}
function restore(){var k,e,x,y;if(!rs)return;apply_=true;try{for(k in rs.f)if(Object.prototype.hasOwnProperty.call(rs.f,k)&&!dn["f"+k]&&(e=find(k))){dn["f"+k]=1;try{put(e,rs.f[k]);}catch(z){}}for(k in rs.s)if(Object.prototype.hasOwnProperty.call(rs.s,k)&&Array.isArray(rs.s[k])&&!dn["s"+k]){x=+rs.s[k][0]||0;y=+rs.s[k][1]||0;if(k==="@"){window.scrollTo(x,y);if(Math.abs(window.scrollX-x)<=1&&Math.abs(window.scrollY-y)<=1)dn["s@"]=1;}else if((e=find(k))){e.scrollLeft=x;e.scrollTop=y;if(Math.abs(e.scrollLeft-x)<=1&&Math.abs(e.scrollTop-y)<=1)dn["s"+k]=1;}}}finally{apply_=false;}}
function call(f){try{f(cu);}catch(x){}}
function ids(o){var r={},k;for(k in o)if(Object.prototype.hasOwnProperty.call(o,k)&&(k.charAt(0)==="#"||k.charAt(0)==="n"))r[k]=o[k];return r;}
document.addEventListener("input",function(e){var t=e.target,r;if(apply_)return;if(e.isTrusted)dirty=true;if(t&&t.isContentEditable&&!FIELD.test(t.tagName)){for(r=t;r.parentElement&&r.parentElement.isContentEditable;)r=r.parentElement;if(ed.indexOf(r)<0)ed.push(r);}sched();},true);
document.addEventListener("change",function(){if(!apply_)sched();},true);
document.addEventListener("scroll",function(e){var t=e.target,k,x,y;if(quiet||apply_)return;if(t===document){k="@";x=window.scrollX;y=window.scrollY;}else if(t&&t.nodeType===1){k=key(t);x=t.scrollLeft;y=t.scrollTop;}else return;if(x||y)sc[k]=[Math.round(x),Math.round(y)];else delete sc[k];sched();},true);
window.addEventListener("pagehide",send);
document.addEventListener("visibilitychange",function(){if(document.visibilityState==="hidden")send();});
window.addEventListener("message",function(e){var d=e.data,p=d&&d.params,s=p&&p.state;if(e.source!==window.parent||!d||d.jsonrpc!=="2.0"||d.method!==R||!p||p.v!==1||!s||typeof s!=="object"||!s.f||typeof s.f!=="object"||!s.s||typeof s.s!=="object"||off())return;if(FH!==undefined&&typeof s.h==="string"&&s.h!==FH)s={f:ids(s.f),s:ids(s.s),c:s.c};rs=s;sc=JSON.parse(JSON.stringify(s.s));if(s.c!==undefined)cu=s.c;got=true;quiet=true;dirty=false;dn={};restore();setTimeout(function(){if(!dirty)restore();quiet=false;},350);if(cu!==undefined)cb.slice().forEach(call);});
var t3=window.t3=window.t3||{};t3.saveState=function(o){cu=o;sched();};t3.onRestore=function(f){if(typeof f!=="function")return;cb.push(f);if(got&&cu!==undefined)call(f);};quiet=false;})(${JSON.stringify(fileHash)});`;

function bootstrapMarkup(markup: string): string {
  const dark = htmlRenderTheme(T3_CODE_DARK_THEME_COLORS, "dark");
  const light = htmlRenderTheme(T3_CODE_LIGHT_THEME_COLORS, "light");
  const defaultCss = `${rootRule(dark)}@media (prefers-color-scheme: light){${rootRule(light)}}`;
  return [
    /<meta\s[^<>]*charset/i.test(markup.slice(0, 4096)) ? "" : '<meta charset="utf-8">',
    hasViewportMeta(markup)
      ? ""
      : '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<style id="t3-theme">${defaultCss}</style>`,
    `<style>${baseCss}</style>`,
    `<script>${bootstrap}${stateScript()}</script>`,
  ].join("");
}

// Blank inert content without shifting offsets so it cannot receive the bootstrap.
const blankNonMarkup = (html: string) => {
  const scan = html.replace(
    /<!--(?:-?>|[\s\S]*?(?:--!?>|$))|<(script|style|textarea|title|xmp|iframe|noembed|noframes|noscript)\b[\s\S]*?(?:<\/\1\s*>|$)|<plaintext\b[\s\S]*$/gi,
    (match) => " ".repeat(match.length),
  );
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  let at = 0;
  for (const match of scan.matchAll(/<(\/?)template(?:\s(?:[^"'<>]|"[^"]*"|'[^']*')*)?\/?>/gi)) {
    if (!match[1]) {
      if (depth++ === 0) start = match.index;
    } else if (depth > 0 && --depth === 0) {
      const end = match.index + match[0].length;
      parts.push(scan.slice(at, start), " ".repeat(end - start));
      at = end;
    }
  }
  if (depth > 0) {
    parts.push(scan.slice(at, start), " ".repeat(scan.length - start));
    at = scan.length;
  }
  parts.push(scan.slice(at));
  return parts.join("");
};

export function injectHtmlRenderBootstrap(html: string): string {
  const scan = blankNonMarkup(html);
  const markup = bootstrapMarkup(scan);
  const headOpen = /<head(?:\s(?:[^"'<>]|"[^"]*"|'[^']*')*)?>/i.exec(scan);
  if (headOpen) {
    const at = headOpen.index + headOpen[0].length;
    return html.slice(0, at) + markup + html.slice(at);
  }
  const htmlOpen = /<html(?:\s(?:[^"'<>]|"[^"]*"|'[^']*')*)?>/i.exec(scan);
  if (htmlOpen) {
    const at = htmlOpen.index + htmlOpen[0].length;
    return `${html.slice(0, at)}<head>${markup}</head>${html.slice(at)}`;
  }
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  if (doctype) {
    const at = doctype[0].length;
    return `${html.slice(0, at)}<head>${markup}</head>${html.slice(at)}`;
  }
  return `<!doctype html><head>${markup}</head>${html}`;
}

const HTML_PAGE_STATE_QUERY = "t3-page-state";

/** Asks the asset route for the page-state script; only the files panel frame sets it. */
export const withHtmlPageStateQuery = (src: string) =>
  `${src}${src.includes("?") ? "&" : "?"}${HTML_PAGE_STATE_QUERY}=1`;

export const wantsHtmlPageState = (url: URL) => url.searchParams.get(HTML_PAGE_STATE_QUERY) === "1";

/**
 * Adds only the page-state script to a workspace file, leaving its own look alone. The hash
 * names this version of the file: when it differs from the saved one, only fields found by
 * id or name come back, since a position may point at something else now.
 */
export function injectHtmlPageState(html: string, fileHash: string): string {
  const scan = blankNonMarkup(html);
  const markup = `<script>${stateScript(fileHash)}</script>`;
  const anchor =
    /<head(?:\s(?:[^"'>]|"[^"]*"|'[^']*')*)?>/i.exec(scan) ??
    /<html(?:\s(?:[^"'>]|"[^"]*"|'[^']*')*)?>/i.exec(scan) ??
    /^\s*<!doctype[^>]*>/i.exec(scan);
  const at = anchor === null ? 0 : anchor.index + anchor[0].length;
  return html.slice(0, at) + markup + html.slice(at);
}

export interface FilePreviewScroll {
  readonly x: number;
  readonly y: number;
}

/**
 * Appended after a served workspace page so it lands at the end of the body without changing
 * the doctype. A preview frame is an opaque origin, so only the page can report and restore its
 * scroll position across the reload that follows each workspace change.
 */
export const FILE_PREVIEW_SCROLL_SCRIPT = `<script>${filePreviewScroll}</script>`;

export function readFilePreviewScroll(data: unknown): FilePreviewScroll | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { jsonrpc, method, params } = data as Record<string, unknown>;
  if (jsonrpc !== "2.0" || method !== FILE_PREVIEW_SCROLL_METHOD) return undefined;
  if (typeof params !== "object" || params === null) return undefined;
  const { x, y } = params as Record<string, unknown>;
  return typeof x === "number" && Number.isFinite(x) && typeof y === "number" && Number.isFinite(y)
    ? { x, y }
    : undefined;
}

export function isFilePreviewScrollRestored(data: unknown): boolean {
  return (
    typeof data === "object" &&
    data !== null &&
    (data as Record<string, unknown>).jsonrpc === "2.0" &&
    (data as Record<string, unknown>).method === FILE_PREVIEW_SCROLL_RESTORED_METHOD
  );
}

export function filePreviewRestoreScrollMessage(scroll: FilePreviewScroll) {
  return {
    jsonrpc: "2.0",
    method: FILE_PREVIEW_RESTORE_SCROLL_METHOD,
    params: { x: scroll.x, y: scroll.y },
  } as const;
}

export const HTML_RENDER_SELECTION_PARAM = "t3-selection";
export const HTML_RENDER_SELECTION_SCRIPT = `<script>${selection}</script>`;
export const HTML_RENDER_NATIVE_SELECTION_SCRIPT = `${selection}true;`;

export function readHtmlRenderSelection(data: unknown) {
  if (typeof data !== "object" || data === null) return undefined;
  const { jsonrpc, method, params } = data as Record<string, unknown>;
  if (jsonrpc !== "2.0" || method !== SELECTION_METHOD) return undefined;
  if (typeof params !== "object" || params === null) return undefined;
  const { text, left, top, bottom } = params as Record<string, unknown>;
  if (
    typeof text !== "string" ||
    text.length > 8001 ||
    typeof left !== "number" ||
    !Number.isFinite(left) ||
    typeof top !== "number" ||
    !Number.isFinite(top) ||
    typeof bottom !== "number" ||
    !Number.isFinite(bottom)
  )
    return undefined;
  return text.trim() ? { text, left, top, bottom } : null;
}

/** Whether a selection message was sent because the page scrolled, not because it lost focus. */
export function isHtmlRenderSelectionScrolled(data: unknown): boolean {
  return (
    readHtmlRenderSelection(data) === null &&
    (data as { params: Record<string, unknown> }).params.scrolled === true
  );
}
