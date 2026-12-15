const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const UNREDACTED_ALLOWED_DIRS = ['src', 'test'].map(dir => path.join(ROOT, dir) + path.sep);

module.exports = {
  meta: {
    docs: {
      description: 'requires activity params for getRefererInfo, and keeps getUnredactedRefererInfo in core'
    },
    type: 'problem',
    schema: [{
      type: 'object',
      properties: {
        allowUnredacted: { type: 'array', items: { type: 'string' } }
      },
      additionalProperties: false
    }]
  },
  create(context) {
    const filename = path.resolve(context.filename);
    const allowed = (context.options[0]?.allowUnredacted ?? []).map(file => path.join(ROOT, file));
    const mayUseUnredacted = UNREDACTED_ALLOWED_DIRS.some(dir => filename.startsWith(dir)) || allowed.includes(filename);
    return {
      "CallExpression[callee.name='getRefererInfo'][arguments.length=0]"(node) {
        context.report({
          node,
          message: 'getRefererInfo requires activity params, e.g. getRefererInfo(activityParams(MODULE_TYPE_BIDDER, bidderCode))'
        });
      },
      "ImportSpecifier[imported.name='getUnredactedRefererInfo']"(node) {
        if (!mayUseUnredacted) {
          context.report({
            node,
            message: 'getUnredactedRefererInfo skips transmitPageDetail; use getRefererInfo(activityParams(...))'
          });
        }
      }
    };
  }
};
