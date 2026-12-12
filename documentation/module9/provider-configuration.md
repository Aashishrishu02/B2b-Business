# Image provider configuration

Disabled by default. The reusable adapter uses the already installed @google/genai SDK; no new paid service dependency was installed.

Exact variables:
- IMAGE_GENERATION_ENABLED=true — explicitly enables image calls.
- GEMINI_IMAGE_API_KEY — separate image-provider key.
- GEMINI_IMAGE_MODEL — explicit image-capable model available to that key/project. No default is assumed.

All three are required. Existing GEMINI_API_KEY / GEMINI_MODEL configure text only and are not reused implicitly. Do not enable or press Generate against a real provider without approval for billable requests. No billable image request was made in this implementation.

Adapter sends generateContent with IMAGE/TEXT response modalities and 1:1 or 16:9 aspect ratio, validates that inline image output exists, and persists successful output in the existing media asset library. It never reports unavailable/demo output as real generation. Check model capability/availability in the provider console before configuring; model access is account dependent. Brand colors and instructions are sent as prompt context; logo binary conditioning is not yet implemented. Provider documentation lookup was unavailable in this execution; adapter compiles against the installed SDK but requires an explicitly authorized real-provider smoke test when configured.
