# Module 8 Content Studio

Module 7 verification stopped at the user's scope change. All existing changes and applied migrations preserved.

Implemented additive BusinessPost draft metadata, scheduling and demo publication; per-business brand profile; per-location Auto-Post settings; local file-backed MediaAsset storage. Migration 20261212120000_module8_content_studio applied only to isolated loopback b2b_m7_p7_qa database. No Neon/production access.

Platform APIs under /platform/studio/:org/:loc:
- GET/POST root: list/create posts
- PATCH/DELETE /:id: edit/delete draft
- POST /:id/action: duplicate, submit, approve, schedule, cancel, demo publish
- GET/POST /settings/brand and /settings/auto
- POST /ai/text and /ai/now
- GET/POST /ai/images: honest provider-not-configured response
- GET /assets/list; POST /assets/upload; GET /assets/:id/file

Business isolation and action permissions enforced through existing PermissionsService. Platform assignments are business scoped in the existing architecture. Tenant studio endpoints/UI are not yet implemented; existing tenant location access system remains unchanged.

UI replaces Posts and Media tabs inside existing premium business detail shell, retaining business/location switcher. Features: statistics, status/search, drafts, approval queue, scheduled agenda, history, editor/live preview, all three post types, CTA, image drop/select/upload/replace/remove, saved media selection, AI text actions, brand settings and Auto-Post settings/Generate Now. AI image UI clearly says unavailable; selectable demo SVG explicitly labelled not AI generated. Uploaded images are private authenticated files, not PostgreSQL blobs.

Demo limitations: schedule is persisted agenda; no clock-triggered publication. Auto-Post is Generate Now only; saved weekly preferences do not yet trigger recurring generation. No live Google POST API is called. Image provider remains unconfigured. Existing Gemini service/model reused; no external AI request made during verification. Generated copy is editable; heuristic safety filter blocks offer/discount claims conservatively and still requires human review. UI action hiding by permissions is not yet implemented; APIs enforce permissions.

Verification: backend build passed; frontend build passed; isolated Module 8 functional test passed (draft creation, invalid offer/CTA rejection, submit/approve/schedule/demo publication, published edit rejection). Initial fixture failures missing required Google location/account fields corrected without changing assertions. Final backend/frontend build reruns passed after safety/asset persistence updates.

## Remaining demo features completed

- Registered `studio-clock` BullMQ queue/worker using existing Redis configuration. Scheduled posts enqueue delayed jobs; startup restores pending schedule jobs. Workers atomically claim the exact persisted schedule before recording PUBLISHING → PUBLISHED and labelled demo activity. Old jobs are harmless after reschedule/cancellation; repeated delivery cannot publish the same schedule twice.
- Added rescheduling and automatic demo execution. Calendar is an upcoming agenda sorted by execution time. Local date/time conversion respects the schedule/brand timezone, default Asia/Kolkata. Auto settings store an IANA timezone; preferred weekly days/time are converted to UTC without assuming the server timezone.
- Recurring Auto-Post uses delayed generation jobs. Manual mode generates drafts through Generate Now; AI Approval and Auto-Pilot generate PENDING_APPROVAL only. Weekly frequency selects that number of preferred days (Sunday-first calendar order); configuration rejects fewer days than frequency. Brand, category rotation, language, tone and instructions reach Gemini. Settings display next/last run and bounded generation history, including failures. Enabled recurring configuration requires manage-auto, content-generation and create permissions. No live auto publication exists.
- Added tenant `/studio/:org/:loc` routes sharing the existing controller implementation, JWT/member guard and location assignment resolver. Platform routes retain platform guard and assigned-business access. Tenant org must match authenticated membership and location assignment. Existing platform assignment model is business-scoped; no new global privileges were introduced.
- Posts and Media links/routes now work for authorized tenant sessions. Frontend fetches effective permissions before enabling independently controlled actions; server checks remain authoritative. Existing dynamic Super Admin permission catalog includes all studio actions. Unauthorized media permission no longer prevents loading permitted post data.
- Image generation provider remains honestly unavailable; see image-provider.md for exact configuration findings. No image-provider env variable currently activates an adapter. Existing Gemini text env variables do not enable image generation. Storage/provider abstractions remain reusable for Module 9.

Verification: 2/2 Module 8 tests passed in remaining-functional.log. Real isolated PostgreSQL and dedicated Redis/BullMQ exercised manual create, approval, clock publication, repeat delivery, reschedule/cancel, mocked Gemini recurring generation/history, upload and restricted platform/tenant access. Browser test renders actual Studio with mocked API responses at 390/768/1440; no horizontal overflow; create/AI controls correctly disabled for restricted permission set (browser-checks.json). Browser check required sandbox exception to launch Chrome. Initial harness issues (Chrome sandbox, React preamble/default imports) corrected; no product assertions weakened. This is bounded component/browser and service verification, not a complete authenticated HTTP acceptance suite.

No new migration required for this continuation: clock metadata/history uses existing JSON and schedule fields. Previously applied migration files untouched. Module 7 tests not run. No production/Neon access, live Google calls, paid image requests, stage/commit/push/deploy.
