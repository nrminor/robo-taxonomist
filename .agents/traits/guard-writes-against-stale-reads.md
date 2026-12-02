---
name: guard-writes-against-stale-reads
subject: Database writes conditional on a prior row read
requirement: When a separate read of a row state or existence determines an insert or update of that row, protect the write with a conditional update guarded by expected state, an upsert or onConflict, a row lock such as SELECT FOR UPDATE, or a unique-claim check on affected-row count.
applicability: Application and library source only; exclude paths under test/ and files whose names contain .test. or .spec. Exclude reads used only for a response when the write does not depend on them.
purpose: Prevent concurrent changes from invalidating the decision between read and write.
---
Adapted from K-Mistele/anti-slop, revision 13b020367525e8c6efe6cede8f387697b2a8d907; see [MIT license](../traits.LICENSE).
