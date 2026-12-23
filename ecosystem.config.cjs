const path = require('node:path');
const home = process.env.HOME || process.env.USERPROFILE || '';
const bun = path.join(home, '.bun', 'bin', process.platform === 'win32' ? 'bun.exe' : 'bun');

module.exports = {
  apps: [
    {
      name: 'index',
      script: bun,
      args: ['run', 'src/index.ts'],
      interpreter: 'none',
      cwd: __dirname,
      env: {
        PATH: `${path.join(home, '.bun', 'bin')}${path.delimiter}${process.env.PATH || ''}`,
      },
    },
  ],
};
