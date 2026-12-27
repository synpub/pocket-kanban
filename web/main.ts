/** The board as a plain web page, for development. It is not part of the extension. */
import { commit, createBoard, listBoards } from '../src/storage/boards';
import { App } from '../src/ui/app';
import { localHost } from '../src/ui/local-host';
import '../src/ui/board.css';
import { demoOps } from './demo';

const cards = Number(new URLSearchParams(location.search).get('demo'));
if (cards > 0 && !(await listBoards()).some((board) => board.name === `Demo ${cards}`)) {
  const { state } = await createBoard(`Demo ${cards}`);
  await commit(state.id, demoOps(state, cards));
}
await new App(document.querySelector('#app')!, localHost).start();
