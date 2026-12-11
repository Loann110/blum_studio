
// MCP server: lean tools over the TS engine. Start with `overview`.
// Trust checks live in trust.ts; one tool group per file under tools/.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { badDesignId, toolError, type Content } from "./trust.js";
import { recordUsage } from "../usage.js";
import { loadDotEnv } from "../paths.js";
import { studioVersion } from "../version.js";
import { designId, designIds, itemId, operationsSchema, regionSchema } from "./schemas.js";
import { createDesignTool, deleteDraftTool, getDesignTool, listDesignsTool, listFormatsTool, apiInfoTool, overviewTool, styleGuideTool } from "./tools/designs.js";
import { applyOpsTool, redoTool, undoTool } from "./tools/ops.js";
import { checkDesignTool, polishScoreTool } from "./tools/check.js";
import { listResourcesTool } from "./tools/resources.js";
import { drawComponentTool, getComponentTool } from "./tools/components.js";
import { importImageTool } from "./tools/media.js";
import { drawSvgTool } from "./tools/vector.js";
import { previewBoardTool, previewTool } from "./tools/preview.js";
import { exportPdfTool, exportPngTool } from "./tools/export.js";

/* ---- registration ---- */

export const server = new McpServer({ name: "blum-studio", version: studioVersion() });

