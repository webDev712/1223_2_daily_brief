import type { NextConfig } from "next";
import createNextIntlPlugin from 'next-intl/plugin';

const nextConfig: NextConfig = {
  output: 'standalone',
  /** OLD VERSION */
  turbopack: {},
  webpack(config, { dev }) {
    if (dev) {
      config.parallelism = 8;
      config.watchOptions = { ...config.watchOptions, aggregateTimeout: 150 };
    }
    if (config.cache?.type === "filesystem") {
      config.cache.version += "|interface-css-v1";
      config.cache.buildDependencies.interfaceStyles = [
        process.cwd() + "/postcss.config.mjs",
        process.cwd() + "/app/_legacy/isolate.cjs",
      ];
    }
    return config;
  },
};

const withNextIntl = createNextIntlPlugin('./app/src/i18n/request.ts');

export default withNextIntl(nextConfig);
