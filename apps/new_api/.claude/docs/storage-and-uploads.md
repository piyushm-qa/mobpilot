# Storage and uploads

Every rule for accepting a file, storing it in S3 and serving it back, for web and native
clients alike. It extends `security.md`'s "File upload" paragraph (sniff the bytes, never
build a key from unsanitised input). Neighbours: body limits and the error contract are in
`api-limits-and-errors.md`, server fetches of user URLs in `external-apis.md`, retention
windows in `data-retention.md`, heavy CPU work in `bulk-processing.md`, client headers
and the preflight allow-list in `multi-client.md`, and API CORS rules in `security.md`.

---

## Pick the upload architecture first

**Choose the mechanism from the deploy target and the file before writing the route.** The
four in use are not interchangeable; each breaks in its own way when copied elsewhere.

| Situation | Mechanism | Gives you | Does not give you |
| --- | --- | --- | --- |
| Small files, long-running server (k8s, EC2), no processing | `multer-s3` streaming (lib-storage `Upload`) | nothing buffered in the pod | type validation (see the worked example) |
| Images | `memoryStorage` with a small cap, then sharp decode, rotate, resize and re-encode, then `PutObject` | real validation, no EXIF, extension and `ContentType` from the decoded format | anything for non-images |
| Lambda behind API Gateway | base64 inside JSON, under the ~6 MB invoke ceiling after 4/3 inflation | no binary-media setup | files above about 4 MB raw |
| Large or private files, including large files from mobile | pre-signed `PUT`, or presigned `POST` with conditions; multipart with resume, abort and a `HeadObject` size check | bytes never pass through the API; uploads can resume | validation and photo re-encoding: you do both after completion |

The model for the last row is one backend's chat-attachment flow. No backend yet uses a
presigned `POST` with policy conditions.

---

## Validate by decoding, not by claims

**The bytes decide whether a file is accepted.** The extension, declared MIME type, field
name, a data-URI prefix and a remote `Content-Type` header are all client claims. Browsers
set `file.type` from the extension, so renaming a file changes its declared type too.

### Worked example: a `.zip` renamed to `.png`

| Mechanism | Accepted? | Stored as | Result |
| --- | --- | --- | --- |
| (a) extension plus declared-MIME allow-list (`extname()`, `file.mimetype` in `fileFilter`) | yes: both checks see `.png` and `image/png` | `<id>.png`, `ContentType: image/png` if the code copies `file.mimetype` | an arbitrary blob on your CDN, labelled as an image |
| (b) `multer-s3` `AUTO_CONTENT_TYPE` | yes: accept or reject still uses the declared MIME | `<id>.png`, `ContentType: application/zip` (sniffed) | a correctly labelled zip that the route should have refused |
| (c) decode with sharp, then re-encode | **no**: the decode throws | nothing | a 400 |

`AUTO_CONTENT_TYPE` only labels the object, and it can get the label wrong. It uses an old
`file-type` bundled inside `multer-s3`: HTML is stored as `application/octet-stream`, a
genuine `.doc` as `application/x-msi` and a `.docx` as `application/zip`. SVG sniffs to
nothing, then matches the package's own SVG test and is stored as `image/svg+xml`, even
under a `.png` key.

> **Trap:** an SVG containing script, declared as `image/png`. It passes a `fileFilter`
> whose allow-list has no SVG, the sniff stores it as `image/svg+xml`, and no
> `Content-Disposition` is set (the package default is none). Opening the CDN URL runs the
> script: stored XSS on the CDN origin from any authenticated upload route. Its reach
> depends on which cookies that origin sees, so verify that before calling it small.

**If the decode fails, reject the file.**

> **Trap:** a pipeline that catches every sharp error and stores the raw bytes with the
> declared type instead. A zip sent as `data:image/png;base64,...` is then stored as
> `image/png` and served through a pre-signed URL.

**Take both the key extension and `ContentType` from the decoded format** (sharp's
`info.format`), never from `originalname`, `fieldname`, a data-URI prefix or a response
header. In one pipeline sharp decodes but the label still comes from the declared type,
so JPEG bytes declared as PNG are stored as `.png`/`image/png`. sharp cannot decode PDFs
or office files: sniff their magic bytes against an allow-list, reject a mismatch, and
serve them with `Content-Disposition: attachment`.

