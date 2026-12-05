const buttonSource = /(^|\/)ui\/button(\.tsx?)?$/
const iconName = /(Icon|Logo)$/
const hwClass = /(^|:)[hw]-(\d+(\.\d+)?|px|full|auto|\[[^\]]+\])$/
const sizeClass = /(^|:)size-/

function importBinding(scope, name) {
  for (; scope; scope = scope.upper) {
    const variable = scope.set.get(name)
    if (variable) return variable.defs.find(definition => definition.type === "ImportBinding")
  }
}

function isButtonElement(scope, openingElement) {
  const name = openingElement.name
  if (name.type !== "JSXIdentifier") return false
  const binding = importBinding(scope, name.name)
  if (!binding) return false
  const imported = binding.node.imported?.name
  return imported === "Button" && buttonSource.test(binding.parent.source.value)
}

function isSvgOrIconElement(scope, openingElement) {
  const name = openingElement.name
  if (name.type === "JSXIdentifier") {
    if (name.name === "svg") return true
    if (!/^[A-Z]/.test(name.name)) return false
    const binding = importBinding(scope, name.name)
    if (binding?.parent.source.value === "lucide-react") return true
    const imported = binding?.node.imported?.name ?? name.name
    return iconName.test(imported)
  }
  if (name.type === "JSXMemberExpression" && name.property.type === "JSXIdentifier") {
    return iconName.test(name.property.name)
  }
  return false
}

function splitClasses(text) {
  return text.trim().split(/\s+/).filter(Boolean)
}

function classBranches(node) {
  if (!node) return [[]]
  if (node.type === "Literal" && typeof node.value === "string") return [splitClasses(node.value)]
  if (node.type === "TemplateLiteral") {
    return [node.quasis.flatMap(quasi => splitClasses(quasi.value.raw))]
  }
  if (node.type === "JSXExpressionContainer") return classBranches(node.expression)
  if (node.type === "ConditionalExpression") {
    return [...classBranches(node.consequent), ...classBranches(node.alternate)]
  }
  if (node.type === "LogicalExpression") {
    if (node.operator === "&&") return [[], ...classBranches(node.right)]
    return [...classBranches(node.left), ...classBranches(node.right)]
  }
  if (node.type === "BinaryExpression" && node.operator === "+") {
    return combineBranches([classBranches(node.left), classBranches(node.right)])
  }
  if (node.type === "CallExpression") {
    return combineBranches(node.arguments.map(classBranches))
  }
  return [[]]
}

function combineBranches(lists) {
  let acc = [[]]
  for (const branches of lists) {
    const next = []
    for (const prefix of acc) {
      for (const branch of branches) {
        next.push([...prefix, ...branch])
        if (next.length >= 32) return next
      }
    }
    acc = next
  }
  return acc
}

function hasOverriddenSize(classAttr) {
  if (!classAttr?.value) return false
  return classBranches(classAttr.value).some(tokens => {
    const hasHw = tokens.some(token => hwClass.test(token))
    const hasSize = tokens.some(token => sizeClass.test(token))
    return hasHw && !hasSize
  })
}

export const buttonIconSize = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      useSize: "Button applies [&_svg:not([class*='size-'])]:size-4, which overrides h-*/w-* on icons. Use size-* (for example size-3) instead.",
    },
  },
  create(context) {
    let buttonDepth = 0
    return {
      JSXElement(node) {
        const scope = context.sourceCode.getScope(node)
        const isButton = isButtonElement(scope, node.openingElement)
        if (buttonDepth > 0 && !isButton && isSvgOrIconElement(scope, node.openingElement)) {
          const classAttr = node.openingElement.attributes.find(
            attribute => attribute.type === "JSXAttribute" && attribute.name.type === "JSXIdentifier" && attribute.name.name === "className"
          )
          if (hasOverriddenSize(classAttr)) {
            context.report({ node: classAttr, messageId: "useSize" })
          }
        }
        if (isButton) buttonDepth += 1
      },
      "JSXElement:exit"(node) {
        if (isButtonElement(context.sourceCode.getScope(node), node.openingElement)) {
          buttonDepth -= 1
        }
      },
    }
  },
}