const TOOLS: Array<{ name: string; desc: string; schema: Record<string, z.ZodTypeAny>; fn: (a: Record<string, unknown>) => Promise<string | Content[]> | string }> = [
  { name: "overview", desc: "Read first: rules, item examples, ops and formats in one reply.", schema: {}, fn: () => overviewTool() },
  { name: "api_info", desc: "Short docs for one topic: items (complete examples to add), formats, ops, lint, resources, export.", schema: { topic: z.string() }, fn: (a) => apiInfoTool(a.topic) },
  { name: "style_guide", desc: "Short design rules for pages: no topic gives them all; topic: composition|hierarchy|type|color|photo|depth|finish|avoid|types, or a type:<id> listed by types; a brief in a few words returns the matching archetype.", schema: { topic: z.string().optional().default("") }, fn: (a) => styleGuideTool(a.topic as string) },
  { name: "create_design", desc: "Create an empty design in any format; returns {id, design}. pages=N makes N blank pages (a flyer's two sides, a brochure, a deck).", schema: { name: z.string(), format: z.string().optional(), width: z.number().optional(), height: z.number().optional(), pages: z.number().optional() }, fn: (a) => createDesignTool(a.name, a.format, a.width, a.height, a.pages) },
  { name: "list_formats", desc: "List page formats (id, size in px) for create_design.", schema: {}, fn: () => listFormatsTool() },
  { name: "delete_draft", desc: "Delete a draft and its undo history; error on unknown ids.", schema: { design_id: designId }, fn: (a) => deleteDraftTool(a.design_id) },
  { name: "list_designs", desc: "List saved drafts (id, name, format), newest first.", schema: {}, fn: () => listDesignsTool() },
  { name: "get_design", desc: "One line per object by default, page by page; compact=false for the full JSON. page=N reads that page only.", schema: { design_id: designId, compact: z.boolean().optional(), page: z.number().optional() }, fn: (a) => getDesignTool(a.design_id, a.compact, a.page) },
  { name: "apply_ops", desc: "Apply a non-empty array of op objects, returns ok + touched ids (not the full design) + texts: the measured size of each touched text (its box height is set to it). Item x/y is its centre in design px, not its corner. A batch edits one page: page=N (the first by default). See api_info('ops') for operation shapes.", schema: { design_id: designId, ops: operationsSchema, page: z.number().optional() }, fn: (a) => applyOpsTool(a.design_id, a.ops, a.page) },
  { name: "undo", desc: "Undo the last applied batch; returns {undone, ids_by_page}: undone false when there is nothing to undo, then the item ids of each page (get_design reads the rest).", schema: { design_id: designId }, fn: (a) => undoTool(a.design_id) },
  { name: "redo", desc: "Redo the last undone batch; returns {redone, ids_by_page}: redone false when there is nothing to redo, then the item ids of each page (get_design reads the rest).", schema: { design_id: designId }, fn: (a) => redoTool(a.design_id) },
  { name: "check_design", desc: "Lint a design, every page of it: findings (with their page when there are several) plus 0..100 technical care score, not an aesthetic rating.", schema: { design_id: designId }, fn: (a) => checkDesignTool(a.design_id) },
  { name: "polish_score", desc: "Just the 0..100 technical care score with error/warning counts (check_design has details).", schema: { design_id: designId }, fn: (a) => polishScoreTool(a.design_id) },
  { name: "list_resources", desc: "List fonts, stickers, photos, categories or masks. Query filters by name; photos also return Blum Assets, Pexels, Pixabay and Unsplash results for each service whose key is set in Settings.", schema: { kind: z.string(), query: z.string().optional() }, fn: (a) => listResourcesTool(a.kind, a.query) },
  { name: "import_image", desc: "Store a local file path, http(s) URL, or stock id (blum:<id> / pexels:<id> / pixabay:<id> / unsplash:<id>) as design media; returns {src, path} (and attribution when the licence asks for a credit line; an Unsplash photo keeps its own address and has no path): use src in items. remove_background=true cuts the subject out (transparent PNG).", schema: { design_id: designId, source: z.string(), filename: z.string().optional(), remove_background: z.boolean().optional() }, fn: (a) => importImageTool(a.design_id, a.source, a.filename, a.remove_background) },
  { name: "draw_svg", desc: "SVG workshop: draw a simple icon or custom shape as an editable vector item (one <svg viewBox> of path, circle, rect, ellipse, line, polyline, polygon, g; fill/stroke as #hex or rgba; 8 KB max). x/y is the centre. page=N draws on that page. Returns its id and a zoomed preview (if the preview fails: {ok, id, preview: 'failed: ...'} and no image).", schema: { design_id: designId, svg: z.string(), x: z.number(), y: z.number(), width: z.number(), height: z.number(), name: z.string().optional(), page: z.number().optional() }, fn: (a) => drawSvgTool(a.design_id, a.svg, a.x, a.y, a.width, a.height, a.name, a.page) },
  { name: "draw_component", desc: "Component workshop: html (+ optional css and js) drawn in a closed page of width x height design px (1..4000, transparent background, catalogue fonts loaded), placed as an image item; x/y is the centre (page centre by default). For complex decoration and generated graphics only (charts, perforated tickets, woven patterns, grids, layered CSS effects). Write texts where you want them: each one becomes an editable text item above the picture, at its place, and the reply lists them, so do not add them yourself. logo: true, only when the component is a brand's logo (5 texts at most), keeps its lettering in the picture. The rest is a picture: a photo the visitor must replace stays a photo item, and its colours do not follow the palettes. No network: data:, blob:, the catalogue assets and media/ load, any other request is aborted and listed in 'blocked'. Set window.componentReady to a promise to be waited for (5 s at most). A <canvas> drawn by js works too; text drawn on a canvas takes a catalogue font only once it is loaded: window.componentReady = document.fonts.load('700 60px Poppins').then(draw). The picture is still: an animation is not rendered, only the moment it is captured. replace=<id> draws an existing component again in place (same id, position, angle and order); a text changed or deleted since is left as it is. Source 200 KB max. Returns its id and the preview region to look at it.", schema: { design_id: designId, html: z.string(), css: z.string().optional(), js: z.string().optional(), width: z.number(), height: z.number(), x: z.number().optional(), y: z.number().optional(), name: z.string().optional(), replace: itemId.optional(), page: z.number().optional(), logo: z.boolean().optional() }, fn: (a) => drawComponentTool(a.design_id, a.html, a.css, a.js, a.width, a.height, a.x, a.y, a.name, a.replace, a.page, a.logo) },
  { name: "get_component", desc: "The stored source of a component draw_component made: {html, css, js, width, height, logo}, to change it and call draw_component with replace=<id>. page=N looks on that page.", schema: { design_id: designId, item_id: itemId, page: z.number().optional() }, fn: (a) => getComponentTool(a.design_id, a.item_id, a.page) },
  { name: "preview", desc: "Look at the design: a PNG image (400 px wide by default, width clamped to 64..1080); region=[x,y,w,h] zooms on a design-space box; page=N looks at that page (the first by default).", schema: { design_id: designId, width: z.number().optional(), region: regionSchema.optional(), page: z.number().optional() }, fn: (a) => previewTool(a.design_id, a.width, a.region, a.page) },
  { name: "preview_board", desc: "Look at several designs at once (array of 1 to 12 design ids): JSON rows, then one image per design (width 64..270 px each, default 135). One design alone shows every page of it (the first 12).", schema: { design_ids: designIds, width: z.number().optional() }, fn: (a) => previewBoardTool(a.design_ids, a.width) },
  { name: "export_png", desc: "Export one page as PNG at its page size: page=N (the first by default). Without out_path it writes designs/<id>.png, or designs/<id>-p<N>.png when the design has several pages. An existing out_path is never replaced: the reply path (and note) give the file really written.", schema: { design_id: designId, out_path: z.string().optional(), page: z.number().optional() }, fn: (a) => exportPngTool(a.design_id, a.out_path, a.page) },
  { name: "export_pdf", desc: "Export the design as PDF at its exact page size (vector text), every page in order. Without out_path it writes designs/<id>.pdf. An existing out_path is never replaced: the reply path (and note) give the file really written.", schema: { design_id: designId, out_path: z.string().optional() }, fn: (a) => exportPdfTool(a.design_id, a.out_path) },
];

