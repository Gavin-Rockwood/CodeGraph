// Kept apart from languages.test.js so that node runs it alongside the other files: Julia starts slowly.
const test = require('node:test'), assert = require('node:assert');
const CG = require('../languages/index.js');
const { checkLanguage } = require('../languages/check.js');
const { hasCommand } = require('./helpers.js');

test('julia passes the language check', { skip: !hasCommand(process.env.CODEGRAPH_JULIA || 'julia') && 'julia is not installed' },
  () => assert.deepStrictEqual(checkLanguage(CG, 'julia').filter(r => !r.ok), []));
