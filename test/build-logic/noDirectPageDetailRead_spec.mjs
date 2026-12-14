import { RuleTester } from 'eslint';
import globals from 'globals';
import rule from '../../plugins/eslint/noDirectPageDetailRead.js';

const ruleTester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: globals.browser }
});

const errors = [{ message: /^Do not read the page title/ }];

ruleTester.run('no-direct-page-detail-read', rule, {
  valid: [
    'getDocumentTitle(params, win);',
    'const doc = getPageDocument(params, win); doc.title; getMeta(doc, { name: "description" });',
    'doc.head.querySelector("meta[name=description]");',
    'bid.title;',
    'document.title = "x";',
    'document.querySelector("#title");',
    'document.querySelector(".title");',
    'document.querySelector("[title]");',
    'document.querySelector("div.meta-info");',
    'document.querySelector(selector);',
    'document.querySelectorAll("script");',
    'document.querySelector("link[rel=stylesheet]");',
    'document.getElementsByTagName("script");',
    'document.getElementById("title");',
    'el.querySelector("meta");',
  ],
  invalid: [
    'document.title;',
    'window.document.title;',
    'window.top.document.title;',
    'getWindowTop().document.title;',
    'win.document?.title;',
    'document["title"];',
    'document.querySelector("meta[name=\'description\']");',
    'document.querySelector(\'meta[property="og:url"]\');',
    'window.top.document.querySelectorAll("meta");',
    'document.head.querySelector("meta[name=keywords]");',
    'document.querySelector("head > title");',
    'document.querySelector("base");',
    'document.querySelector("link[rel=canonical]");',
    'document.querySelector(\'link[rel="canonical"]\');',
    'document.querySelector(`meta[name="${name}"]`);',
    'document.getElementsByTagName("meta");',
    'document.getElementsByTagName("TITLE")[0];',
    'win.document.getElementsByTagName("base");',
    'document.getElementsByTagName("link");',
    'document.getElementsByName("description");',
  ].map(code => ({ code, errors })),
});