// Clients trust isError, so the tools' own failure texts must set it too.
export function toolResult(out: string | Content[]): { content: Content[]; isError?: boolean } {
  const content = typeof out === "string" ? [{ type: "text" as const, text: out }] : out;
  if (typeof out !== "string") return { content };
  if (out.startsWith("{")) {
    try {
      if ((JSON.parse(out) as { ok?: unknown }).ok === false) return { content, isError: true };
    } catch {
      // plain text that starts with "{": still a success reply
    }
  }
  return { content };
}

/** The design a call is about: its design_id, or the id create_design returned. */
function usageId(tool: string, args: Record<string, unknown>, out: string | Content[]): string | null {
  if (typeof args.design_id === "string" && !badDesignId(args.design_id)) return args.design_id;
  if (tool !== "create_design" || typeof out !== "string") return null;
  try {
    const id = (JSON.parse(out) as { id?: unknown }).id;
    return typeof id === "string" && !badDesignId(id) ? id : null;
  } catch {
    return null;
  }
}

export function registerTools(): void {
  for (const t of TOOLS) {
    server.registerTool(t.name, { description: t.desc, inputSchema: z.object(t.schema).passthrough() }, async (args: Record<string, unknown>) => {
      // Passthrough keeps misspelled arguments visible, so they fail here instead of silently using defaults.
      const allowed = Object.keys(t.schema);
      const unknown = Object.keys(args).filter((k) => !allowed.includes(k));
      if (unknown.length > 0) {
        return toolResult(toolError(`unknown argument ${unknown.map((k) => `'${k}'`).join(", ")} for ${t.name}; allowed: ${allowed.join(", ") || "none"}`));
      }
      const out = await t.fn(args);
      const id = usageId(t.name, args, out);
      if (id) await recordUsage(id, args, out);
      return toolResult(out);
    });
  }
}

export async function main(): Promise<void> {
  loadDotEnv();
  registerTools();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

if (process.argv[1]?.endsWith("mcp.js") || process.argv[1]?.endsWith("mcp-main.js")) {
  void main();
}
