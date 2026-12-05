# 03 — Google Business Profile API Integration

## ⚠️ Verification status (important)

**Is document ke Google API details abhi VERIFIED NAHI hain.**

- `developers.google.com` sandbox network allowlist se blocked tha (`cowork-egress-blocked`), isliye official docs fetch nahi ho paye.
- Web search ne koi relevant Google documentation return nahi kiya (sirf Google homepage aur Wikipedia).
- Jo kuch yahan likha hai wo **model knowledge se hai, unverified**. Har claim ko official docs se confirm karna zaroori hai before implementation.
- Official links (verify karne ke liye): see section 10.

Labels:
- **[CONFIRMED-CODE]** — project code se verified.
- **[UNVERIFIED-MEMORY]** — Google API ke baare mein model knowledge; official doc se confirm karna hai.

---

## 1. Project ki current integration status (CONFIRMED-CODE)

| Item | Status | Evidence |
|---|---|---|
| `googleapis` npm package | Installed (^191.0.0) | `server/package.json` |
| Google OAuth route/controller | Not present | grep: no `google` route |
| Google API call code | Not present | `googleapis` import nahi mila |
| Env vars | Config placeholders | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` (optional in validation) |
| `GoogleAccount` model | Schema present | tokens `*Encrypted`, `scopes String[]`, `status` enum |
| `Location` model | Schema present | `googleLocationId`, `googleResourceName`, `googleAccountId` |
| `Review` model | Schema present | `googleReviewId`, `starRating`, `comment`, `publishedReply` |
| Frontend OAuth button | Disabled | `LocationsPage.tsx`: "Requires backend Google OAuth endpoint" |

---

## 2. Prerequisites [UNVERIFIED-MEMORY — official page: prereqs]

- Google Cloud project.
- Business Profile jo verified ho aur us account ke paas locations ka owner/manager access ho.
- Business Profile APIs ke liye **access request form** submit karna aur approval milna (approval se pehle quota effectively zero/unusable ho sakta hai — confirm karna).
- OAuth consent screen configure karna.

## 3. Setup steps [UNVERIFIED-MEMORY — basic-setup]

1. Google Cloud project banana.
2. Required APIs enable karna (naam aur list official doc se confirm karein).
3. OAuth consent screen.
4. OAuth 2.0 Client ID (Web application).
5. Redirect URI register karna (`GOOGLE_REDIRECT_URI` se match).

## 4. OAuth 2.0 [UNVERIFIED-MEMORY — implement-oauth]

- Scope (memory): `https://www.googleapis.com/auth/business.manage`. Confirm karein.
- Flow: authorization code flow. `access_type=offline` aur `prompt=consent` refresh token ke liye (confirm karein).
- Refresh token sirf pehli consent par milta hai (confirm karein) — isliye re-connect flow mein handle karna zaroori.
- Revocation: user Google account settings se access revoke kar sakta hai; `invalid_grant` error par `GoogleConnectionStatus.REAUTH_REQUIRED` set karna (project design).

## 5. API surfaces (Google ke naam aur endpoints — verify karne zaroori)

Memory se list (UNVERIFIED):

| Area | API (memory) | Purpose | Read | Write |
|---|---|---|---|---|
| Account management | My Business Account Management API (`mybusinessaccountmanagement`) | accounts list | Yes | No |
| Business information | My Business Business Information API (`mybusinessbusinessinformation`) | locations list/get/update | Yes | Yes (limited fields) |
| Reviews | Google My Business API v4 reviews (`mybusiness.googleapis.com/v4/.../reviews`) | list reviews, updateReply, deleteReply | Yes | Reply only |
| Performance | Business Profile Performance API (`businessprofileperformance`) | daily metrics time series | Yes | No |
| Notifications | Pub/Sub notification settings (memory) | review/location change events | Yes | Config |
| Local posts | Local Posts (v4 `localPosts`) — availability verify karna | create/list posts | Uncertain | Uncertain |

**Official doc link (official starting points, user-provided):**
- prereqs, basic-setup, implement-oauth, account-data, location-data, reviews reference, performance reference.

---

## 6. Field-wise matrix (Business Profile data)

Har field ke liye: API responsible, read/write support, restrictions. **Sab entries UNVERIFIED-MEMORY** jab tak official Business Information reference se match na ho.

