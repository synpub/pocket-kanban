import { App } from '../../src/ui/app';
import { localHost } from '../../src/ui/local-host';

void new App(document.querySelector('#app')!, localHost).start();
