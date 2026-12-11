const DB_METHODS = new Set(["run", "get", "all", "exec", "query", "execute"]);
const MESSAGE =
  "Never capture a root SQL executor inside a uow.run transaction callback; use the transaction executor parameter instead.";

function memberPath(node) {
  if (!node) return null;
  if (node.type === "Identifier") return node.name;
  if (node.type === "ThisExpression") return "this";
  if (node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier") {
    const base = memberPath(node.object);
    return base ? `${base}.${node.property.name}` : null;
  }
  return null;
}

function uowOwner(node) {
  const { callee } = node;
  if (callee.type !== "MemberExpression" || callee.computed) return undefined;
  if (callee.property.type !== "Identifier" || callee.property.name !== "run") return undefined;
  const obj = callee.object;
  if (obj.type === "Identifier" && obj.name === "uow") return null;
  if (obj.type === "MemberExpression" && !obj.computed && obj.property.type === "Identifier" && obj.property.name === "uow") {
    return memberPath(obj.object);
  }
  return undefined;
}

function txParamName(fn) {
  const first = fn.params?.[0];
  return first?.type === "Identifier" ? first.name : null;
}

export default {
  meta: {
    type: "problem",
    docs: { description: "Disallow calling a captured root .db executor inside a uow.run transaction callback." },
  },
  create(context) {
    const txStack = [];

    const enterFn = (node) => {
      const parent = node.parent;
      if (parent?.type !== "CallExpression" || parent.arguments[0] !== node) return;
      const owner = uowOwner(parent);
      if (owner !== undefined) {
        txStack.push({ node, owner, txName: txParamName(node), rebound: new Set() });
      }
    };
    const exitFn = (node) => {
      if (txStack.length > 0 && txStack[txStack.length - 1].node === node) {
        txStack.pop();
      }
    };

    return {
      ArrowFunctionExpression: enterFn,
      "ArrowFunctionExpression:exit": exitFn,
      FunctionExpression: enterFn,
      "FunctionExpression:exit": exitFn,
      VariableDeclarator(node) {
        if (txStack.length === 0 || node.id.type !== "Identifier" || node.init?.type !== "ObjectExpression") return;
        const current = txStack[txStack.length - 1];
        if (!current.txName) return;
        for (const prop of node.init.properties) {
          if (
            prop.type === "Property" &&
            !prop.computed &&
            prop.key.type === "Identifier" &&
            prop.key.name === "db" &&
            prop.value.type === "Identifier" &&
            prop.value.name === current.txName
          ) {
            current.rebound.add(node.id.name);
          }
        }
      },
      CallExpression(node) {
        if (txStack.length === 0) return;
        const { callee } = node;
        if (callee.type !== "MemberExpression" || callee.computed || callee.property.type !== "Identifier") return;
        if (!DB_METHODS.has(callee.property.name)) return;
        const receiver = callee.object;

        if (receiver.type === "Identifier" && receiver.name === "db") {
          const isParam = txStack.some((frame) => frame.txName === "db");
          if (!isParam) context.report({ node, message: MESSAGE });
          return;
        }
        if (
          receiver.type === "MemberExpression" &&
          !receiver.computed &&
          receiver.property.type === "Identifier" &&
          receiver.property.name === "db"
        ) {
          if (
            receiver.object.type === "Identifier" &&
            txStack.some((frame) => frame.rebound.has(receiver.object.name))
          ) {
            return;
          }
          const dbOwner = memberPath(receiver.object);
          const conflicts = txStack.some((frame) => frame.owner === null || dbOwner === null || frame.owner === dbOwner);
          if (conflicts) context.report({ node, message: MESSAGE });
        }
      },
    };
  },
};
