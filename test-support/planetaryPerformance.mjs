import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  root: fileURLToPath(new URL('../', import.meta.url)),
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 0 },
});
await server.listen();
try {
  const address = server.httpServer.address();
  const environment = { ...process.env, TERRAIN_PERFORMANCE_PROFILE: '1' };
  if (process.argv.includes('--approach-only')) {
    environment.TERRAIN_CONTINUOUS_APPROACH_ONLY = '1';
  }
  const approachArgument = process.argv.find((argument) =>
    argument.startsWith('--approach='),
  );
  if (approachArgument) {
    environment.TERRAIN_APPROACH_PROFILE = approachArgument.slice(
      '--approach='.length,
    );
  }
  delete environment.ELECTRON_RUN_AS_NODE;
  const output = await new Promise((resolve, reject) => {
    const child = spawn(
      electron,
      [
        fileURLToPath(
          new URL('./planetaryRenderElectron.cjs', import.meta.url),
        ),
        `http://127.0.0.1:${address.port}/test-support/planetary-render.html`,
      ],
      { env: environment, windowsHide: true },
    );
    let stdout = '';
    let stderr = '';
    const timeout = setTimeout(() => {
      child.kill();
      reject(
        new Error(
          `Electron performance profile timed out.\n${stdout}\n${stderr}`,
        ),
      );
    }, 360_000);
    child.stdout.on('data', (data) => {
      stdout += data;
    });
    child.stderr.on('data', (data) => {
      stderr += data;
    });
    child.on('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.on('exit', (code) => {
      clearTimeout(timeout);
      const line = stdout
        .split(/\r?\n/)
        .find((entry) => entry.startsWith('TERRAIN_PERFORMANCE_RESULT='));
      if (code !== 0 || !line) {
        reject(
          new Error(
            `Electron performance profile failed (${code}).\n${stdout}\n${stderr}`,
          ),
        );
      } else {
        resolve(JSON.parse(line.slice('TERRAIN_PERFORMANCE_RESULT='.length)));
      }
    });
  });
  console.log(JSON.stringify(output, null, 2));
} finally {
  await server.close();
}
