const textAttributes = new Set(["alt", "content", "description", "heading", "label", "placeholder", "subtitle", "text", "title", "tooltip", "tooltipContent"])
const brandProperty = /^__@sensitive@\d+$/
const labels = {
  torrentName: "torrent name",
  hash: "torrent hash",
  tracker: "tracker",
  trackerMessage: "tracker message",
  savePath: "save path",
  filePath: "file path",
  category: "category",
  tag: "tag",
  tags: "tag list",
  comment: "torrent comment",
  createdBy: "created-by value",
  peerAddress: "peer address",
  reason: "failure message",
}

const translateName = /^t([A-Z]\w*)?$/

function isTranslateCall(node) {
  const callee = node.callee
  if (callee.type === "Identifier") return translateName.test(callee.name)
  return callee.type === "MemberExpression" && !callee.computed && translateName.test(callee.property.name)
}

const stringTransforms = new Set(["at", "charAt", "normalize", "padEnd", "padStart", "replace", "replaceAll", "slice", "substr", "substring", "toLocaleLowerCase", "toLocaleUpperCase", "toLowerCase", "toUpperCase", "trim", "trimEnd", "trimStart"])

function isStringTransform(node) {
  const callee = node.callee
  return callee.type === "MemberExpression" && !callee.computed && stringTransforms.has(callee.property.name)
}

function isToastCall(node) {
  const callee = node.callee
  if (callee.type === "Identifier") return callee.name === "toast"
  return callee.type === "MemberExpression" && callee.object.type === "Identifier" && callee.object.name === "toast"
}

export const incognitoScreen = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      shown: "A {{label}} shows on screen even with Incognito mode on. Show it through useIncognito from \"@/lib/incognito\": incognito.{{kind}}(…). A value that goes to the clipboard or to a file keeps the real value.",
    },
  },
  create(context) {
    const services = context.sourceCode.parserServices
    if (!services?.program) {
      throw new Error("qui/incognito-screen reads types. Give its files parserOptions.projectService.")
    }
    const checker = services.program.getTypeChecker()

    function brandOf(type) {
      if (type.isUnion()) {
        for (const member of type.types) {
          const kind = brandOf(member)
          if (kind) return kind
        }
        return undefined
      }
      if (checker.isArrayType(type)) {
        return brandOf(checker.getTypeArguments(type)[0])
      }
      if (!type.isIntersection()) return undefined
      for (const property of checker.getPropertiesOfType(type)) {
        if (!brandProperty.test(property.escapedName)) continue
        const brand = checker.getTypeOfSymbol(property)
        for (const member of brand.isUnion() ? brand.types : [brand]) {
          if (member.isStringLiteral()) return member.value
        }
      }
      return undefined
    }

    function check(node) {
      switch (node.type) {
        case "JSXEmptyExpression":
        case "Literal":
          return
        case "TemplateLiteral":
          node.expressions.forEach(check)
          return
        case "BinaryExpression":
          if (node.operator === "+") {
            check(node.left)
            check(node.right)
          }
          return
        case "LogicalExpression":
          if (node.operator !== "&&") check(node.left)
          check(node.right)
          return
        case "ConditionalExpression":
          check(node.consequent)
          check(node.alternate)
          return
        case "ChainExpression":
        case "TSNonNullExpression":
        case "TSAsExpression":
        case "TSSatisfiesExpression":
          check(node.expression)
          return
        case "ObjectExpression":
          for (const property of node.properties) {
            if (property.type === "Property") check(property.value)
          }
          return
        case "CallExpression":
          if (isTranslateCall(node)) {
            node.arguments.slice(1).forEach(check)
            return
          }
          if (isStringTransform(node)) {
            check(node.callee.object)
            node.arguments.slice(1).forEach(check)
            return
          }
      }
      const kind = brandOf(services.getTypeAtLocation(node))
      if (kind) context.report({ node, messageId: "shown", data: { kind, label: labels[kind] ?? kind } })
    }

    return {
      JSXExpressionContainer(node) {
        const parent = node.parent
        if (parent.type === "JSXElement" || parent.type === "JSXFragment") {
          check(node.expression)
        }
        if (parent.type === "JSXAttribute" && parent.name.type === "JSXIdentifier" && textAttributes.has(parent.name.name)) {
          check(node.expression)
        }
      },
      CallExpression(node) {
        if (isToastCall(node)) node.arguments.forEach(check)
      },
    }
  },
}
