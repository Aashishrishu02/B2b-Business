# Google Business Profile Third-Party & Multi-Tenant Compliance Audit

## 1. Unresolved Google Third-Party & Project-Ownership Policy Questions

Before implementing multi-project Cloud routing or supplemental Cloud projects, the following policy questions remain unresolved and require official confirmation from Google Business Profile API Support:

1. **Shared SaaS Cloud Project vs. Agency/Client Supplemental Projects (`projects/876435649921`)**  
   - Google's Business Profile APIs Policies forbid allowing unapproved third parties or end-clients to piggyback on another developer's Cloud project to bypass GBP API vetting, and hold the project owner solely accountable for all traffic.
   - Public documentation does not unambiguously clarify whether one Google-approved SaaS Cloud project can legally serve both direct `BUSINESS` tenants and `AGENCY` tenants under OAuth 2.0, or when verified agency partners must configure separate approved Google Cloud credentials.
   - **Current stance:** The backend uses a single SaaS OAuth project boundary with `GoogleConnection.projectOwnershipNote` recording compliance status, **does not** force end-clients to create Cloud projects, and **does not** implement any proxy or quota-bypass workaround.

2. **Automated Reply Publishing (`ReplyMode.AUTO_PILOT`)**  
   - Existing `Location.replyMode` / `autoPilotEnabled` columns are preserved from the foundation schema, but unsupervised GBP write automation is not executed. Review reply publishing enforces explicit user attribution (`consentConfirmedByUserId`, `consentConfirmedAt`, and `consentConfirmed !== false`).

---

## 2. Implemented Policy Safeguards

- **Authorization Models (`GoogleAuthModel`)**: Supports `OWNER_OAUTH` (direct business owner OAuth 2.0 authorization) and `AGENCY_MANAGER` (agency manager Google account OAuth 2.0 authorization) without collecting or storing Google passwords.
- **30-Calendar-Day Content Retention (`GbpRetentionService`)**: Every sync to `Location`, `Review`, `BusinessMedia`, `BusinessPost`, and `LocationPerformance` stamps `contentCachedAt` and `retentionExpiresAt = contentCachedAt + 30 days`. Exposed via `GET /api/v1/google/retention-audit` and `POST /api/v1/google/retention-audit/purge`.
- **7-Business-Day Client Disassociation SLA (`AgencyClientsService.disconnectClient`)**: Revokes linked Google OAuth tokens via Google's revocation endpoint, marks connections and accounts `DISCONNECTED`, deactivates `LocationAssignment` and `ClientMembership` records, records offboarding SLA timestamps (`offboardingDueAt`), and scrubs/purges cached GBP API content while preserving internal `AuditLog` and `GoogleRetentionAudit` records.
