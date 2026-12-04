---
name: test-observable-behavior
subject: Test cases and their assertions
requirement: Write each test so it can fail if the behavior named in its title is broken or removed. Assert an output, error or end state produced by the code under test rather than only self-constructed values, configured fake results or facts guaranteed by the type system. Do not rely solely on assertions inside a loop over a list that may be empty; tests with no assertions do not meet this requirement.
applicability: Test files only; paths under test/ or files whose names contain .test. or .spec. Applies to it, test, it.effect, it.live, it.prop and similar registrations.
purpose: Make tests detect regressions in the behavior they claim to cover.
---
Adapted from K-Mistele/anti-slop, revision 13b020367525e8c6efe6cede8f387697b2a8d907; see [MIT license](../traits.LICENSE).
