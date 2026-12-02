---
name: bound-and-filter-retries
subject: Effect and Stream retry policies
requirement: Bound retries by attempts or elapsed time and restrict retries to retryable failures, using a predicate or earlier error-channel narrowing.
applicability: Application and library source only; exclude paths under test/ and files whose names contain .test. or .spec. Exclude repeats of successful passes and policies already bounded and restricted to retryable errors. Applies to Effect.retry, Stream.retry, Effect.retryOrElse and similar operators.
purpose: Prevent indefinite retries and repeated attempts at permanent failures.
---
Adapted from K-Mistele/anti-slop, revision 13b020367525e8c6efe6cede8f387697b2a8d907; see [MIT license](../traits.LICENSE).
