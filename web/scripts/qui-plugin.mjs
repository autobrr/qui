import { buttonIconSize } from './button-icon-size-rule.mjs'
import { disableReason } from './disable-reason-rule.mjs'
import { effectHookShape } from './effect-hook-shape-rule.mjs'
import { entryFiles } from './entry-files-rule.mjs'
import { fixtureHash } from './fixture-hash-rule.mjs'
import { incognitoScreen } from './incognito-screen-rule.mjs'
import { layerOrder } from './layer-order-rule.mjs'
import { noActionHandler } from './no-action-handler-rule.mjs'
import { noComments } from './no-comments-rule.mjs'
import { noDirectEffect } from './no-direct-effect-rule.mjs'
import { noKeyListener } from './no-key-listener-rule.mjs'
import { noNativeTitle } from './no-native-title-rule.mjs'
import { noPartialMediaQueryMock } from './no-partial-media-query-mock-rule.mjs'
import { noRawTable } from './no-raw-table-rule.mjs'
import { themeLook } from './theme-look-rule.mjs'

export const quiPlugin = {
  rules: {
    'button-icon-size': buttonIconSize,
    'disable-reason': disableReason,
    'effect-hook-shape': effectHookShape,
    'entry-files': entryFiles,
    'fixture-hash': fixtureHash,
    'incognito-screen': incognitoScreen,
    'layer-order': layerOrder,
    'no-action-handler': noActionHandler,
    'no-comments': noComments,
    'no-direct-effect': noDirectEffect,
    'no-key-listener': noKeyListener,
    'no-native-title': noNativeTitle,
    'no-partial-media-query-mock': noPartialMediaQueryMock,
    'no-raw-table': noRawTable,
    'theme-look': themeLook,
  },
}
