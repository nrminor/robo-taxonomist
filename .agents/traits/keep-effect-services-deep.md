---
name: keep-effect-services-deep
subject: Public operations of Effect services, their make effects and implementing layers
requirement: A public service operation must do more than call one method on one dependency and return its result unchanged. Do not expose HTTP or SDK clients, database rows or query-builder types, connections, tokens or credentials in public operation inputs or outputs.
applicability: Application and library source only; exclude paths under test/ and files whose names contain .test. or .spec. Exclude non-exported adapter helpers. Validation, authorization, decoding, mapping to domain types, error narrowing, caching, retries or orchestration of multiple calls are substantive; a span or log alone is not.
purpose: Keep service interfaces domain-facing and useful.
---
Adapted from K-Mistele/anti-slop, revision 13b020367525e8c6efe6cede8f387697b2a8d907; see [MIT license](../traits.LICENSE).
