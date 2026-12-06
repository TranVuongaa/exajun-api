import { copyFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Dependency tracing omits Swagger's static assets. Ship the exact installed
// Nest Swagger UI assets inside dist so Compute includes them in the artifact.
const require = createRequire(import.meta.url);
const swaggerRequire = createRequire(require.resolve('@nestjs/swagger'));
const source = dirname(swaggerRequire.resolve('swagger-ui-dist/package.json'));
const destination = fileURLToPath(new URL('../dist/swagger-ui/', import.meta.url));
await mkdir(destination, { recursive: true });
for (const file of [
  'swagger-ui.css',
  'swagger-ui-bundle.js',
  'swagger-ui-standalone-preset.js',
  'favicon-16x16.png',
  'favicon-32x32.png',
  'oauth2-redirect.html',
  'oauth2-redirect.js',
  'LICENSE',
]) {
  await copyFile(join(source, file), join(destination, file));
}
