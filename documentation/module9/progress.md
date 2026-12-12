# Module 9 — Media & Photos Studio

Implemented on the existing Module 8 MediaAsset, LocalAssetStorage, ImageGenerationProvider, business brand profiles and scoped Studio permissions. Existing work preserved; no Module 7 test executed.

Features: responsive Media dashboard with totals/uploaded/AI/Google counts and storage usage; business/location switcher; grid/list views, name/date sorting, search/source/category filters, preview/details modal, individual/bulk selection, download/delete, rename and category updates. Categories are internal and explicitly separate from Google category options.

Multiple upload selection and drop zone with previews, individual and aggregate progress, abort/retry, category assignment, 5 MB PNG/JPEG/WebP validation and SHA-256 duplicate reuse within a location. Files stay in the existing local storage directory, never PostgreSQL binary fields. Image editor uses canvas for central crop, quarter-turn rotation, flips, resize, brightness/contrast, reset and square/landscape presets; saving creates a new asset with parent provenance and preserves original bytes.

Brand section shares existing business profile colors, logo/cover asset references and reusable template IDs. Library assets remain selectable in Posts; Create/Use in Post hands off the existing asset ID without copying storage. Delete refuses assets referenced by posts or brand settings. Media and posts remain location scoped. Existing Google cached media appear with details/source; sync action truthfully returns LIVE_SYNC_DISABLED, not fabricated sync. Photo publish records DEMO_PUBLISHED/history and never calls Google.

AI Studio includes business/location, brand colors, prompt/preset/style/aspect ratio, honest provider status, generate/regenerate, session history, preview and saved asset/library integration. Labelled canvas demo artwork saves as DEMO, not AI. Configurable Gemini image adapter uses separate image credentials/model and explicit enable flag. No provider/image request was made during verification. Logo conditioning is not implemented; UI states provider support is required. No promotional artwork is presented as an authentic business photo.

New scoped APIs at /platform/media-studio/:org/:loc and /media-studio/:org/:loc:
- GET root (?search,source,category,sort), GET permissions
- POST upload (single request per item; frontend queues bulk)
- PATCH/DELETE :id, GET :id/file (?download=true)
- POST :id/publish (simulation only), POST google/sync (disabled status)
- GET/POST brand/profile
- GET ai/status, POST ai/generate

Permissions: media.view/upload/edit/delete/download/generate_ai/manage_brand/sync/publish, exposed through existing dynamic Super Admin permission catalog. Frontend disables unavailable actions; backend checks assigned business/location and each action. Platform scope remains existing business assignment architecture; tenant scope uses membership and assigned-location resolver.

Database: additive 20261212130000_module9_media_metadata adds nullable metadata JSONB and checksum to existing MediaAsset. Applied only to isolated loopback b2b_m7_p7_qa. Previously applied migrations unchanged.

Verification: backend build PASS, frontend build PASS (existing-size warning: main bundle >500kB), git diff --check PASS. 2/2 Module 9 tests PASS: isolated real PostgreSQL/Redis service workflow with upload/duplicate/filter/rename/category/brand/post-reference protection/demo publication/access checks; component browser at 390/768/1440 with unrestricted/restricted upload controls, no overflow, basic canvas transform/export. Browser uses mocked API responses, service fixture uses synthetic data; this is bounded demo verification, not full authenticated HTTP acceptance or production image-format validation. Bulk queue, editor and provider paths compile; no live AI or Google call. Logs and browser-checks.json retained here.

Limits: generation history in the UI is session-local for unavailable/demo attempts; successful AI provenance persists on the asset. Google remote downloads are not proxied; local asset downloads are supported. Image crop uses a centered crop slider, not a freehand crop box. Asset deletion removes library metadata while retaining local orphan bytes for demo simplicity. No production access, Neon migration, staging, commit, push, merge or deploy.
