// The texts of a component: found in its page with their place and look, and left out of the picture, so they
// become text items the visitor can edit. Both functions run in the page: they use nothing from this module.
export interface ComponentText {
  text: string;
  x: number; // centre, in component px
  y: number;
  width: number;
  angle: number;
  opacity: number;
  props: Record<string, unknown>; // a text item's props
}

// Runs before the agent's script: remembers what it writes on a canvas of the page, and does not paint it when `hide`.
export function recordCanvasTexts(hide: boolean): void {
  interface Drawn { canvas: HTMLCanvasElement; text: string; key: string; filled: boolean; x: number; y: number; width: number; size: number; angle: number; font: string; color: string }
  const drawn: Drawn[] = [];
  (window as unknown as { blumCanvasTexts: Drawn[] }).blumCanvasTexts = drawn;
  const proto = CanvasRenderingContext2D.prototype;
  for (const name of ["fillText", "strokeText"] as const) {
    const paint = proto[name];
    proto[name] = function (this: CanvasRenderingContext2D, value: string, x: number, y: number, max?: number) {
      const text = String(value);
      // An offscreen canvas has no place on the page yet: its text stays in the picture.
      if (!this.canvas.isConnected || !/[\p{L}\p{N}]/u.test(text)) return max === undefined ? paint.call(this, text, x, y) : paint.call(this, text, x, y, max);
      const m = this.getTransform();
      const scale = Math.hypot(m.a, m.b);
      const size = this.measureText(text);
      const at = m.transformPoint({ x: x + (size.actualBoundingBoxRight - size.actualBoundingBoxLeft) / 2, y: y + (size.actualBoundingBoxDescent - size.actualBoundingBoxAscent) / 2 });
      const filled = name === "fillText";
      const ink = filled ? this.fillStyle : this.strokeStyle;
      const anchor = m.transformPoint({ x, y });
      const key = `${text} ${Math.round(anchor.x)} ${Math.round(anchor.y)}`;
      const entry = {
        canvas: this.canvas, text, key, filled, x: at.x, y: at.y, font: this.font, angle: (Math.atan2(m.b, m.a) * 180) / Math.PI,
        width: (size.actualBoundingBoxLeft + size.actualBoundingBoxRight) * scale, size: parseFloat(/([\d.]+)px/.exec(this.font)?.[1] ?? "16") * scale,
        color: typeof ink === "string" ? ink : "#111111",
      };
      // Drawn again at the same place (a font that loaded, an outline over its fill): one text.
      const same = drawn.findIndex((d) => d.canvas === entry.canvas && d.key === key);
      if (same === -1) drawn.push(entry);
      else if (filled || !drawn[same].filled) drawn[same] = entry;
      if (!hide) return max === undefined ? paint.call(this, text, x, y) : paint.call(this, text, x, y, max);
    };
  }
  const clear = proto.clearRect;
  proto.clearRect = function (this: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
    if (x <= 0 && y <= 0 && w >= this.canvas.width && h >= this.canvas.height) {
      for (let i = drawn.length - 1; i >= 0; i--) if (drawn[i].canvas === this.canvas) drawn.splice(i, 1);
    }
    clear.call(this, x, y, w, h);
  };
}

