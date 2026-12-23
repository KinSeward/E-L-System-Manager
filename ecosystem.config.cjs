const path = require('node:path');
const { execFileSync } = require('node:child_process');
const bunLocator = process.platform === 'win32' ? 'where.exe' : 'which';
const bun = process.env.BUN_BIN || execFileSync(bunLocator, ['bun'], { encoding: 'utf8' }).split(/\r?\n/)[0].trim();

module.exports = {
  apps: [
    {
      name: 'index',
      script: bun,
      args: ['run', 'src/index.ts'],
      interpreter: 'none',
      cwd: __dirname,
      env: {
        PATH: `${path.dirname(bun)}${path.delimiter}${process.env.PATH || ''}`,
      },
    },
  ],
};

