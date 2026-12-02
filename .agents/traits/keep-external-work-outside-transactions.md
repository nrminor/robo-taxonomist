---
name: keep-external-work-outside-transactions
subject: Database transaction bodies
requirement: Keep HTTP, SDK and model-provider calls, message publication or sending, sleeps and backoff retries outside database transactions.
applicability: Application and library source only; exclude paths under test/ and files whose names contain .test. or .spec. Database-only reads and writes inside transactions are fine; external calls before a transaction starts or after it commits are outside this requirement.
purpose: Avoid holding transaction resources while waiting on external work.
---
Adapted from K-Mistele/anti-slop, revision 13b020367525e8c6efe6cede8f387697b2a8d907; see [MIT license](../traits.LICENSE).
