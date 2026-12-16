import path from "path";
import * as fs from "fs";
import Handlebars from "handlebars";

/**
 * Renders the email templates in ./templates. Each template wraps its rows in the shared frame
 * (templates/partials/layout.hbs, with the note and button partials). The images are PNGs in
 * templates/images, sent as inline attachments (cid:<name>@mobpilot): the office server is not on the
 * internet, so a linked image would never load in Gmail or Outlook. Remake them with
 * scripts/email-images.mjs.
 */
const DIR = path.join(__dirname, "templates");
const IMAGES_DIR = path.join(DIR, "images");
const IMAGES = new Set(
  fs.existsSync(IMAGES_DIR) ? fs.readdirSync(IMAGES_DIR).filter((f) => f.endsWith(".png")).map((f) => f.replace(/\.png$/, "")) : []
);

const hbs = Handlebars.create();

const partialsDir = path.join(DIR, "partials");
for (const file of fs.existsSync(partialsDir) ? fs.readdirSync(partialsDir) : []) {
  if (file.endsWith(".hbs")) hbs.registerPartial(file.replace(/\.hbs$/, ""), fs.readFileSync(path.join(partialsDir, file), "utf-8"));
}

/** The title with its last word underlined in light violet, as in the design. Escapes the text. */
hbs.registerHelper("accent", (title: unknown) => {
  const text = String(title ?? "").trim();
  const cut = text.lastIndexOf(" ");
  const lead = cut < 0 ? "" : text.slice(0, cut + 1);
  const last = cut < 0 ? text : text.slice(cut + 1);
  if (!last) return "";
  const esc = hbs.Utils.escapeExpression;
  return new hbs.SafeString(`${esc(lead)}<span style="border-bottom:4px solid #d6c4ff;white-space:nowrap;">${esc(last)}</span>`);
});

/** An image name that exists in templates/images, or the fallback: a cid never points at nothing. */
hbs.registerHelper("pick", (name: unknown, fallback: unknown) => {
  const wanted = typeof name === "string" ? name : "";
  return IMAGES.has(wanted) ? wanted : String(fallback);
});

const cache = new Map<string, Handlebars.TemplateDelegate>();
const compiled = (name: string) => {
  let template = cache.get(name);
  if (!template) {
    if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`Unknown email template: ${name}`);
    template = hbs.compile(fs.readFileSync(path.join(DIR, `${name}.hbs`), "utf-8"));
    cache.set(name, template);
  }
  return template;
};

export type InlineImage = { filename: string; path: string; cid: string; contentDisposition: "inline" };

/** The email's HTML and the inline images it shows. */
export const renderEmail = (templateName: string | undefined, context: object): { html: string; attachments: InlineImage[] } => {
  const html = compiled(templateName || "index")({ ...context });
  const names = [...new Set([...html.matchAll(/cid:([a-z0-9-]+)@mobpilot/g)].map((m) => m[1]))];
  const attachments = names
    .filter((n) => IMAGES.has(n))
    .map((n) => ({ filename: `${n}.png`, path: path.join(IMAGES_DIR, `${n}.png`), cid: `${n}@mobpilot`, contentDisposition: "inline" as const }));
  return { html, attachments };
};
