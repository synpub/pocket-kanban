import { defineBackground } from 'wxt/utils/define-background';
import { startWorker } from '../src/background/start';

export default defineBackground({ type: 'module', main: () => startWorker() });
