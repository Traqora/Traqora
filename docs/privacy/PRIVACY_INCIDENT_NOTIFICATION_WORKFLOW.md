# Privacy Incident Notification Workflow

Operational workflow for triaging, documenting, approving, and notifying regulators and travelers of personal-data incidents on Traqora.

---

## 1. Incident Ownership & Roles

| Role | Responsibility |
| --- | --- |
| **Security Incident Commander (IC)** | Contains the technical incident, preserves immutable logs, and coordinates engineering triage. |
| **Privacy Lead / Data Protection Officer (DPO)** | Evaluates personal-data impact, determines statutory notification triggers, and owns regulatory filings. |
| **Legal Counsel** | Reviews jurisdiction-specific obligations (GDPR, UK GDPR, CCPA/CPRA, NDPA) and signs off on external notices. |
| **Communications / Support Lead** | Drafts plain-language traveler notices and prepares support remediation guidance. |

---

## 2. Decision Evidence Checklist

Before closing or escalating an incident, record the following evidence in the restricted incident ticket:
1. Discovery timestamp (`detectedAt`) and incident window (`startedAt` – `containedAt`).
2. Affected systems/tables (e.g., `Passenger`, `TravelDocument`, supplier integrations) and whether affected fields were encrypted at rest (`AES-256-GCM`) with uncompromised keys.
3. Categories and estimated count of affected travelers and jurisdictions.
4. Root cause, containment actions, and verification that unauthorized access has ceased.
5. Formal DPO + Legal risk determination (`notifiable_regulator`, `notifiable_travelers`, or `non_notifiable` with rationale).

---

## 3. Statutory Notification Deadlines

| Jurisdiction / Audience | Trigger | Deadline |
| --- | --- | --- |
| **EU / EEA Supervisory Authority (GDPR Art. 33)** | Personal data breach unless unlikely to result in risk to rights/freedoms | **Within 72 hours** of becoming aware |
| **UK ICO (UK GDPR)** | Personal data breach posing risk to individuals | **Within 72 hours** of becoming aware |
| **Nigeria NDPC (NDPA 2023)** | High-risk personal data breach | **Within 72 hours** of becoming aware |
| **Affected Travelers (GDPR Art. 34 / State Breach Laws)** | High risk to rights and freedoms (e.g., unencrypted PII or travel documents exposed) | **Without undue delay** upon containment & approval |

---

## 4. Customer Communication Approval Steps

1. **Drafting:** Communications Lead drafts traveler notice containing incident summary, exposed data categories, remediation actions taken, traveler protective steps, and dedicated DPO contact.
2. **Technical Accuracy Sign-Off:** Incident Commander verifies technical facts and timeline.
3. **Privacy & Legal Approval:** Both DPO and Legal Counsel explicitly approve the final copy prior to dispatch.
4. **Dispatch & Audit Record:** Send via transactional channel (`SendGrid`) and archive approval timestamps, recipient scope, and notice text in the tamper-evident security audit log (`packages/backend/src/services/securityAuditRetention.ts`).
