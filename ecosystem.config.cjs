module.exports = {
  apps: [
    {
      name: 'index',
      script: 'src/index.ts',
      interpreter: '/home/el/E-L-System-Manager/bun',
      env: {
        PATH: `${process.env.HOME}/.bun/bin:${process.env.PATH}`,
      },
    },
  ],
};
