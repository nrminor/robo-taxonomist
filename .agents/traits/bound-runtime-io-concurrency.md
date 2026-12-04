---
name: bound-runtime-io-concurrency
subject: Concurrent Effect and Stream operations over runtime-sized collections
requirement: For I/O per item in a collection whose size is known only at runtime, use bounded concurrency rather than unbounded concurrency or a value derived from collection length.
applicability: Application and library source only; exclude paths under test/ and files whose names contain .test. or .spec. Exclude fixed literal tuples or records of effects, fixed numeric concurrency, and omitted concurrency when the operation consequently runs sequentially. Applies to Effect.forEach, Effect.all, Stream.mapEffect and similar operators.
purpose: Keep runtime-sized workloads from creating uncontrolled concurrent I/O.
---
Adapted from K-Mistele/anti-slop, revision 13b020367525e8c6efe6cede8f387697b2a8d907; see [MIT license](../traits.LICENSE).
