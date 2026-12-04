---
name: capture-unexpected-recovered-errors
subject: Effect failures recovered into successful values
requirement: When recovery turns an unexpected failure into void, a default or a fallback success, log or report the error in the handler or in an earlier tapError in the same pipeline.
applicability: Application and library source only; exclude paths under test/ and files whose names contain .test. or .spec. Exclude expected domain outcomes such as NotFound, AlreadyExists or validation failure, and handlers that fail again with another error. Applies to catchTag, catchTags, catch, catchAll, catchCause, orElse, orElseSucceed, ignore and similar recovery.
purpose: Keep unexpected failures observable when recovery hides them from callers.
---
Adapted from K-Mistele/anti-slop, revision 13b020367525e8c6efe6cede8f387697b2a8d907; see [MIT license](../traits.LICENSE).
