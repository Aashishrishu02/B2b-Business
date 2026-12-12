# Running Content Studio demo

Run the existing backend with its configured local PostgreSQL and Redis/BullMQ, and the frontend normally. Keep the backend running for delayed jobs. The clock worker uses the existing queue connection, not a new service. Never point demo verification at production.

Create a post, submit, approve, then schedule in the selected business timezone (Asia/Kolkata by default). The Calendar tab shows upcoming posts. Scheduled cards offer reschedule and cancel. The worker records a clearly labelled demo publication; no Google request is sent. The dashboard refreshes every ten seconds.

Save brand settings, then configure Auto-Post frequency, sufficient preferred days, local time, timezone, categories, language and tone. Enable and save to start recurring generation. Manual mode has no recurring jobs and Generate Now creates a draft. Approval and Auto-Pilot create approval-queue posts. Generate Now remains available. Missing Gemini text credentials produce a failed generation-history entry and retain the next recurring run rather than fabricating content.

Grant actions through existing Super Admin access settings. Users need Posts View for Studio, and separate create/edit/delete/AI/images/media upload/approve/schedule/publish/manage-auto permissions. Tenant membership and assigned-location restrictions apply. Publishing is always demo publishing. Image generation remains unavailable until a real adapter is explicitly implemented/configured with approval.