**SVG policy: remove `image/svg+xml` from every shared image allow-list, and accept SVG
only by rasterising it and storing the raster.** One backend's chat allow-list is the
model: it excludes SVG and gives this exact reason in a comment.

**Re-encode every user photo before any other user can see it, whether through a public CDN
URL or a pre-signed GET.** Storing a phone photo's raw bytes with `PutObject` publishes the
uploader's GPS coordinates from its EXIF data. sharp drops all metadata by default,
including the Orientation tag. Call `.rotate()` **before** that happens, and do not turn
metadata copying back on.

**Cap decoded pixels, not only bytes.** Set `limitInputPixels` well below sharp's default
of about 268 MP; a small file can decode to a huge bitmap.

> **Live bug — do not copy this:** in one backend at the time of writing, the image
> pipeline that is otherwise worth copying never auto-orients. sharp's `autoOrient`
> defaults to false, so phone photos that carry an Orientation tag are stored sideways.

```ts
// Illustrative shape, not verbatim source: the image path from the decision table.
const TYPES: Record<string, string> = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
let out;
try {
  out = await sharp(buf, { limitInputPixels: 40_000_000 }) // cap decoded pixels, not only bytes
    .rotate()                                              // throws on non-image bytes
    .resize({ width: 1600, withoutEnlargement: true })
    .toBuffer({ resolveWithObject: true });                // re-encode; metadata dropped
} catch { throw createError("upload.not_an_image", "INVALID_UPLOAD", 400); }
const type = TYPES[out.info.format];
if (!type) throw createError("upload.unsupported_type", "INVALID_UPLOAD", 400); // same code as a fileFilter rejection
const key = `${purpose}/${ownerScope}/${randomUUID()}.${out.info.format}`;
await s3.send(new PutObjectCommand({ Bucket, Key: key, Body: out.data, ContentType: type }));
```

**Decide how HEIC photos from iOS clients are handled.** Verify before relying on this:
check whether your sharp build decodes HEIC. If it does not, native clients convert to JPEG
before upload, and the server's rejection message names the formats it accepts.

---

## Keys and URLs

**The server builds every key as `<purpose>/<owner-scope>/<uuid>.<decodedExt>`.**
`extname()` removes directory parts from the original name, and that is all it does.

| ⛔ Never | Why | ✅ Instead |
| --- | --- | --- |
| `Date.now()` as the unique part | two uploads in the same millisecond collide and `PutObject` silently overwrites the first; keys can be enumerated | `randomUUID()` |
| `file.originalname` in the key | spaces, `#`, `?`, unicode and PII from the filename end up in the key | the decoded extension only |
| `fieldname` as the folder or in the name | under `.any()` the client chooses the prefix, and `req.body[file.fieldname] = key` lets a part named `role` inject a body field | fixed fields via `.single()`/`.fields()` |
| `md5(client URL)` under a prefix shared by all users | two jobs write the same object, and whichever finishes first deletes what the other still needs | a prefix scoped to the owner or the job |
| `ContentType: file.mimetype` | the value is a client claim | the decoded format |

**Gate:** recommended check: grep upload code for `originalname`, `fieldname`, `Date.now()`
or `mimetype` inside a `Key:` or `ContentType:` expression; any hit fails review.

**Store the key and derive the URL on the server. Never accept a `file_url` from the
client.** A URL derived at read time survives a CDN host change with no data migration.
`Joi.string().uri()` accepts `javascript:alert(document.domain)` and any phishing host,
which then becomes the file's Download link. Keep the key in a column the update schema
cannot write, like one backend's server-only logo-key column.

---

## Attach and delete: check prefix and ownership every time

**When a client hands back a key to attach, check that it has the expected prefix and was
issued to this caller, ideally by matching it to an `uploads` row that caller created.**
Otherwise a caller can attach any object in the bucket, such as another member's ID
document, and everything downstream treats it as theirs, including a worker that runs
`GetObject` on the key and sends the file to OCR or LLM extraction. **Attach with a
conditional update** (`... WHERE owner = :me AND attached_to IS NULL`) and check the
affected-row count; a check followed by a separate update lets two concurrent sends claim
the same attachment.

