import type { MiddlewareHandler } from "hono";
import type Joi from "joi";
import type { AppEnv } from "../lib/context.ts";
import { AppError } from "../lib/http.ts";
import { check } from "../lib/validate.ts";

const MAX_BODY_BYTES = 1024 * 1024;
/** Past this, an oversized body is no longer read to its end: the connection is dropped instead. */
const MAX_DRAIN_BYTES = 32 * 1024 * 1024;

const malformed = (message: string) => new AppError(message, "MALFORMED_BODY", 400);
const tooLarge = () => new AppError("The request body is too large.", "PAYLOAD_TOO_LARGE", 413);

/**
 * Reads the whole request body, keeping at most `keep` bytes. The rest is read and thrown away:
 * the Edge runtime loses the answer when a function leaves a request body unread or cancels it.
 */
const readBody = async (request: Request, keep: number): Promise<{ bytes: Uint8Array; over: boolean }> => {
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let seen = 0;
  if (reader) {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      seen += part.value.length;
      if (seen > MAX_DRAIN_BYTES) {
        await reader.cancel().catch(() => undefined);
        break;
      }
      if (seen <= keep) {
        chunks.push(part.value);
        size = seen;
      }
    }
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return { bytes, over: seen > keep };
};

/**
 * Reads a JSON body (at most 1 MB) once, for the limiters and the handlers. Other content types
 * leave the body empty, as express.json() did, so a missing field fails validation instead.
 */
export const parseBody: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.set("body", {});
  c.set("valid", {});
  if (c.req.method === "GET" || c.req.method === "HEAD" || c.req.method === "OPTIONS") return next();
  const declared = Number(c.req.header("content-length") ?? 0);
  const type = (c.req.header("content-type") ?? "").toLowerCase();
  const json = type.includes("json");
  let read: { bytes: Uint8Array; over: boolean };
  try {
    // No route reads any other kind of body: it is read to its end and dropped.
    read = await readBody(c.req.raw, json && declared <= MAX_BODY_BYTES ? MAX_BODY_BYTES : 0);
  } catch {
    throw malformed("The request could not be read.");
  }
  if (declared > MAX_BODY_BYTES || (json && read.over)) throw tooLarge();
  if (!json) return next();
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(read.bytes);
  } catch {
    throw malformed("The request could not be read.");
  }
  if (text.trim()) {
    try {
      c.set("body", JSON.parse(text));
    } catch {
      throw malformed("The request body is not valid JSON.");
    }
  }
  return next();
};

type Part = "body" | "query" | "params";

/** Validates one part of the request; the handler reads it from c.get("valid")[part]. */
export const valid = (part: Part, schema: Joi.Schema): MiddlewareHandler<AppEnv> => async (c, next) => {
  const raw = part === "body" ? c.get("body") : part === "query" ? c.req.query() : c.req.param();
  c.get("valid")[part] = check(schema, raw, `${c.req.method} ${c.req.routePath}`);
  return next();
};
