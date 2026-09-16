'use strict';

const vm = require('node:vm');

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  input += chunk;
});

process.stdin.on('end', () => {
  try {
    const payload = JSON.parse(input || '{}');
    const source = String(payload.source || '');
    const sandbox = Object.create(null);
    sandbox.value = payload.value == null ? '' : String(payload.value);
    const context = vm.createContext(sandbox, {
      name: 'my-space-scraper-postprocess',
      codeGeneration: { strings: false, wasm: false },
    });
    const script = new vm.Script(`(function () { "use strict"; ${source}\n})()`);
    const result = script.runInContext(context, { timeout: 350 });
    process.stdout.write(JSON.stringify({
      ok: true,
      value: result == null ? '' : String(result),
    }));
  } catch (error) {
    process.stdout.write(JSON.stringify({
      ok: false,
      error: error && error.message ? error.message : String(error),
    }));
    process.exitCode = 1;
  }
});