> **Trap:** any user can delete any object. A profile column holding a picture reference
> is written from the request body as a free string. When it changes, the service deletes
> the old value's object after commit, and the key helper accepts a bare key or the path of
> any URL on any host. A user sets the field to someone else's key or CDN URL (another
> member's avatar, a signed document), then to null, and the server deletes that object.
> The admin edit path in that design shares the shape, so test admin paths too; a bucket
> shared between environments lets one environment's users delete the other's files.
> **Any delete driven by a user-writable column must pass the attach step's prefix and
> ownership check, or read the key from a column only the server writes.**

**Delete after commit, never before or during the database write.** The "after commit,
never inside the transaction" rule in `design-patterns.md` applies to S3 deletes too. Queue
the `DeleteObject` in `transaction.afterCommit`, once the row already points at the new
object, and make sure the delete helper cannot throw.

> **Live bug — do not copy this:** in one backend at the time of writing, replacing a logo
> deletes the old object before updating the row. If the update fails, the row points at
> nothing and the new object is orphaned. In another backend, a review edit deletes the
> removed images inside the database transaction, then moderates the new ones. If
> moderation rejects one, the rollback restores rows whose objects are already gone.

**Delete derived variants together with the original.** Derive a thumbnail's key from the
original's (a sibling `thumbs/` prefix) so the delete can find it; one backend deletes a
replaced avatar but leaves its thumbnail. **Decide on purpose which objects outlive their
row** (a record soft-deleted for audit, a superseded server-generated PDF a retained row
still points at) and say so in a comment. Anything else left behind is an orphan.

**Never hold a database transaction open across `PutObject`.** Upload, write rows in a
short transaction, and delete what this request uploaded if the write fails. One backend's
server-generated PDFs do this: a server-built key, `ContentType: application/pdf` with an
inline disposition (server-generated, so `inline` is safe here) and a safe filename, and a
delete if the send or commit fails.

---

## Orphans

**Every two-step flow picks an orphan policy before it ships.**

| Policy | How | Cost |
| --- | --- | --- |
| `uploads` table plus a sweeper | one row per issued key (`owner`, `purpose`, `attached_at`); a job deletes unattached rows and their objects once the window passes | one table, which also answers the attach step's ownership check |
| `tmp/` prefix plus lifecycle plus copy-on-attach | uploads land in `tmp/`, a lifecycle rule expires the prefix, and attaching copies the object to its final key | no sweeper; one copy per attach |

Add an **`AbortIncompleteMultipartUpload` lifecycle rule** (window: `data-retention.md`):
lib-storage `Upload` (used by `multer-s3`) switches to multipart above its 5 MB part size,
and the direct-upload flow is always multipart, so abandoned parts cost storage while
staying invisible. Give **transient prefixes** (outbound email attachments, per-job
generated images) a rule long enough that a retrying send still finds its files. **Keep
lifecycle and CORS rules in infrastructure-as-code**, not console one-offs or a gitignored
notes folder; in one serverless backend the CI deployer can neither read nor apply them, so
whether its lifecycle rule exists cannot be confirmed from the repo. `data-retention.md`
holds the upload-orphan and multipart-abort windows and the purge of a user's objects on
account deletion.

Orphans in these backends came from `multer-s3` storing a file before Joi rejected the
request, multi-file loops where a later file failed, a logo stored before a count check
failed, completed direct uploads never attached, unaborted failed completions, and
soft-deleted file rows no job purges. Validate first, or clean up on every failure path.

---

## Direct-to-S3 uploads: large or private files

**Anything large (including large files from mobile) or private goes straight from the
client to S3, with a database row as the upload session.** In the model flow (one backend's
chat attachments), **presign** creates the row as `pending`, calls `CreateMultipartUpload`
under a per-upload prefix and signs each part URL. **Resume** re-signs only the parts
`ListParts` lacks. **Complete** takes ETags from `ListParts` (the client's list only when S3
lists none), reads the real size with `HeadObject`, and deletes an oversized object with a
400. **Abort** is an endpoint plus a sweeper for rows stuck in `pending`/`uploading`.
Non-owners get 404; the flow's own allow-list has no SVG and requires the MIME type to
match the extension. Close the gaps that flow still has:

