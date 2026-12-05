const mediaQueryModule = /(^|\/)useMediaQuery(\.ts)?$/
const mockMethods = new Set(["mock", "doMock"])

function staticString(node) {
  if (!node) return undefined
  if (node.type === "Literal" && typeof node.value === "string") return node.value
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) return node.quasis[0]?.value.cooked
  return undefined
}

function callsIdentifier(node, name) {
  if (!node || typeof node !== "object") return false
  if (node.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === name) {
    return true
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent") continue
    if (Array.isArray(value)) {
      if (value.some(item => callsIdentifier(item, name))) return true
    } else if (value && typeof value === "object" && value.type) {
      if (callsIdentifier(value, name)) return true
    }
  }
  return false
}

function usesImportOriginal(factory) {
  if (!factory || (factory.type !== "ArrowFunctionExpression" && factory.type !== "FunctionExpression")) {
    return false
  }
  const firstParam = factory.params[0]
  if (!firstParam || firstParam.type !== "Identifier") return false
  return callsIdentifier(factory.body, firstParam.name)
}

export const noPartialMediaQueryMock = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      partialMock: "Do not partially mock @/hooks/useMediaQuery without importOriginal — it wipes out the other media-query hooks and constants. Use stubPhone from \"@/test/stubPhone\", or spread await importOriginal<typeof import(\"@/hooks/useMediaQuery\")>().",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const callee = node.callee
        if (callee.type !== "MemberExpression" || callee.computed) return
        if (callee.object.type !== "Identifier" || callee.object.name !== "vi") return
        if (callee.property.type !== "Identifier" || !mockMethods.has(callee.property.name)) return

        const moduleName = staticString(node.arguments[0])
        if (!moduleName || !mediaQueryModule.test(moduleName)) return

        if (!usesImportOriginal(node.arguments[1])) {
          context.report({ node, messageId: "partialMock" })
        }
      },
    }
  },
}
