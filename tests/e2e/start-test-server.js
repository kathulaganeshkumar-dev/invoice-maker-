// Isolated E2E backend server using a fresh temporary SQLite database.
// Never touches workspace data/ or %APPDATA%.
const fs = require('fs');
const os = require('os');
const path = require('path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eim-pw-e2e-'));
process.env.APP_DATA_DIR = tempDir;
process.env.PORT = process.env.E2E_PORT || '4299';
process.env.SERVER_HOST = process.env.E2E_HOST || '127.0.0.1';
process.env.NODE_ENV = 'test';

const { startServer, stopServer } = require(path.resolve(__dirname, '../../dist-server/index.js'));

const cleanup = async () => {
  try {
    await stopServer();
  } catch {
    // ignore
  }
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // ignore
  }
  process.exit(0);
};

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);

startServer(Number(process.env.PORT))
  .then(() => {
    console.log(`[E2E Server] Ready on http://127.0.0.1:${process.env.PORT} with temp dir ${tempDir}`);
  })
  .catch((err) => {
    console.error('[E2E Server] Failed to start:', err);
    process.exit(1);
  });
