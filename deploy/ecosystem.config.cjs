module.exports = {
  apps: [{
    name: 'dailybrief-beta',
    script: 'server.js',
    cwd: process.env.DAILYBRIEF_RELEASE_DIR,
    interpreter: '/usr/bin/node',
    node_args: [`--env-file=${process.env.HOME}/dailybrief/shared/runtime.env`],
    exec_mode: 'fork',
    instances: 1,
    watch: false,
    automation: false,
    env: {
      NODE_ENV: 'production',
      HOSTNAME: '127.0.0.1',
      PORT: '3000',
      NEXT_TELEMETRY_DISABLED: '1',
    },
  }],
};
