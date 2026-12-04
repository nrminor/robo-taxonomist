import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

function isImmediatelyInvoked(node: ESTree.ArrowFunctionExpression | ESTree.Function): boolean {
  let child: ESTree.Node = node;
  let parent = child.parent;

  while (
    parent !== null &&
    (parent.type === "ParenthesizedExpression" ||
      parent.type === "TSAsExpression" ||
      parent.type === "TSTypeAssertion" ||
      parent.type === "TSSatisfiesExpression" ||
      parent.type === "TSNonNullExpression" ||
      parent.type === "TSInstantiationExpression") &&
    parent.expression === child
  ) {
    child = parent;
    parent = parent.parent;
  }

  return (
    (parent?.type === "CallExpression" && parent.callee === child) ||
    (parent?.type === "TaggedTemplateExpression" && parent.tag === child)
  );
}

function isInvocationInput(node: ESTree.Node): boolean {
  let child = node;
  let parent: ESTree.Node | null = node.parent;

  while (parent !== null) {
    if (
      parent.type === "FunctionDeclaration" ||
      ((parent.type === "ArrowFunctionExpression" || parent.type === "FunctionExpression") &&
        (!isImmediatelyInvoked(parent) ||
          ((parent.generator || parent.async) && parent.body === child)))
    )
      return false;

    if (parent.type === "PropertyDefinition" && !parent.static && parent.value === child) {
      return false;
    }

    if (parent.type === "CallExpression" || parent.type === "NewExpression") {
      if (parent.arguments.some((argument) => argument === child)) return true;
    }

    if (parent.type === "TaggedTemplateExpression" && parent.quasi === child) return true;

    child = parent;
    parent = parent.parent;
  }

  return false;
}

/** Require constructed and yielded invocation inputs to be named beforehand. */
export const requireBoundCallInputsRule = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Bind constructed or yielded call inputs to descriptive locals." },
    messages: {
      bind: "Bind this constructed or yielded value to a descriptive local before evaluating it within an invocation input.",
    },
  },
  createOnce(context) {
    return {
      NewExpression(node) {
        if (isInvocationInput(node)) context.report({ node, messageId: "bind" });
      },
      YieldExpression(node) {
        if (isInvocationInput(node)) context.report({ node, messageId: "bind" });
      },
    };
  },
});
