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
    "f((() => () => new E())());",
    "f((() => consume(() => new E()))());",
    "f((function* () { yield new E(); })());",
    "f((async () => { await ready; return new E(); })());",
    "f((async () => new E())());",
    "f((async function* () { yield new E(); })());",
    "f((async () => { const result = await ready; return new E(); })());",
    "f((async () => { const error = new E(); await ready; return error; })());",
    "f((async () => { await new E(); })());",
    "f((async () => { if (condition) await ready; return new E(); })());",
    "f((async () => { await ready; return (() => new E())(); })());",
    "f(function* (x = new E()) {});",
    "f((function* () { yield new E(); })``);",
    "tag`${value}`;",
    "tag`${() => new E()}`;",
    "const error = new E(); tag`${error}`;",
    "const error = new E(); f((() => error)());",
    "(() => new E())();",
    "f(makeError());",
    "f(function* () { yield* new E(); });",
    "Effect.gen(function* () { const x = yield* operation(); });",
    "function* task() { yield* new E(); }",
    "f(Type.make(value));",
    "f(class { field = new E(); method() { return new E(); } });",
    "(new E()).method();",
  ],
  invalid: [
    { code: "f((async (x = new E()) => x)());", errors: [error] },
    { code: "f((async function (x = new E()) { return x; })());", errors: [error] },
    { code: "f((async function* (x = new E()) { yield x; })());", errors: [error] },
    { code: "f((async () => g(new E()))());", errors: [error] },
    { code: "f((function* (x = new E()) {})());", errors: [error] },
    { code: "f((function* (x = new E()) {})``);", errors: [error] },
    { code: "tag`${new E()}`;", errors: [error] },
    { code: "tag`${g(new E())}`;", errors: [error] },
    { code: "f((function () { return new E(); })``);", errors: [error] },
    { code: "f(((() => new E()) as () => E)``);", errors: [error] },
    { code: "f((async () => { await ready; return g(new E()); })());", errors: [error] },
    { code: "f((async () => { await ready; return tag`${new E()}`; })());", errors: [error] },
    { code: "f((() => new E())());", errors: [error] },
    { code: "f((function () { return new E(); })());", errors: [error] },
    { code: "f((() => new E())?.());", errors: [error] },
    { code: "f(((() => new E()) as () => E)());", errors: [error] },
    { code: "f(((() => new E()) satisfies () => E)!());", errors: [error] },
    { code: "f((<T,>() => new E())<string>());", errors: [error] },
    { code: "f((() => (() => new E())())());", errors: [error] },
    { code: "f(() => (() => g(new E()))());", errors: [error] },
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
