const keyEvents = new Set(["keydown", "keyup", "keypress"])
const keyHandlerProps = new Set(["onkeydown", "onkeyup", "onkeypress"])
const shortcutLibraries = ["react-hotkeys-hook", "hotkeys-js", "mousetrap", "tinykeys"]

function staticString(node) {
  if (!node) return undefined
  if (node.type === "Literal" && typeof node.value === "string") return node.value
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) return node.quasis[0].value.cooked
  return undefined
}

function memberName(node) {
  if (!node.computed) return node.property.type === "Identifier" ? node.property.name : undefined
  return staticString(node.property)
}

function isShortcutLibrary(specifier) {
  if (typeof specifier !== "string") return false
  return shortcutLibraries.some((lib) => specifier === lib || specifier.startsWith(`${lib}/`))
}

function isLocalBinding(scope, name) {
  for (; scope; scope = scope.upper) {
    const variable = scope.set.get(name)
    if (variable && variable.defs.length > 0) return true
  }
  return false
}

export const noKeyListener = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      listener: "Key listeners belong only in @/lib/shortcuts/listener (src/lib/shortcuts/listener.ts). Add a Command in @/lib/shortcuts/commands instead of adding a key listener.",
      library: "Key listeners belong only in @/lib/shortcuts/listener (src/lib/shortcuts/listener.ts). Add a Command in @/lib/shortcuts/commands instead of importing a shortcut library.",
    },
  },
  create(context) {
    function checkImportSource(node, source) {
      if (isShortcutLibrary(staticString(source))) {
        context.report({ node, messageId: "library" })
      }
    }

    return {
      CallExpression(node) {
        const { callee } = node
        if (callee.type === "Identifier" && callee.name === "require") {
          checkImportSource(node, node.arguments[0])
          return
        }
        const isAddEventListener =
          (callee.type === "MemberExpression" && memberName(callee) === "addEventListener") ||
          (callee.type === "Identifier" && callee.name === "addEventListener")
        if (isAddEventListener && keyEvents.has(staticString(node.arguments[0]))) {
          context.report({ node, messageId: "listener" })
        }
      },
      AssignmentExpression(node) {
        const { left } = node
        if (left.type === "MemberExpression" && keyHandlerProps.has(memberName(left))) {
          context.report({ node, messageId: "listener" })
          return
        }
        if (left.type === "Identifier" && keyHandlerProps.has(left.name) && !isLocalBinding(context.sourceCode.getScope(node), left.name)) {
          context.report({ node, messageId: "listener" })
        }
      },
      ImportDeclaration(node) {
        checkImportSource(node, node.source)
      },
      ExportNamedDeclaration(node) {
        if (node.source) checkImportSource(node, node.source)
      },
      ExportAllDeclaration(node) {
        checkImportSource(node, node.source)
      },
      ImportExpression(node) {
        checkImportSource(node, node.source)
      },
    }
  },
}
