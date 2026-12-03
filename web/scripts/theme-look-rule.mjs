const CLASS_WRITES = new Set(["add", "remove", "toggle"])

function propertyName(node) {
  if (!node.computed) return node.property.name
  return node.property.type === "Literal" ? node.property.value : undefined
}

export const themeLook = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      onlyLook: "themeLook from \"@/utils/themeLook\" says which look a theme shows in a mode, with the colors of that look. Ask it, and leave onlyLook to that module.",
      darkClass: "The theme code in \"@/utils/theme\" sets the dark class, from themeLook in \"@/utils/themeLook\". A theme that is always dark or always light says so in its file with \"@darkOnly: true\" or \"@lightOnly: true\" (internal/themes/AGENTS.md).",
    },
  },
  create(context) {
    return {
      MemberExpression(node) {
        if (propertyName(node) === "onlyLook") context.report({ node: node.property, messageId: "onlyLook" })
      },
      "ObjectPattern > Property"(node) {
        if (!node.computed && node.key.type === "Identifier" && node.key.name === "onlyLook") {
          context.report({ node: node.key, messageId: "onlyLook" })
        }
      },
      CallExpression(node) {
        const callee = node.callee
        if (callee.type !== "MemberExpression" || !CLASS_WRITES.has(propertyName(callee))) return
        if (callee.object.type !== "MemberExpression" || propertyName(callee.object) !== "classList") return
        if (node.arguments.some((argument) => argument.type === "Literal" && argument.value === "dark")) {
          context.report({ node, messageId: "darkClass" })
        }
      },
    }
  },
}
