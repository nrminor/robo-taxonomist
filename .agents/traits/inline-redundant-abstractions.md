---
name: inline-redundant-abstractions
subject: Non-exported declarations that regroup or forward existing parts
requirement: Inline a type, interface, schema fragment, shared-fields object spread into other objects or schemas, or helper whose only job is to regroup, rename or forward fields or arguments when inlining its contents at its use would be at least as clear.
applicability: Application and library source only; exclude paths under test/ and files whose names contain .test. or .spec. Exclude exported declarations, declarations containing real logic such as branching, validation, decoding, error mapping or I/O, and names for domain concepts also used independently as parameter, return or stored types.
purpose: Keep indirection that adds meaning rather than obscuring straightforward code.
---
Adapted from K-Mistele/anti-slop, revision 13b020367525e8c6efe6cede8f387697b2a8d907; see [MIT license](../traits.LICENSE).
