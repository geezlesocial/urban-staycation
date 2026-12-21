# First business owner

**Current state — BLOCKED BY EXTERNAL CONFIGURATION.** There is no public promotion button. The first signup is an ordinary customer. No owner was assigned during this work.

## What the owner does

1. Establish who controls Lovable and the recovery email for the business. Ask the operator to complete the [managed authorization requirements](SECURITY_REVIEW.md) and demonstrate them on an isolated copy. Keep live privileged grants disabled until that happens.
2. Register normally using a business-controlled email. Follow the verification link. Sign in again, open Account → Profile, and enroll an authenticator on a device you control. Scan the setup QR privately and enter its current code. Never send passwords, codes, QR images, links or keys to an operator.
3. Confirm the business identity and intended email with the operator over a separate trusted channel. Agree on a recovery contact. Treat messages asking for codes as suspicious.

## Operator procedure after the gates pass

1. In the managed Auth directory locate exactly one active, non-anonymous user. Verify the confirmed email timestamp, UUID, provider identity, recent successful MFA and business authorization. Compare the UUID and email with the owner in the independent session. Ignore profile names and signup metadata.
2. Check global owner count. If one already exists, use that owner's MFA-protected invitation flow after it has been implemented. If the count is uncertain, pause and investigate. Never use the bootstrap operation for a replacement.
3. Through the managed operator console use the **proposed operator-only bootstrap transaction** specified in the security review with the verified UUID and audit ticket. It must lock, recheck identity and zero owners, insert exactly one global owner row with a null property, append the audit event and revoke prior sessions. This operation does not exist yet. Do not substitute a manual role insert, a public signup trigger or a browser service credential.
4. Verify exactly one global owner, no duplicate grant, one matching audit entry and rejection of a second bootstrap. Require STAFF_REQUIRE_MFA=true after MFA availability and recovery are proven. Confirm the former session cannot use privileged API or Realtime access.
5. Ask the owner to sign in afresh, finish the authenticator challenge on Profile, and visit /admin/security. Check the identity, owner count and MFA state. Verify access to the desk and denial for a separate customer. Confirm property-scoped staff cannot see unrelated data. Retain the evidence without personal data.
6. Establish a second independently verified recovery owner through the audited grant flow once available. Test last-owner protection and recovery on staging. On an incorrect grant, freeze privileged operations, revoke sessions and use managed recovery. Never remove the only owner or share an account.
