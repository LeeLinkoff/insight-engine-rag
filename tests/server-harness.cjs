'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const serverFile = path.resolve(__dirname, '../backend/server.js');
const backendRequire = createRequire(serverFile);
const realExpress = backendRequire('express');

// Execute the real JavaScript routes with a test OpenAI client and a deliberately
// small environment. Never load dotenv or inherit the user's credentials.
function serverHarness({ loader, listen = false, port = 0, chatAnswer = "I'm not certain from the provided documents.", moderate = async () => ({ results: [{ flagged: false, categories: {} }] }) } = {}) {
  let app, listener;
  const calls = { embeddings: 0, chat: 0, moderation: 0 };
  function express() {
    app = realExpress();
    const original = app.listen;
    app.listen = (number, callback) => {
      if (!listen) return { close() {} };
      listener = original.call(app, number, '127.0.0.1', callback);
      return listener;
    };
    return app;
  }
  Object.assign(express, realExpress);
  class TestOpenAI {
    constructor() {
      this.embeddings = { create: async ({ input }) => { calls.embeddings++; return { data: (Array.isArray(input) ? input : [input]).map(() => ({ embedding: [1, 0] })) }; } };
      this.chat = { completions: { create: async () => { calls.chat++; return { choices: [{ message: { content: chatAnswer } }] }; } } };
      this.moderations = { create: async () => { calls.moderation++; return moderate(); } };
    }
  }
  function require_(name) {
    if (name === 'express') return express;
    if (name === 'openai') return TestOpenAI;
    if (name === 'dotenv') return { config: () => ({}) };
    if (name === './page-loader.cjs' && loader) return { ...backendRequire(name), createPageLoader: () => loader };
    return backendRequire(name);
  }
  vm.runInNewContext(fs.readFileSync(serverFile, 'utf8'), {
    require: require_, __dirname: path.dirname(serverFile), module: { exports: {} },
    process: { env: { OPENAI_API_KEY: 'local-test-placeholder', PORT: String(port) }, hrtime: process.hrtime },
    console: { log() {}, error() {} }, setTimeout, clearTimeout, URL, Buffer
  }, { filename: serverFile });
  return {
    app, listener, calls,
    async invoke(method, route, request = {}) {
      const layer = app._router.stack.find(item => item.route?.path === route && item.route.methods[method.toLowerCase()]);
      if (!layer) throw new Error('Route not found: ' + route);
      const result = { status: 200, headers: {}, body: null };
      const response = { status(value) { result.status = value; return this; }, set(name, value) { result.headers[name] = value; return this; }, json(value) { result.body = value; return this; }, send(value) { result.body = value; return this; } };
      await layer.route.stack[0].handle({ query: {}, body: {}, ...request }, response);
      return result;
    }
  };
}
module.exports = { serverHarness };
