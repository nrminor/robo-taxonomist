---
name: classify-http-status-before-decoding
subject: HTTP response status checks and body reads
requirement: Check or classify the response status before decoding a success schema or parsing JSON, and read a response body at most once.
applicability: Application and library source only; exclude paths under test/ and files whose names contain .test. or .spec. Responses already checked with filterStatusOk or a status match, including those from a client piped through filterStatusOk, are status-checked. Decoding a separate error schema only for non-success statuses is fine.
purpose: Distinguish failed responses from successful payloads and avoid consuming a body twice.
---
Adapted from K-Mistele/anti-slop, revision 13b020367525e8c6efe6cede8f387697b2a8d907; see [MIT license](../traits.LICENSE).
