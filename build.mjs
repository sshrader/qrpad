// Bundles the browser side of the launcher (client/launch.js) into dist/launch.js.
import { build } from 'esbuild';
await build({
  entryPoints: ['client/launch.js'], bundle: true, outfile: 'dist/launch.js', format: 'iife', globalName: 'LaunchKit',
  platform: 'browser', target: 'es2020', minify: true, inject: ['client/shim.js'],
  define: { global: 'globalThis', 'process.env.NODE_ENV': '"production"' }, logLevel: 'warning'
});

// The coin pictures, shared by the server and the browser.
await build({
  entryPoints: ['client/qrart.js'], bundle: true, outfile: 'dist/art.mjs', format: 'esm', platform: 'browser', target: 'es2020', minify: true,
  inject: ['client/shim.js'], define: { global: 'globalThis' }, logLevel: 'warning'
});
