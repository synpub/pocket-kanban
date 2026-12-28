import { startPush, type Scope } from '../src/push/worker';

startPush(globalThis as unknown as Scope);
