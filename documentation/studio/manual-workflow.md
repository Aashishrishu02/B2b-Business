# Posts and media workflow update
Module 10 paused by request.

Manual content, Update/Offer/Event, actual device uploads, reusable scoped assets, CTA, preview, draft editing, approval and persisted scheduling use existing backend APIs. Business selection remains in the workspace/business shell; location selection is in the studio. Submission now saves current editor content first, including newly created drafts. AI is optional. Removed sample creative entry points and general demo banners. Existing simulated historical publications retain an explicit simulation label and are excluded from published counters.

Google publishing endpoints now reject publication without changing records. Scheduled posts remain scheduled when due; no simulated Google publication is performed. Photo publishing is also disabled. Asset associations are checked against business and location on creation/editing.

Verification: backend build passed; frontend build passed (existing bundle-size warning). Focused local controller/service test passed for manual creation, edit, submit, approve, schedule, disabled publication and foreign asset rejection. This uses an in-memory database adapter; no actual database or live provider was contacted. Local headless Chrome checks passed at 390, 768 and 1440px for Posts Studio overflow and independent permission controls, using mocked API responses. Database-backed upload verification was not performed.

Follow-up verification: real isolated PostgreSQL on localhost:55449/b2b_studio_qa passed upload byte/storage comparison, MIME metadata, draft database reload, image association replacement, approval, scheduling and cancellation. No AI or Google calls. Fixture image is a valid local PNG supplied to the actual upload controller. Browser device-file selection, rendered image preview and full-page refresh remain unverified. The local test creates dedicated authorized-scope fixtures rather than using any remote business records.

## Final remaining browser verification — 2026-12-12
PASS: Chrome used DOM.setFileInputFiles on the actual PostsStudio browser file input with a local PNG file. The real upload controller wrote bytes and metadata into isolated local storage/PostgreSQL. The rendered preview had a nonzero naturalWidth. Manual content was saved through the real create controller; a full browser reload restored the draft list, and Edit / Preview restored both exact content and a decoded persisted image. No AI was used for post creation.

Harness scope: real React component, FileReader, file input, image rendering, local HTTP bridge to existing controllers and PostgreSQL. Authentication middleware was replaced by an explicit authorized fixture context; no production application session was used. Earlier unverified browser items above are now resolved. Results: documentation/module10/remaining-browser-results.json.
