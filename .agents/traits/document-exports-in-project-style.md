---
name: document-exports-in-project-style
subject: JSDoc for exported symbols
requirement: Every exported symbol must have a JSDoc docstring at its
  declaration or re-export. Explain what callers need to know in simple technical
  English. Follow the documentation conventions of the relevant package and API.
  Distinguish published library exports from exports used between application
  modules. A TypeScript export alone does not make a symbol part of the published
  API. Require tags only where that API's documentation conventions require them.
  Add examples when they explain meaningful caller behavior or constraints;
  do not require an example merely because a symbol is exported.
  Preserve the original introduction version when moving an existing export.
  Use supported imports and realistic calls in examples. Before handing off
  new or changed export documentation, have a separate agent compare it with
  nearby docstrings and review the prose, tags, and examples. Self-review does
  not count.
purpose: Help readers understand what each export does and how to use it without
  having to read its implementation.
---