- **A pre-signed part URL has no size limit unless you sign one in.** A client can declare
  1 MB and upload gigabytes, and nothing notices until the complete call, which a hostile
  client never makes. Sign `ContentLength` into each part URL, and cap pending uploads per
  principal. For single-part uploads, use a presigned `POST` with `content-length-range`,
  `Content-Type` and `starts-with` key-prefix conditions, on a `tmp/` key that gets its
  decoded extension at copy-on-attach.
- **Presign routes attract abuse.** Rate-limit them per user with the Redis-backed limiter
  in `security.md`'s Rate limiting section, and decide explicitly whether guests may
  presign. Where guest tokens can be minted anonymously, a presign route open to guests is
  an anonymous upload endpoint.
- **Abort on every failure path.** The client aborts when a part fails, and the server
  calls `AbortMultipartUpload` when completion or `HeadObject` throws. Extend the sweeper
  to `failed` rows and to completed rows that were never attached. The client half of this
  (mirrored rules, abort, showing the server's 400 or 413 message) is the frontend folder's
  `client-contract.md`.
- **Sniff after completion.** A MIME type that matches the extension proves nothing,
  because both come from the filename. Read the first bytes with a ranged `GET` and check
  them before the file is marked usable.
- **Re-encode photos after completion.** Photos uploaded directly land under a private
  `tmp/` key. A worker or the attach step runs the sharp pipeline above (rotate, strip
  metadata, re-encode), writes the result to the final key and deletes the raw object. A
  first-bytes sniff is enough only for non-image files served as `attachment`.
- **Keep the original filename out of the key.** The flow's keys end in the sanitised
  original filename. Build them as `<purpose>/<owner-scope>/<uuid>.<ext>` and keep the
  display name in the row.

**Browser direct uploads and browser fetches of pre-signed GETs both need bucket CORS.** The
upload rule allows `PUT` (and `POST` for presigned POST) from the web origins and exposes
`ETag`, which multipart clients must read. The read rule allows `GET`/`HEAD`, where
`AllowedOrigins: *` is acceptable because the signature is still required. Native apps
send no `Origin` (`multi-client.md`: CORS is not access control). A pre-signed GET returns
403 to `HEAD`, so probe it with `Range: bytes=0-0`.

---

## Public vs private

| Kind of file | Serve it as |
| --- | --- |
| Logos, blog and marketing images, public avatars (re-encoded) | a permanent CDN URL derived from the key |
| ID documents, signed agreements, financial documents, chat photos and videos, call recordings, voicemails, anything with personal data | a short-TTL pre-signed GET minted after the authorisation check, or a CloudFront signed URL or cookie |

> **The failure this prevents:** sensitive files stored as permanent public CDN URLs.
> Anyone who ever sees a URL, whether in a forwarded email, a browser history or a log
> line, can fetch the file forever, and nothing checks who is asking.

**Mint the URL on every read and never store it.** Load the row scoped to its owner (404
on a miss), confirm the object exists, then sign; one serverless backend defaults to an
hour with a one-minute floor. Verify before relying on this: a URL signed with temporary
role credentials may stop working when that session ends, before its own TTL.

**`acl: 'private'` protects nothing if the CDN can read the whole bucket.** `multer-s3`
sends a private ACL by default, but an object uploaded that way is still public through
the CDN's origin access. Keep private kinds in a bucket or prefix the public distribution
cannot read. **Never proxy a large download through Lambda**: over ~6 MB it returns 502,
so hand out a pre-signed GET.
A proxy that forwards URLs must confirm they are yours: bucket host, prefix and signature.

**Give every object an explicit `Content-Type` from the decoded type, and user-uploaded
non-raster files `Content-Disposition: attachment`.** `multer-s3` defaults to
`application/octet-stream` and no disposition, and some configs set `inline` explicitly.
Have the CDN add
`X-Content-Type-Options: nosniff`, for example with a response-headers policy.

> **Trap:** serving uploads from the API origin. An exported `diskStorage` helper takes its
> destination from the client's `fieldname`, accepts any field, and writes under a
> directory that `express.static` serves. Once it is wired in, a client can write `x.html`
> (or escape the directory with `../` in the field name) and have it served from the API's
> own origin.

---

## Size ceilings per deploy style

| Deploy | Real ceiling | Set |
| --- | --- | --- |
| Long-running server | multer's `fileSize` for the route, and the body size the ingress allows (verify it) | a small global body limit, plus multer caps and `limits.files`/`maxCount` on every route, `.any()` routes included |
| Lambda plus API Gateway REST | ~6 MB for request and response. API Gateway REST itself accepts 10 MB, so a 6-10 MB payload fails without a clean 413 (one team's observation; test it) | a JSON limit a little under 6 MB on upload routes (the invoke payload also carries headers), e.g. `"5.5mb"` (50mb has no effect there); about 4 MB raw for base64, which inflates by 4/3; `binaryMediaTypes` before any multipart route |
| Direct to S3 | whatever you sign | `content-length-range` or a signed `ContentLength`, plus `HeadObject` |

> **Live bug — do not copy this:** in one serverless backend at the time of writing, logos
> are capped at 5 MB on both client and server and sent as base64 inside JSON. 5 MB of
> base64 is about 6.67 MB, which is over the Lambda ceiling. Any logo above roughly 4.4 MB
> fails before Express runs, and the user sees a generic "try again".

The global body limit and the `entity.too.large` → JSON 413 mapping belong to
`api-limits-and-errors.md`. A `serverless-http` dependency does not prove a Lambda path
exists: check for a `serverless.yml`.

---

## Upload routes: order and errors

**Order an upload route as: auth, audience and permission, rate limit, a Content-Length
pre-check, multer, validation, handler.** The pre-check rejects oversized requests before
anything is buffered. Reject upload requests that have no `Content-Length` or one above the
route's cap; multer's `fileSize` and `files` limits remain the real bound. Each wrong order
here exists in a backend or template. An **upload before authorisation** stores files
before the 403 (latent in a router that is not mounted). **Validation before multer** sees
`req.body` as `{}` on multipart requests, so required fields always fail, optional ones
always pass, and the real fields are never checked. **Validation after an external upload**
leaves an object behind for every rejected request. **Permission checked after buffering** holds 10 MB in memory before
`checkPermissions` runs. A **flat schema validated against a `{ body, query, params }`
wrapper** makes create schemas always fail and update schemas always pass.

**Map every multer and sharp failure to the envelope; none is 500.** Map `MulterError`
codes and `fileFilter` rejections in the 4-argument handler from `api-limits-and-errors.md`
(`LIMIT_FILE_SIZE` → 413, other `LIMIT_*` and filter rejections → 400). Until that handler
exists, call multer from a small wrapper that does the same mapping. A sharp decode failure
is a 400 thrown from the service with the same `INVALID_UPLOAD` code, as in the example
above; the message key carries the distinction.

> **Live bug — do not copy this:** in one backend at the time of writing, an oversized or
> wrong-type upload returns a generic 500 because the global handler maps only its own
> error class. In another, `MulterError` gives 400 but a `fileFilter` rejection gives 500.

---

## Bulk uploads and processing

- **Bounded concurrency, `Promise.allSettled`, one outcome per item.** One backend works in
  batches of 3: each item succeeds, falls back after a transient failure, or is dropped
  when its source refused with 401/403, and the counts are logged. A sequential `for…of`
  is slow and orphans earlier files when a later one fails.
- **Enforce the count cap on the server.** A 5-image total that only the client enforces
  lets each edit keep every existing image and add five more.
- **Under `memoryStorage`, worst-case RAM per request is files × `fileSize`.** One route
  allows 10 × 10 MB with no `fileFilter`; another's field declarations add up to 21 × 5 MB.
  Set `limits.files` and reject an oversized total before buffering. Delete in batches
  with `DeleteObjects` (up to 1000 keys), a timeout, and partial errors reported.
- **A single thumbnail may run in the request if it cannot fail it.** One backend's avatar
  thumbnail is the model: `rotate()`, `fit: "cover"` matching the CSS, `withoutEnlargement`,
  source format kept for alpha, GIFs skipped, the original on any error, a derived key.
- **Batches, remote fetches and video go to a worker**; backfills, cron claims and ffmpeg
  limits follow `bulk-processing.md`. Specific to untrusted bytes: page `ListObjectsV2` in
  backfills, and give ffmpeg a pinned input format or `-protocol_whitelist file`. Load
  sharp lazily on Lambda.

**Moderation fails closed.** Unconfigured in production, it rejects uploads or blocks
startup, never answers "safe". A call that errors or times out also rejects the upload or
holds it for review (provider timeouts: `external-apis.md`). Moderate the bytes you store
(not a raster of an SVG whose original you keep), and send every upload kind other users
can see through it.

> **Trap:** a moderation helper that logs a warning and returns `safe: true` when its
> endpoint or key is unset. Moderation silently stops. If it was also the only code that
> decoded the bytes, the byte check stops with it, and non-images get stored.

---

## URL fields, and S3 credentials

**A field that takes a URL instead of a file accepts only `https` on your own CDN host.**
Otherwise a user sets an external image or tracking pixel as their avatar, bypasses
validation and moderation, and changes the content after it was checked;
`Joi.string().uri()` does not stop that. Prefer a key the server issued. If the server must
fetch the URL, `external-apis.md` owns the rules (SSRF allow-list, timeout, byte cap while
streaming, redirect cap), and you store your own re-encoded copy, never the external URL.

**Create `S3Client` with no credentials everywhere and let the SDK's default provider
chain resolve them: static keys from the environment, instance or task roles, IRSA,
Lambda.** Role credentials carry a session token that a `{ accessKeyId, secretAccessKey }`
built from the environment drops; in one serverless backend this broke every upload for
more than a day. Hand-built static keys work on EC2 or k8s, which is why the pattern gets
copied. Where static keys are used, refuse to start on a missing variable rather than
falling back to `""`. Grant only the S3 actions the code uses.

---

## Checklist

- [ ] Mechanism chosen from the decision table for this deploy target and file kind
- [ ] Accept or reject decided by decoding or sniffing, never by claims; decode failure is a 400
- [ ] Key extension and `ContentType` taken from the decoded format
- [ ] SVG removed from shared allow-lists, or rasterised with only the raster stored
- [ ] Photos re-encoded after `.rotate()` with a `limitInputPixels` cap: EXIF and GPS
      stripped, image stored upright
- [ ] Keys are `<purpose>/<owner-scope>/<uuid>.<decodedExt>`; the server derives URLs; no client `file_url`
- [ ] The attach step, and every delete driven by a user-writable column, checks prefix and ownership
- [ ] Deletes run after commit, never throw, and remove derived variants; no transaction open across `PutObject`
- [ ] Orphan policy chosen; `AbortIncompleteMultipartUpload`, lifecycle and CORS rules kept in IaC
- [ ] Direct uploads: size signed, `HeadObject` checked, abort on failure, bytes sniffed,
      photos re-encoded from `tmp/` before anyone else sees them
- [ ] Upload and presign routes rate-limited; guest access decided explicitly
- [ ] Private files served only through short-TTL pre-signed GETs or CloudFront signing
- [ ] Explicit `Content-Type`, `attachment` for user-uploaded non-raster files, `nosniff`,
      nothing served from the API origin
- [ ] Size ceilings match the deploy style; base64 on Lambda capped at about 4 MB raw
- [ ] Route order: auth, permission, limiter, length pre-check (no `Content-Length` is
      rejected), multer, validation, handler;
      multer and sharp errors map to 400 or 413 in the envelope
- [ ] Bulk uploads: bounded concurrency, `allSettled`, per-item outcome, server-side count cap
- [ ] Moderation fails closed, including on error or timeout, and checks the stored bytes
- [ ] URL fields accept only `https` on your own CDN host
- [ ] `S3Client` uses the default provider chain
