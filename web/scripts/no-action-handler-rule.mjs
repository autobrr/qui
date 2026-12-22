const actionElement = /(?:Button|Menu(?:Checkbox|Radio)?Item|^(?:Checkbox|Radio)?Item)$/
const actionHandler = /^on(?:Click|Select|CheckedChange|PointerDown|PointerUp|MouseDown|MouseUp|KeyDown|KeyUp)(?:Capture)?$/

export const noActionHandler = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      handler: "Use CommandEntry for a torrent action or UserDataEntry for a category, tag or external program. Keep action handlers and prop spreads off buttons and menu items.",
    },
  },
  create(context) {
    const controls = new Set(["button"])
    return {
      ImportSpecifier(node) {
        if (actionElement.test(node.imported.name)) controls.add(node.local.name)
      },
      JSXOpeningElement(node) {
        const name = node.name
        const local = name.type === "JSXMemberExpression" ? name.property.name : name.name
        if (!controls.has(local) && !actionElement.test(local)) return
        if (node.attributes.some(attr => attr.type === "JSXSpreadAttribute" || actionHandler.test(attr.name.name))) {
          context.report({ node, messageId: "handler" })
        }
      },
    }
  },
}