// Runs once the component is drawn. Letters along a curve (a stamp, a seal) are a drawing: they stay in the picture.
export function readTexts(hide: boolean): ComponentText[] {
  interface Word { text: string; glued: boolean; rect: DOMRect; el: Element }
  interface Line { text: string; main: Element; longest: number; left: number; right: number; top: number; bottom: number }
  interface Group { el: Element; words: Word[]; main: Element; longest: number; els: Set<Element>; open: boolean }
  const readable = (s: string): boolean => /[\p{L}\p{N}]/u.test(s);
  const inFrame = (r: { left: number; top: number; right: number; bottom: number }): boolean => r.right > r.left && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
  const up = function* (el: Element): Generator<Element> {
    for (let e: Element | null = el; e; e = e.parentElement) yield e;
  };
  const catalogue = new Map(Array.from(document.fonts, (f) => f.family.replace(/["']/g, "")).map((name) => [name.toLowerCase(), name]));
  const fontOf = (list: string): string => {
    for (const name of list.split(",")) {
      const known = catalogue.get(name.trim().replace(/["']/g, "").toLowerCase());
      if (known) return known;
    }
    return /mono|courier/i.test(list) ? "JetBrains Mono" : /(^|[^-])serif|georgia|times/i.test(list) ? "Playfair Display" : "Inter";
  };
  const pixel = document.createElement("canvas").getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
  const rgba = (color: string): number[] => {
    pixel.clearRect(0, 0, 1, 1);
    pixel.fillStyle = "#111111";
    pixel.fillStyle = color;
    pixel.fillRect(0, 0, 1, 1);
    return Array.from(pixel.getImageData(0, 0, 1, 1).data);
  };
  const colorOf = (color: string): string => {
    const [r, g, b, a] = rgba(color);
    return a === 255 ? `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}` : `rgba(${r},${g},${b},${Math.round((a / 255) * 100) / 100})`;
  };
  const round = (n: number): number => Math.round(n * 10) / 10;

  // A text written by CSS (::before, ::after) becomes a real element with the same look, read like the others.
  for (const el of Array.from(document.body.querySelectorAll("*"))) {
    for (const pseudo of ["::before", "::after"]) {
      const style = getComputedStyle(el, pseudo);
      const text = /^"([^"]*)"$/.exec(style.content)?.[1];
      if (!text || !readable(text)) continue;
      const span = document.createElement("span");
      for (const name of Array.from(style)) span.style.setProperty(name, style.getPropertyValue(name));
      span.textContent = text;
      const off = document.createElement("style");
      const id = `blum-text-${document.styleSheets.length}`;
      el.classList.add(id);
      off.textContent = `.${id}${pseudo}{content:none!important}`;
      document.head.append(off);
      if (pseudo === "::before") el.prepend(span);
      else el.append(span);
    }
  }

  // One group per block of text (or svg <text>), its words measured one by one.
  const groups = new Map<Element, Group>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    const value = node.nodeValue ?? "";
    if (!el || ["script", "style", "title", "desc"].includes(el.tagName.toLowerCase()) || el.closest("textPath")) continue;
    const block = el.closest("text") ?? Array.from(up(el)).find((e) => getComputedStyle(e).display !== "inline") ?? el;
    const group: Group = groups.get(block) ?? { el: block, words: [], main: el, longest: 0, els: new Set<Element>(), open: false };
    if (!value.trim()) {
      group.open = false;
      continue;
    }
    if (getComputedStyle(el).visibility !== "visible") continue;
    for (const m of value.matchAll(/\S+/g)) {
      const range = document.createRange();
      range.setStart(node, m.index);
      range.setEnd(node, m.index + m[0].length);
      const rect = range.getBoundingClientRect();
      if (inFrame(rect)) group.words.push({ text: m[0], glued: m.index === 0 && group.open, rect, el });
    }
    group.open = !/\s$/.test(value);
    if (value.trim().length > group.longest) {
      group.main = el;
      group.longest = value.trim().length;
    }
    group.els.add(el);
    groups.set(block, group);
  }

  const turn = (el: Element): { scale: number; angle: number } => {
    let m = new DOMMatrix();
    if (el instanceof SVGGraphicsElement) m = DOMMatrix.fromMatrix(el.getScreenCTM() ?? m);
    else for (const e of up(el)) if (getComputedStyle(e).transform !== "none") m = new DOMMatrix(getComputedStyle(e).transform).multiply(m);
    const mode = getComputedStyle(el).writingMode;
    const extra = mode === "sideways-lr" ? -90 : /^(vertical|sideways)/.test(mode) ? 90 : 0;
    return { scale: Math.hypot(m.a, m.b) || 1, angle: (Math.atan2(m.b, m.a) * 180) / Math.PI + extra };
  };
  const spelled = (g: Group): boolean => g.words.length === 1 && Array.from(g.words[0].text).length === 1;
  const letters = new Map<Element | null, Set<number>>();
  for (const g of groups.values()) {
    if (!spelled(g)) continue;
    const row = g.el.parentElement;
    letters.set(row, (letters.get(row) ?? new Set<number>()).add(Math.round(turn(g.main).angle)));
  }

  const out: ComponentText[] = [];
  for (const g of groups.values()) {
    // One letter per element, each at its own angle: a word bent along a curve.
    if (!readable(g.words.map((w) => w.text).join("")) || (spelled(g) && (letters.get(g.el.parentElement)?.size ?? 0) >= 3)) continue;
    const { scale, angle } = turn(g.main);
    const cos = Math.cos((angle * Math.PI) / 180);
    const sin = Math.sin((angle * Math.PI) / 180);
    // Each word's box along the text's own direction: the page only gives the upright box around it.
    const lines: Line[] = [];
    let lineAt = NaN;
    for (const w of g.words) {
      const c = Math.abs(cos), s = Math.abs(sin);
      const size = parseFloat(getComputedStyle(w.el).fontSize) * scale;
      const height = s < 0.02 ? w.rect.height : c < 0.02 ? w.rect.width : size * 1.25;
      const width = c >= s ? (w.rect.width - height * s) / c : (w.rect.height - height * c) / s;
      const px = (w.rect.left + w.rect.right) / 2, py = (w.rect.top + w.rect.bottom) / 2;
      const u = px * cos + py * sin, v = py * cos - px * sin;
      if (!(Math.abs(v - lineAt) <= size * 0.5)) {
        lines.push({ text: "", main: w.el, longest: 0, left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity });
        lineAt = v;
      }
      const line = lines[lines.length - 1];
      line.text += (line.text && !w.glued ? " " : "") + w.text;
      if (w.text.length > line.longest) [line.main, line.longest] = [w.el, w.text.length];
      line.left = Math.min(line.left, u - width / 2);
      line.right = Math.max(line.right, u + width / 2);
      line.top = Math.min(line.top, v - height / 2);
      line.bottom = Math.max(line.bottom, v + height / 2);
    }
    // Lines that share a look make one text; a line in another style (a small city under a title) is its own.
    const look = (el: Element): string => {
      const s = getComputedStyle(el);
      return [s.fontFamily, s.fontSize, s.fontWeight, s.fontStyle, s.color, s.webkitTextFillColor, s.fill, s.letterSpacing, s.textTransform].join("|");
    };
    const runs: Line[] = [];
    for (const line of lines) {
      const last = runs[runs.length - 1];
      if (!last || look(last.main) !== look(line.main)) runs.push(line);
      else {
        last.text += `\n${line.text}`;
        last.left = Math.min(last.left, line.left);
        last.right = Math.max(last.right, line.right);
        last.top = Math.min(last.top, line.top);
        last.bottom = Math.max(last.bottom, line.bottom);
      }
    }
    for (const { text, main, left, right, top, bottom } of runs) {
      const style = getComputedStyle(main);
      const opacity = Array.from(up(main)).reduce((o, e) => o * Number(getComputedStyle(e).opacity), 1);
      if (opacity < 0.05 || !readable(text)) continue;
      const size = parseFloat(style.fontSize) * scale;
      const u = (left + right) / 2, v = (top + bottom) / 2;
      const svg = main instanceof SVGElement;
      const clip = Array.from(up(main)).find((e) => getComputedStyle(e).webkitBackgroundClip === "text");
      const fill = svg ? style.fill : style.webkitTextFillColor;
      const stroke = svg ? style.stroke : style.webkitTextStrokeColor;
      const strokeWidth = stroke === "none" ? 0 : parseFloat(svg ? style.strokeWidth : style.webkitTextStrokeWidth) * scale;
      const empty = fill === "none" || (!fill.startsWith("url") && rgba(fill)[3] === 0);
      // A gradient ink keeps its first colour.
      const ink = empty || fill.startsWith("url") ? (clip && /rgba?\([^)]*\)/.exec(getComputedStyle(clip).backgroundImage)?.[0]) || (strokeWidth > 0 ? stroke : "#111111") : fill;
      const lineHeight = parseFloat(style.lineHeight) / parseFloat(style.fontSize);
      const shadow = /^(rgba?\([^)]*\)) (-?[\d.]+)px (-?[\d.]+)px ([\d.]+)px/.exec(style.textShadow);
      const anchor: Record<string, string> = svg ? { middle: "center", end: "right" } : { center: "center", "-webkit-center": "center", right: "right", end: "right" };
      out.push({
        text, x: u * cos - v * sin, y: u * sin + v * cos, width: right - left, angle: round(angle), opacity: Math.round(opacity * 100) / 100,
        props: {
          font: fontOf(style.fontFamily), size: round(size), weight: Number(style.fontWeight), align: anchor[svg ? style.textAnchor : style.textAlign] ?? "left", color: colorOf(ink),
          lineHeight: svg || !(lineHeight >= 0.5 && lineHeight <= 4) ? 1.2 : Math.round(lineHeight * 100) / 100, letterSpacing: round((parseFloat(style.letterSpacing) || 0) * scale),
          textCase: { uppercase: "upper", lowercase: "lower", capitalize: "title" }[style.textTransform] ?? "none",
          ...(style.fontStyle === "italic" ? { italic: true } : {}),
          ...(strokeWidth > 0 ? { stroke: colorOf(stroke), strokeWidth: Math.min(60, round(strokeWidth)), hollow: empty && !clip } : {}),
          ...(shadow ? { shadowColor: colorOf(shadow[1]), shadowX: round(Number(shadow[2]) * scale), shadowY: round(Number(shadow[3]) * scale), shadowBlur: Math.min(200, round(Number(shadow[4]) * scale)) } : {}),
        },
      });
    }
    if (!hide) continue;
    for (const el of Array.from(g.els) as Array<HTMLElement | SVGElement>) {
      const off: Record<string, string> = el instanceof SVGElement
        ? { visibility: "hidden" }
        : { "-webkit-text-fill-color": "transparent", "-webkit-text-stroke": "0", "text-shadow": "none", "text-decoration-color": "transparent" };
      const clip = Array.from(up(el)).find((e) => getComputedStyle(e).webkitBackgroundClip === "text");
      if (clip instanceof HTMLElement) clip.style.setProperty("background", "none", "important");
      for (const [name, value] of Object.entries({ transition: "none", ...off })) el.style.setProperty(name, value, "important");
    }
  }
  for (const d of (window as unknown as { blumCanvasTexts?: Array<{ canvas: HTMLCanvasElement; text: string; x: number; y: number; width: number; size: number; angle: number; font: string; color: string }> }).blumCanvasTexts ?? []) {
    const r = d.canvas.getBoundingClientRect();
    const scale = r.width / d.canvas.width;
    const x = r.left + d.x * scale, y = r.top + d.y * scale, half = (d.width * scale) / 2;
    if (!r.width || !inFrame({ left: x - half, right: x + half, top: y, bottom: y + 1 })) continue;
    out.push({
      text: d.text.trim(), x, y, width: d.width * scale, angle: round(d.angle), opacity: 1,
      props: {
        font: fontOf(/px(?:\/\S+)?\s+(.+)$/.exec(d.font)?.[1] ?? ""), size: round(d.size * scale), weight: Number(/\b[1-9]00\b/.exec(d.font)?.[0] ?? (d.font.includes("bold") ? 700 : 400)),
        align: "center", color: colorOf(d.color), lineHeight: 1.2, letterSpacing: 0, textCase: "none",
      },
    });
  }
  return out;
}
