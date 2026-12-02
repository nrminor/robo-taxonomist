import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

function isInvocationInput(node: ESTree.Node): boolean {
  let child = node;
  let parent: ESTree.Node | null = node.parent;

  while (parent !== null) {
    if (
      parent.type === "ArrowFunctionExpression" ||
      parent.type === "FunctionExpression" ||
      parent.type === "FunctionDeclaration"
    )
      return false;

    if (parent.type === "PropertyDefinition" && !parent.static && parent.value === child) {
      return false;
    }

    if (parent.type === "CallExpression" || parent.type === "NewExpression") {
      if (parent.arguments.some((argument) => argument === child)) return true;
    }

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
      bind: "Bind this value to a descriptive local before passing it to the invocation.",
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
