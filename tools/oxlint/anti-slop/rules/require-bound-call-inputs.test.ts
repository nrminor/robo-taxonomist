import { RuleTester } from "oxlint/plugins-dev";

import { requireBoundCallInputsRule } from "./require-bound-call-inputs.ts";

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } });

const error = { messageId: "bind" };

if (requireBoundCallInputsRule.meta?.fixable !== undefined) {
  throw new Error("The rule must not hoist expressions automatically.");
}

tester.run("anti-slop/require-bound-call-inputs", requireBoundCallInputsRule, {
  valid: [
    "f(value);",
    "f(() => new Error());",
    "f(function* () { yield* new E(); });",
    "Effect.gen(function* () { const x = yield* operation(); });",
    "function* task() { yield* new E(); }",
    "f(Type.make(value));",
    // Function bodies remain lexical boundaries even for immediately invoked functions.
    "f((() => new E())());",
    "f(class { field = new E(); method() { return new E(); } });",
    "(new E()).method();",
  ],
  invalid: [
    { code: "f(new Error());", errors: [error] },
    { code: "f({ nested: condition ? new E() : value });", errors: [error] },
    { code: "f(...[new E()]);", errors: [error] },
    { code: "function* task() { f(yield* effect); }", errors: [error] },
    { code: "f(() => g(new E()));", errors: [error] },
    { code: "new Wrapper(new E());", errors: [error] },
    { code: "f?.((new E() as unknown));", errors: [error] },
    { code: "f(class { static field = new E(); });", errors: [error] },
    { code: "f(class { [new E()]() {} });", errors: [error] },
    { code: "f(class { [new E()] = value; });", errors: [error] },
    { code: "f(class { static { new E(); } });", errors: [error] },
    { code: "f(class { method() { g(new E()); } });", errors: [error] },
    { code: "f((new E()).method());", errors: [error] },
  ],
});
