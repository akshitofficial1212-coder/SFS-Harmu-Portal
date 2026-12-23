# Supabase Postgres + Storage Integration Design

**Project:** St. Francis de Sales Harmu — Cultural Fest 2026  
**Prepared by Manus AI · 28 October 2026**

## Recommendation based on your SQL

Your Supabase project already has a PostgreSQL `registrations` table, including the important partial unique index that reserves one active program per normalized admission number. The app in the ZIP does not use that database yet: `server.ts` initializes local SQLite, while the React flow posts Base64 images to Express and Express writes files under `data/uploads`. So the fix is not just a Storage client—it is to make Supabase Postgres the registration source of truth and Supabase Storage the private image store, then remove the local SQLite/file path from the live registration flow.

Your table is a good base, but it needs a durable upload-operation ID, explicit object-key fields, and a separate Storage lifecycle state. Keep `status` for registration/review state (`storage_pending`, `submitted`, `under_review`, `approved`, `rejected`). Use a separate `storage_state` for upload/promotion/deletion recovery. Otherwise an image cleanup outage can be confused with an organizer rejection or approval status.

The archive contains SQLite WAL/SHM files but not the main database file. If existing registrations matter, export/backup the live DB and local uploads separately before migration. The ZIP alone is not a complete backup. Also move the organizer passcodes hard-coded in `server.ts` to server secrets and rotate them.

## Target architecture

```mermaid
flowchart LR
  Browser[Student browser] -->|POST init: request ID + registration fields| API[Express API]
  API -->|reserve unique admission| PG[(Supabase Postgres registrations)]
  API -->|create path-scoped signed upload token| API
  API -->|signed token + one staging key| Browser
  Browser -->|raw file upload; TUS above 6 MB| S[(Private Supabase Storage)]
  Browser -->|POST finalize: request ID| API
  API -->|fetch exact staged object; verify bytes, decode, hash| S
  API -->|promotion_pending then move to final key| S
  API -->|status submitted + final object key| PG
  Organizer[Organizer dashboard] -->|authenticated API request| API
  API -->|private proxy or short-lived signed read URL| S
```

Express remains the trust boundary. The browser must never receive the service-role/secret key. Supabase documents that a service key bypasses Storage RLS, so keep it exclusively on the server. Use a private bucket and do not create public read/write policies for student images. [1]

## Registration and upload flow

### Initialize

Replace `POST /api/register` with `POST /api/register/init`. It receives a client-generated UUID `requestId`, role, admission number, and declared file size/type. The server validates the event deadline, normalizes the admission number, applies IP/rate limits, and applies the 10 MB maximum. Client MIME and size are only preliminary checks.

In Supabase Postgres, insert a row with `status='storage_pending'` and `storage_state='awaiting_upload'`. Let the database's unique partial index decide concurrent admission-number collisions; return a privacy-safe `409` without disclosing the existing record. A unique constraint on `upload_request_id` makes init idempotent. Generate the staging key on the server, such as `staging/<request-uuid>/<random-uuid>`, and store it before returning the signed upload credential. Never accept a bucket or object key from the browser.

If signed-token creation fails after the row is reserved, mark the attempt as `upload_failed` and clear the active reservation; do not leave an admission number locked forever. If init is retried with the same request ID, return its current state or reissue a path-limited token only after checking whether the object already exists.

### Upload binary to private Storage

The browser uploads the selected/compressed `File` as binary. It should not Base64-encode it or send it through `express.json`. For files up to 6 MB, use the SDK's upload-to-signed-URL operation. For files over 6 MB, use TUS resumable upload with the signed token in `x-signature`; Supabase recommends TUS for larger files and network instability, and documents a 6 MB chunk size. [2] [3]

The current UI accepts 25 MB, but the server accepts only 10 MB of decoded bytes. Align the UI, API, and bucket at 10 MB. Show upload progress and a retry button. Do not set upsert: each request gets a unique object key. Supabase signed upload URLs work without further user authentication and are valid for two hours; impose a shorter application finalize deadline (for example, 15 minutes) and remove abandoned staging objects. [4]

### Finalize and validate

`POST /api/register/finalize` accepts only `requestId`. The server loads the matching row and exact staging key from Postgres, downloads the object with its server client, and validates actual bytes. Check the 10 KB minimum and 10 MB maximum; inspect JPEG/PNG/WebP magic bytes; decode and impose image-dimension/pixel limits; compute SHA-256; and run the existing ID-card checks only if they are intended to be mandatory. Do not trust filename, extension, declared MIME, browser checks, or a successful upload response.

After validation, write the final key and checksum to Postgres and set `storage_state='promotion_pending'` before moving the object. Move it inside the private bucket to a server-generated key such as `records/2026/<category>/<uuid>.<verified-extension>`. Then update `storage_state='ready'`, `status='submitted'`, and clear the staging key. Return success only after both the final object and final database state are confirmed.

This is a distributed operation, not one atomic Postgres-plus-Storage transaction. Make each step recoverable: if the move succeeds but the DB update fails, a retry sees the expected final key and completes the row; if the move has not happened, it retries from staging. Keep `promotion_pending` rows visible to a reconciler, but do not display them as submitted to organizers.

### Deletion and recovery

Deleting a photo or full registration also crosses Postgres and Storage. First set `storage_state='delete_pending'` and hide the image, then delete the exact object, then clear the key or delete the registration. On Storage errors, preserve a `cleanup_pending` state and retry; do not claim permanent deletion just because the Postgres row changed.

