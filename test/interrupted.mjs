/**
 * Loaded into the script by the test of an interrupted "next": once the file that FACTORY_TEST_INTERRUPT names is there,
 * it raises SIGINT there. Windows gives no process a way to send that to another.
 */
import { existsSync } from 'node:fs';

const flag = process.env.FACTORY_TEST_INTERRUPT;
if (flag && process.argv[1]?.endsWith('factory.ts')) {
  setInterval(() => {
    if (existsSync(flag)) process.emit('SIGINT', 'SIGINT');
  }, 50).unref();
}
