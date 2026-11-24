// `pnpm dev:lan`: the dev server on the local network over HTTPS, for a headset on the same Wi-Fi. A browser only
// offers WebXR to a page it got securely, and a Quest cannot reach this machine's localhost. The certificate is one
// made on this machine (the README's "In a headset" has the command), so the headset's browser warns about it once.
import { readFileSync } from 'node:fs';
import { defineConfig, mergeConfig } from 'vite';
import base from './vite.config';

const pem = (name: string): Buffer => readFileSync(new URL(`.wrangler/lan/${name}.pem`, import.meta.url));

export default mergeConfig(
  base,
  defineConfig({
    server: { host: true, https: { key: pem('key'), cert: pem('cert') } },
  })
);
