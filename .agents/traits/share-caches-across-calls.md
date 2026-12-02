---
name: share-caches-across-calls
subject: Cache and memo construction
requirement: Construct caches or memos once and share them rather than constructing them inside a function or operation that runs on every call. Do not hand-build TTL or in-flight caches from a Map plus timestamps, timers or stored promises.
applicability: Application and library source only; exclude paths under test/ and files whose names contain .test. or .spec. Caches constructed once while building a layer, service make or module-level value and then shared are fine. Applies to Cache.make, Cache.makeWith, Effect.cached, Effect.cachedWithTTL and Maps used as memos.
purpose: Make caching effective across calls and avoid fragile custom cache coordination.
---
Adapted from K-Mistele/anti-slop, revision 13b020367525e8c6efe6cede8f387697b2a8d907; see [MIT license](../traits.LICENSE).