| Field | Platform model mapping | Google API (memory) | Read | Write | Restriction (memory) |
|---|---|---|---|---|---|
| Business name | `Location.name` | Business Information | Yes | Limited (Google policy) | Name change Google review ke adhin |
| Description | — (not modeled) | Business Information | Yes | Yes | Length limit (verify) |
| Primary category | `Location.primaryCategory` | Business Information (categories) | Yes | Yes | Category id list (verify) |
| Address | `Location.address` | Business Information | Yes | Limited | Verification-dependent |
| Phone | — | Business Information | Yes | Yes | Verify |
| Website | — | Business Information | Yes | Yes | Verify |
| Opening hours | — | Business Information (regularHours) | Yes | Yes | Verify |
| Special hours | — | Business Information (specialHours) | Yes | Yes | Verify |
| Attributes | — | Business Information (attributes) | Yes | Yes | Per-category list (verify) |
| Services | — | Business Information | Yes | Yes | Verify |
| Business status | `Location.isActive` (platform flag, not Google status) | Business Information (openInfo) | Yes | Limited | Verify |
| Photos / videos | — | Media API (v4 media) | Yes | Yes | Quota/size (verify) |
| Posts | — | Local Posts (v4) | Uncertain | Uncertain | Availability verify |

**Important:** Platform ke `Location.isActive` ko Google ka "business status" na samjhein. Ye platform ka internal flag hai.

---

## 7. Reviews API [UNVERIFIED-MEMORY]

- List reviews, get review, update reply, delete reply.
- Review fields (memory): `reviewId`, `reviewer`, `starRating` (enum ONE–FIVE), `comment`, `createTime`, `updateTime`, `reviewReply` (comment, updateTime).
- Platform mapping: `starRating` → `Review.starRating` (int 1–5; enum string ko number mein convert karna), `reviewId` → `Review.googleReviewId`, `reviewReply.comment` → `Review.publishedReply`.
- **Reply publish** Google ko reply post karta hai — ye external side-effect hai, isliye outbox pattern use hona chahiye.

## 8. Performance API [UNVERIFIED-MEMORY]

- Daily metrics time series (single metric) aur multi-metric fetch.
- Metrics (memory): search impressions (desktop/mobile), maps views, calls, website clicks, direction requests, bookings. Exact enum names official reference se copy karne hain.
- Ye data Google provide karta hai. Platform ka "average rating", "unanswered count", "review trend" internally calculate hota hai (Reviews table se) — Google ka metric nahi.

## 9. Quotas, limits, access blockers

| Blocker | Impact | Status |
|---|---|---|
| Access approval pending | API calls fail / quota 0 | Unknown — check Google Cloud console |
| Quota limits | Rate limit exceed → 429 | Verify official quota page |
| OAuth consent "testing" mode | Only test users; refresh token 7 din mein expire (memory) | Verify |
| Sensitive scope verification | Public app ke liye Google verification process | Verify |

## 10. Features NOT available through official Google APIs (memory — verify)

- Google Maps ranking / local pack position (direct API nahi).
- AI visibility metrics (Google se direct nahi).
- Competitor data.
- Review "helpful" votes / removal request (limited).
- Reliable bulk "create hundreds of posts" (policy restricted — verify).

Ye features competitor (GMBapi) mein claim hote hain — doc 07 mein dekhein; hum inhe "not verified" maante hain.

## 11. Official documentation links

- https://developers.google.com/my-business/content/prereqs
- https://developers.google.com/my-business/content/basic-setup
- https://developers.google.com/my-business/content/implement-oauth
- https://developers.google.com/my-business/content/account-data
- https://developers.google.com/my-business/content/location-data
- https://developers.google.com/my-business/reference/rest/v4/accounts.locations.reviews
- https://developers.google.com/my-business/reference/performance/rest

**Action item:** In links ko browser mein khol kar har UNVERIFIED claim ko confirm karein aur "Verified on <date> from <url>" likhein.

## 12. Assumptions (explicit)
- Test Google account ke paas kam se kam ek verified GBP location hai (user ne bataya hai).
- API access approval status unknown hai.
- Google docs se confirm hone tak koi endpoint code mein hardcode na karein.
