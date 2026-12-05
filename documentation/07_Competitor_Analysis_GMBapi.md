# 07 — Competitor Analysis: GMBapi

**Scope:** Product reference ke liye. Hum GMBapi ke branding ya content copy nahi kar rahe.
**Verification note:** GMBapi website (gmbapi.com) is session mein fetch nahi ho payi (network allowlist block). Neeche GMBapi ki capabilities **unverified** hain — "claimed" maani jayein jab tak unhe khud site par confirm na karein. Hamare "Current implementation" column doc 08 par based hai (verified).

---

## 1. Comparison table

| Feature | GMBapi (claimed — verify) | Our Planned Platform | Current Implementation (verified) | Gap |
|---|---|---|---|---|
| Multiple location management | Claimed | Yes — combined + per-location | Location model + list UI placeholder; no sync | High |
| Reviews aggregation | Claimed | Yes — central list, filters | Model only; UI placeholder | High |
| AI replies | Claimed | Hybrid (auto for 4–5⭐ with policy; approval for 1–3⭐) | Gemini SDK installed; no code | High |
| Bulk operations | Claimed | Planned (bulk reply/post where API allows) | None | High |
| Content / posts | Claimed | Planned (verify API) | None | High |
| Analytics | Claimed | Internal metrics + Google performance | Usage metrics only; AnalyticsPage UI placeholder | High |
| Local ranking | Claimed | Not planned (no official API — verify) | None | Out of scope candidate |
| AI visibility | Claimed | Not planned initially | None | Out of scope candidate |
| Team management | Claimed | Owner/Admin/Manager/Staff/Viewer | ✅ Membership APIs + roles | Low (verify UI) |
| White-label | Claimed | Future (📝) | None | Medium |
| Subscription model | Claimed | Starter/Growth/Business/Enterprise | ✅ Plan + Subscription + limits in DB; no payment gateway | Medium (billing) |

## 2. Key differences to note for senior
1. **Our advantage (planned):** Tenant isolation aur policy-gated AI (negative reviews kabhi auto-publish nahi) — ye design mein hai.
2. **Our gap:** Core GBP data pipeline (OAuth → sync → reviews) abhi nahi bana. Competitor ke saath parity ke liye ye sabse bada gap hai.
3. **Risk:** "Local ranking" aur "AI visibility" claims ko hum verified Google API se nahi de sakte — ye product claims avoid karne chahiye jab tak data source na ho.

## 3. Recommendations
- Pehle core (Phase 1–3 of doc 05) — competitor features baad mein.
- Bulk aur posts ko API availability verify hone ke baad hi commit karein.
- GMBapi ki exact pricing/feature list site par verify karke update karein.

## 4. Sources
- https://gmbapi.com/ (not fetched — verify manually)
- https://gmbapi.com/our-offer/ (not fetched — verify manually)