Run a bounded reconciler at process startup and periodically. It resumes `promotion_pending`, expires abandoned `awaiting_upload` attempts, retries `delete_pending`/`cleanup_pending`, and removes old unreferenced objects under `staging/`. Use bounded concurrency and exponential backoff with jitter for network errors, 429, and transient 5xx. Do not retry permanent validation or authorization errors. Log request IDs and error codes, never image data, admission numbers, pass codes, signed tokens, or full signed URLs.

## Schema and access controls

Apply the additive migration in [the Supabase registration/storage migration SQL](/home/ubuntu/supabase_registration_storage_migration.sql). It adds upload idempotency and object metadata, separates Storage state from review status, enables RLS for the registration table, grants server access only, and configures a private 10 MB bucket.

Your partial unique index on `(event_id, admission_norm)` is the key protection against simultaneous duplicate registrations. Keep it. Add a partial unique index for active `image_hash` values so concurrent duplicate-photo checks are database-enforced too; the migration checks for conflicting existing hashes before creating it. Generate pass codes on the server with a cryptographically secure random generator and consider enforcing their uniqueness.

For the Storage bucket, use `student-id-cards`, `public=false`, a 10 MB limit, and only `image/jpeg`, `image/png`, and `image/webp`. Bucket MIME/size restrictions are defense in depth; the server must still inspect file bytes. Supabase supports per-bucket restrictions and notes that the bucket limit cannot exceed the project's global limit. [5] [6]

Keep RLS enabled on `public.registrations`; revoke `anon` and `authenticated` access and use the server-only service-role client for registration operations. Do not add broad `storage.objects` policies for this private bucket. If public users can call the Data API directly, RLS must prevent reading admission numbers, pass codes, or registration rows.

Never return a public URL for an ID card. For organizer previews, keep the existing Express authentication boundary and either proxy the image through an authenticated server route or return a short-lived signed read URL after verifying the organizer session. The current UI puts its organizer token in image query strings; replace that pattern to avoid token leakage through copied/printed links and request logs. Private bucket assets require authorized access or a time-limited signed URL. [7]

## Server/client implementation boundaries

Create a singleton server client in `server/storage/supabaseClient.ts`, validate `SUPABASE_URL`, `SUPABASE_SECRET_KEY` (or the legacy `SUPABASE_SERVICE_ROLE_KEY`), and `SUPABASE_STORAGE_BUCKET` at startup, then put all Storage calls behind `StorageRepository`. If these variables are absent in production, fail startup clearly. Do not use hard-coded project fallbacks.

The ZIP's `vite.config.ts` injects a fallback project URL and publishable key, but there is no frontend Supabase client. Remove that fallback. A publishable/anon key is intentionally public, but it does not authorize privileged operations or implement uploads. Never put the secret/service-role key in a `VITE_` variable.

Recommended code boundary:

```text
server/storage/supabaseClient.ts       server-only credentials/client
server/storage/storageRepo.ts          sign, download, move, sign read, delete
server/registration/service.ts          init/finalize state machine
server/routes/registration.ts           request validation and API responses
src/lib/api.ts                          init + binary upload + finalize calls
src/components/IdUploadPage.tsx         progress, retry, truthful success state
```

Once Postgres owns registrations and Storage owns photos, remove SQLite writes and local `data/uploads` from the live request path. Do not dual-write SQLite and Postgres; that creates two competing authorities. A one-time migration script may read legacy SQLite/local files, upload each object, verify its checksum, and insert/update the Supabase row. Back up first, make the migration resumable, and retain local files until counts and authenticated reads reconcile.

## Acceptance tests

- Startup fails with a clear message if server Storage/Postgres configuration is missing; no secret appears in the frontend bundle.
- A valid file uploads to a private staging key, cannot be fetched publicly, and only becomes `submitted` after server-side validation and promotion.
- Same `requestId` retries do not create duplicate rows or objects. Concurrent requests for one normalized admission number yield one successful reservation.
- Concurrent duplicate image hashes are rejected by a database constraint, not only by a read-before-insert check.
- MIME spoofing, invalid magic bytes, too-small/too-large files, corrupt images, and expired uploads fail without leaving permanent objects.
- Simulated network interruption, Storage outage, repeated finalize, server restart after upload, restart after move, and failed deletion all recover idempotently.
- TUS resumes an interrupted upload above 6 MB.
- Existing records and images can be migrated, verified, and restored from backup.

The attached `scripts/stress-test.ts` is not a valid storage integration test: it uses a 1×1 PNG, omits the required admission number, and fails the server's minimum-size and ID-card checks. Replace or supplement it with fixtures that pass the actual validation pipeline plus fault-injection tests.

## References

[1]: https://supabase.com/docs/guides/storage/security/access-control "Supabase Storage access control"
[2]: https://supabase.com/docs/guides/storage/uploads/standard-uploads "Supabase standard uploads"
[3]: https://supabase.com/docs/guides/storage/uploads/resumable-uploads "Supabase resumable uploads"
[4]: https://supabase.com/docs/reference/javascript/file-buckets-createsigneduploadurl "Supabase create signed upload URL"
[5]: https://supabase.com/docs/guides/storage/buckets/creating-buckets "Supabase bucket configuration"
[6]: https://supabase.com/docs/guides/storage/uploads/file-limits "Supabase Storage file limits"
[7]: https://supabase.com/docs/guides/storage/serving/downloads "Supabase private asset serving"
