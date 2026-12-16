import fs from "fs";
import path from "path";
import express, { Application, NextFunction, Request, Response } from "express";
import { isLocalRequest } from "../middlewares/localOnly";
import generalResponse from "../helpers/generalResponse";

/**
 * Serves the admin panel build (apps/admin/dist) from the API, so the office server is one
 * process on one port (docs/OFFICE_SERVER.md).
 *
 * - /admin and its pages: this PC only (middlewares/localOnly.ts); other PCs get the plain 404.
 * - /admin/assets/*: the hashed bundles, public and cached for a year. They hold no data, and the
 *   public pages below need them.
 * - /reset-password and /download: public pages (the reset link from the mail opens on any PC).
 * - A strict Content-Security-Policy on every page: scripts, styles and requests to this origin only.
 */

export const PANEL_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const panelDir = () => path.resolve(process.env.ADMIN_PANEL_DIR || path.join(__dirname, "..", "..", "..", "admin", "dist"));

const sendPage = (file: string) => (_req: Request, res: Response) => {
  res.setHeader("Content-Security-Policy", PANEL_CSP);
  res.setHeader("Cache-Control", "no-store");
  res.type("html");
  res.sendFile(file);
};

/** Mounts the panel when its build exists; returns whether it did. */
export const mountAdminPanel = (app: Application): boolean => {
  const dir = panelDir();
  const index = path.join(dir, "index.html");
  const publicPage = path.join(dir, "public.html");
  if (!fs.existsSync(index)) return false;

  app.use(
    "/admin/assets",
    express.static(path.join(dir, "assets"), {
      immutable: true,
      maxAge: "365d",
      index: false,
      dotfiles: "deny",
      setHeaders: (res) => res.setHeader("Cache-Control", "public, max-age=31536000, immutable"),
    })
  );
  app.get(["/admin/favicon.svg"], (_req, res) => res.sendFile(path.join(dir, "favicon.svg")));

  const notFound = (res: Response) => generalResponse(res, null, "Not found", "error", 404, "NOT_FOUND");
  const local = (req: Request, res: Response, next: NextFunction) => {
    // The queue dashboard keeps its own path, and a missing bundle is a 404, not the page.
    if (req.path.startsWith("/admin/queues") || req.path.startsWith("/admin/assets/")) return notFound(res);
    return isLocalRequest(req) ? next() : notFound(res);
  };
  app.get(["/admin", "/admin/*splat"], local, sendPage(index));

  if (fs.existsSync(publicPage)) app.get(["/reset-password", "/download"], sendPage(publicPage));
  return true;
};
