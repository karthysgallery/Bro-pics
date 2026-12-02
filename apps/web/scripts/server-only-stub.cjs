// Lets one-off scripts reuse server modules: 'server-only' is a guard for the browser bundle and does nothing here.
const Module = require('module');
const orig = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === 'server-only') return require.resolve('./server-only-empty.cjs');
  return orig.call(this, request, ...rest);
};
