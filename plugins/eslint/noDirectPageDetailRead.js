const MESSAGE = 'Do not read the page title, <meta>, <base> or canonical <link> straight from the document. ' +
  'For data that leaves the page, use getDocumentTitle(params, win), or getPageDocument(params, win) with getMeta / getTitle, ' +
  'from src/activities/pageDetail.ts: they honor transmitPageDetail. A read that stays on the page may disable this rule inline, saying why.';

const QUERY_METHODS = new Set(['querySelector', 'querySelectorAll']);
const PAGE_DETAIL_TAGS = new Set(['meta', 'title', 'base', 'link']);
// a `meta`, `title` or `base` type selector (not `.title`, `#title`, `[title]` or `meta-x`), or a canonical link
const PAGE_DETAIL_SELECTOR = /(^|[\s,>+~(])(meta|title|base)(?![\w-])|\[\s*rel\s*[~|^$*]?=\s*["']?canonical/i;

function unwrap(node) {
  while (node && ['TSAsExpression', 'TSNonNullExpression', 'ChainExpression'].includes(node.type)) {
    node = node.expression;
  }
  return node;
}

function propertyName(node) {
  if (!node.computed) return node.property.type === 'Identifier' ? node.property.name : null;
  return node.property.type === 'Literal' && typeof node.property.value === 'string' ? node.property.value : null;
}

/**
 * The global or a window's document: the identifier `document`, or any `.document` property (`window.document`,
 * `getWindowTop().document`, `win.document`, ...). A document obtained from getPageDocument is not matched.
 */
function isDocument(node) {
  node = unwrap(node);
  if (!node) return false;
  if (node.type === 'Identifier') return node.name === 'document';
  return node.type === 'MemberExpression' && propertyName(node) === 'document';
}

function isDocumentOrHead(node) {
  node = unwrap(node);
  return isDocument(node) || (node?.type === 'MemberExpression' && propertyName(node) === 'head' && isDocument(node.object));
}

/** The static text of a string or template literal argument; null for anything else. */
function staticText(node) {
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral') return node.quasis.map(q => q.value.cooked ?? q.value.raw).join(' ');
  return null;
}

module.exports = {
  meta: {
    docs: {
      description: 'disallows reading the page title, meta tags, <base> or the canonical link straight from the document'
    },
    type: 'problem',
    schema: []
  },
  create(context) {
    return {
      MemberExpression(node) {
        if (propertyName(node) !== 'title' || !isDocument(node.object)) return;
        // writing the title sends nothing
        if (node.parent.type === 'AssignmentExpression' && node.parent.left === node) return;
        context.report({ node, message: MESSAGE });
      },
      CallExpression(node) {
        const callee = unwrap(node.callee);
        if (callee?.type !== 'MemberExpression' || !isDocumentOrHead(callee.object)) return;
        const method = propertyName(callee);
        const arg = staticText(node.arguments[0]);
        if (
          (QUERY_METHODS.has(method) && arg != null && PAGE_DETAIL_SELECTOR.test(arg)) ||
          (method === 'getElementsByTagName' && arg != null && PAGE_DETAIL_TAGS.has(arg.trim().toLowerCase())) ||
          method === 'getElementsByName'
        ) {
          context.report({ node, message: MESSAGE });
        }
      }
    };
  }
};
